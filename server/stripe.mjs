import { createHmac, timingSafeEqual } from 'node:crypto';
import { fail } from './http.mjs';
import { isPerSession, plansFor } from './plans.mjs';
import { frequency, fromStripe, RECURRING, stripeRecurring } from './prices.mjs';
import { nowIso } from './store.mjs';
import { londonDay } from './time.mjs';

/**
 * Stripe, the one payment provider (docs/design/stripe.md): a small REST client
 * over config.fetchImpl (form-encoded, Node built-ins only, no SDK), webhook
 * signature checks, the pay-link token, and the reads and writes of the
 * stripe_* tables that more than one module needs.
 *
 * Who uses it: payments.mjs (the client's membership routes and the webhook),
 * account.mjs (Me's subscription; deleting an account cancels it) and the
 * billing feature (card payment of the coach's invoices). It imports neither
 * account.mjs nor any feature, so every one of them may import it.
 */

// Pinned so the objects the server fetches have one shape whatever the account's default version is.
// Webhook payloads follow the endpoint's own version, so the webhook re-fetches what it acts on.
export const STRIPE_VERSION = '2024-06-20';
/** How often a subscription can be charged: prices.mjs's frequencies that repeat (`interval` in our tables and routes). */
export const INTERVALS = RECURRING;
export const PLATFORMS = ['ios', 'android', 'web'];
/** Statuses that keep the subscription's plan; `canceled`, `unpaid`, `incomplete_expired` and `paused` mean no plan. */
export const LIVE = ['active', 'trialing', 'past_due'];
export const DEAD = ['canceled', 'unpaid', 'incomplete_expired', 'paused'];

export const stripeOn = config => !!config.stripe;
/** Clients pay for plans through Stripe (PAYMENTS=on, which needs a key). */
export const paymentsOn = config => !!(config.payments && config.stripe);
/** `test` or `live`, from the key's prefix; null when Stripe is off. The key itself never leaves the server. */
export const stripeMode = config => (!config.stripe ? null : /^(sk|rk)_live_/.test(config.stripe.secretKey) ? 'live' : 'test');
export const cardPaymentsInfo = config => ({ enabled: stripeOn(config), mode: stripeMode(config) });
const origin = config => new URL(config.publicUrl).origin;

// MARK: - REST

/**
 * Stripe's form encoding: nested objects as `a[b][c]`, arrays as `a[0]`,
 * booleans as true/false; null and undefined are left out.
 */
export function formEncode(params, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params ?? {})) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x, i) => (x !== null && typeof x === 'object' ? formEncode(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x))));
    else if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

/**
 * One Stripe API call: `stripeApi(config, 'POST', '/customers', {…})`. GET
 * params go in the query. Resolves the JSON; a Stripe error or an unreachable
 * Stripe throws a 502 ("Card payments aren't available right now") carrying
 * `stripeStatus` and `stripeError` for the log.
 */
export async function stripeApi(config, method, path, params = null, { idempotencyKey = null } = {}) {
  if (!config.stripe) fail(503, 'Card payments are not set up');
  const body = params ? formEncode(params).toString() : '';
  const inQuery = method === 'GET' || method === 'DELETE';
  const url = `${config.stripe.apiBase}${path}${inQuery && body ? `?${body}` : ''}`;
  let res, json;
  try {
    res = await config.fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${config.stripe.secretKey}`, 'stripe-version': STRIPE_VERSION,
        ...(method !== 'GET' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      body: inQuery ? undefined : body,
      signal: AbortSignal.timeout(10_000),
    });
    json = await res.json().catch(() => ({}));
  } catch (e) {
    throw Object.assign(new Error('Card payments aren\'t available right now. Try again in a few minutes.'), { status: 502, stripeStatus: 0, stripeError: e.message });
  }
  if (!res.ok) {
    console.warn(`Stripe ${method} ${path}: ${res.status} ${json?.error?.type ?? ''} ${json?.error?.message ?? ''}`);
    throw Object.assign(new Error('Card payments aren\'t available right now. Try again in a few minutes.'), { status: 502, stripeStatus: res.status, stripeError: json?.error ?? null });
  }
  return json;
}

// MARK: - Webhook signatures

/**
 * Check `Stripe-Signature: t=…,v1=…[,v1=…]`: HMAC-SHA256 of `${t}.${raw}`
 * under the endpoint secret, compared in constant time, with `t` within five
 * minutes of now. Returns {ok, reason}.
 */
export function verifySignature(secret, header, raw, nowMs = Date.now(), toleranceSec = 300) {
  if (!secret || typeof header !== 'string' || !header) return { ok: false, reason: 'missing signature' };
  const parts = header.split(',').map(p => p.trim().split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '');
  if (!Number.isInteger(t) || !sigs.length) return { ok: false, reason: 'malformed signature' };
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const match = sigs.some(s => {
    const got = /^[0-9a-f]{64}$/.test(s) ? Buffer.from(s, 'hex') : null;
    return got && timingSafeEqual(got, expected);
  });
  if (!match) return { ok: false, reason: 'signature mismatch' };
  if (Math.abs(nowMs / 1000 - t) > toleranceSec) return { ok: false, reason: 'stale timestamp' };
  return { ok: true, reason: null };
}

/** The header Stripe would send for `raw` (tests, and the local preview without the Stripe CLI). */
export function signPayload(secret, raw, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
}

// MARK: - Pay links

// The token is the invoice id and an HMAC of it, under a key derived from the webhook secret: no table, and a paid or
// voided invoice ends it. Rotating the webhook secret ends every link sent before.
const payKey = config => createHmac('sha256', config.stripe.webhookSecret).update('jk-pay-link-v1').digest();
const payMac = (config, invoiceId) => createHmac('sha256', payKey(config)).update(invoiceId).digest('base64url').slice(0, 32);
export const payToken = (config, invoiceId) => `${invoiceId}.${payMac(config, invoiceId)}`;
export const payLinkUrl = (config, invoiceId) => `${origin(config)}/pay/i/${payToken(config, invoiceId)}`;

/** The invoice id a pay-link token names, or null when it is not one of ours. */
export function payTokenInvoice(config, token) {
  if (!config.stripe || typeof token !== 'string') return null;
  const m = /^([A-Za-z0-9_-]{4,64})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const a = Buffer.from(m[2]), b = Buffer.from(payMac(config, m[1]));
  return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null;
}

// MARK: - Customers, prices, checkout

/** The client's Stripe customer, made on first use (metadata.userId); returns the cus_ id. */
export async function ensureCustomer(db, config, user) {
  const known = db.prepare('SELECT stripe_customer_id FROM users WHERE id=?').get(user.id)?.stripe_customer_id;
  if (known) return known;
  const c = await stripeApi(config, 'POST', '/customers', { name: user.name, email: user.email || undefined, metadata: { userId: user.id } }, { idempotencyKey: `jk-customer-${user.id}` });
  db.prepare('UPDATE users SET stripe_customer_id=COALESCE(stripe_customer_id, ?) WHERE id=?').run(c.id, user.id);
  return db.prepare('SELECT stripe_customer_id FROM users WHERE id=?').get(user.id).stripe_customer_id;
}

/**
 * The Stripe Price for a coach's plan at today's amount for a frequency
 * (`interval`: prices.mjs's id, or 'once' for a one-payment plan, whose Price
 * does not recur), made lazily: one Product per (coach, plan), one Price per amount and interval
 * (lookup_key `jk_<coachId>_<plan>_<interval>_<pence>`). A coach's price change
 * makes a new Price at the next checkout; existing subscribers keep theirs.
 */
export async function ensurePrice(db, config, coachId, planId, interval) {
  const plan = plansFor(db, coachId).find(p => p.id === planId);
  // Per session: a monthly Price of one session; the subscription's quantity is the month's sessions.
  const perSession = isPerSession(plan);
  if (perSession && interval !== 'month') fail(400, `${plan.name} is paid for once a month`);
  const amount = perSession ? plan.sessionPence : plan?.prices.find(p => p.every === interval && p.every !== 'adhoc')?.pence;
  if (!coachId) fail(409, 'You need a coach before you can subscribe');
  if (!plan || planId === 'none' || !(amount > 0)) fail(400, plan?.prices.some(p => p.every !== 'adhoc') ? 'That plan isn\'t sold that way any more. Choose again in Plans and prices' : 'That plan has no price to pay');
  const owner = coachId;
  const known = db.prepare('SELECT * FROM stripe_prices WHERE coach_id=? AND plan=? AND interval=? AND amount_pence=?').get(owner, planId, interval, amount);
  await nameProduct(db, config, owner, plan);
  if (known) return { priceId: known.price_id, amountPence: amount, plan };
  const lookupKey = `jk_${owner}_${planId}_${interval}_${amount}`;
  const found = await stripeApi(config, 'GET', '/prices', { lookup_keys: [lookupKey], active: true, limit: 1 });
  let price = found?.data?.[0] ?? null;
  if (!price) {
    let productId = db.prepare('SELECT product_id FROM stripe_prices WHERE coach_id=? AND plan=? LIMIT 1').get(owner, planId)?.product_id;
    if (!productId) {
      const product = await stripeApi(config, 'POST', '/products', { name: productName(plan), metadata: { coachId: owner, plan: planId } }, { idempotencyKey: `jk-product-${owner}-${planId}` });
      productId = product.id;
    }
    price = await stripeApi(config, 'POST', '/prices', {
      product: productId, currency: 'gbp', unit_amount: amount, ...(interval === 'once' ? {} : { recurring: stripeRecurring(interval) }), lookup_key: lookupKey,
      nickname: `${plan.name} · ${perSession ? 'per session' : frequency(interval).label.toLowerCase()}`, metadata: { coachId: owner, plan: planId, interval },
    }, { idempotencyKey: `jk-price-${lookupKey}` });
  }
  const productId = typeof price.product === 'string' ? price.product : price.product?.id;
  db.prepare('INSERT OR IGNORE INTO stripe_prices (coach_id, plan, interval, amount_pence, price_id, product_id, product_name, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(owner, planId, interval, amount, price.id, productId, productName(plan), nowIso());
  return { priceId: price.id, amountPence: amount, plan };
}

const productName = plan => `${plan.name} membership`;
/** A plan renamed since its Stripe Product was made: Checkout, the portal and receipts show the new name from now on. */
async function nameProduct(db, config, coachId, plan) {
  const row = db.prepare('SELECT product_id, product_name FROM stripe_prices WHERE coach_id=? AND plan=? LIMIT 1').get(coachId, plan.id), name = productName(plan);
  if (!row || row.product_name === name) return;
  await stripeApi(config, 'POST', `/products/${encodeURIComponent(row.product_id)}`, { name });
  db.prepare('UPDATE stripe_prices SET product_name=? WHERE coach_id=? AND plan=?').run(name, coachId, plan.id);
}

/**
 * The card a subscription already charges (Checkout saves it on the subscription), else the customer's default;
 * null when there is none, and a plan switch then needs Checkout (409 checkout_required).
 */
export async function savedCard(config, subscriptionId, customerId) {
  const idOf = v => (typeof v === 'string' ? v : v?.id ?? null);
  const sub = await stripeApi(config, 'GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`);
  const own = idOf(sub.default_payment_method);
  if (own) return own;
  if (!customerId) return null;
  const c = await stripeApi(config, 'GET', `/customers/${encodeURIComponent(customerId)}`);
  return idOf(c.invoice_settings?.default_payment_method) ?? null;
}

/** The Checkout fields every session shares (docs/design/stripe.md "Checkout sessions"). */
export function checkoutBase(config, { user, customer, kind, platform, metadata }) {
  const o = origin(config);
  return {
    'payment_method_types': ['card'], client_reference_id: user.id, customer, metadata, locale: 'en-GB',
    success_url: `${o}/pay/done?kind=${kind}&platform=${platform}`,
    cancel_url: `${o}/pay/cancelled?platform=${platform}`,
  };
}

// MARK: - Subscriptions (reads)

const iso = unix => (Number.isFinite(unix) ? new Date(unix * 1000).toISOString() : null);
/** A subscription's period end: on the subscription in older API versions, on its item in newer ones. */
export const periodEndOf = sub => iso(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end);
export const priceOf = sub => sub.items?.data?.[0]?.price ?? null;
export const itemOf = sub => sub.items?.data?.[0] ?? null;

/** The plan and interval a Stripe subscription pays for: our Price row first, then the metadata we set. */
export function planOfSubscription(db, sub) {
  const price = priceOf(sub);
  const row = price?.id ? db.prepare('SELECT plan, interval FROM stripe_prices WHERE price_id=?').get(price.id) : null;
  return {
    plan: row?.plan ?? price?.metadata?.plan ?? sub.metadata?.plan ?? null,
    interval: row?.interval ?? fromStripe(price?.recurring) ?? (INTERVALS.includes(sub.metadata?.interval) ? sub.metadata.interval : 'month'),
    priceId: price?.id ?? null,
  };
}

/** A Stripe coupon that takes an in-app offer off one payment, the first. Returns its id. */
export const firstPaymentCoupon = async (config, { id, name, cutPence }) => (await stripeApi(config, 'POST', '/coupons',
  { amount_off: cutPence, currency: 'gbp', duration: 'once', name: name.slice(0, 40), metadata: { discountId: id } }, { idempotencyKey: `jk-coupon-${id}-${cutPence}` })).id;

/** The client's subscription to show: the newest live one, else the newest of any status; null if never subscribed. */
export function currentSubscription(db, userId) {
  return db.prepare(`SELECT * FROM stripe_subscriptions WHERE user_id=?
    ORDER BY status IN ('active','trialing','past_due') DESC, updated_at DESC, created_at DESC LIMIT 1`).get(userId) ?? null;
}

export const liveSubscription = (db, userId) => {
  const s = currentSubscription(db, userId);
  return s && LIVE.includes(s.status) ? s : null;
};

/** Me's `membership.subscription`. */
export const subscriptionOut = row => (row ? {
  status: row.status, interval: row.interval, currentPeriodEnd: row.current_period_end, cancelAtPeriodEnd: !!row.cancel_at_period_end,
} : null);

/** Me's `renewsOn`: the London day the live subscription's period ends, or null when not subscribed through Stripe. */
export const renewsOnOf = row => (row && LIVE.includes(row.status) && row.current_period_end ? londonDay(new Date(row.current_period_end)) : null);

/**
 * Account deletion: cancel a live subscription now (no refund, no further
 * charges). Best effort: Stripe being down is logged and the deletion goes on.
 * Returns whether a subscription was cancelled.
 */
export async function cancelForDeletion(db, config, user) {
  if (!config.stripe) return false;
  const live = db.prepare(`SELECT id FROM stripe_subscriptions WHERE user_id=? AND status NOT IN ('canceled','incomplete_expired')`).all(user.id);
  let cancelled = false;
  for (const s of live) {
    try {
      await stripeApi(config, 'DELETE', `/subscriptions/${encodeURIComponent(s.id)}`);
      cancelled = true;
    } catch (e) {
      console.error(`Account deletion: could not cancel Stripe subscription ${s.id} (${e.stripeStatus ?? ''} ${e.stripeError?.message ?? e.stripeError ?? e.message}); cancel it in the Stripe dashboard`);
    }
  }
  return cancelled;
}
