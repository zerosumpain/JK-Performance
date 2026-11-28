import { meOut, recordPlan } from './account.mjs';
import { emit } from './events.mjs';
import { fail, oneOf } from './http.mjs';
import { notifyCoach } from './notifications.mjs';
import { escapeHtml, plainPage } from './pages.mjs';
import { PLAN_IDS, planOf } from './plans.mjs';
import { notify } from './push.mjs';
import { hooks } from './registry.mjs';
import {
  DEAD, INTERVALS, LIVE, PLATFORMS, checkoutBase, currentSubscription, ensureCustomer, ensurePrice, liveSubscription,
  paymentsOn, periodEndOf, planOfSubscription, stripeApi, stripeOn, verifySignature,
} from './stripe.mjs';
import { afterCommit, nowIso, tx } from './store.mjs';

/**
 * Plan subscriptions through Stripe (docs/design/stripe.md): what the apps
 * ask before showing Subscribe, Checkout, switching and cancelling, the
 * Customer Portal, the webhook, and the pages Stripe sends the browser back
 * to. A core module registered in app.mjs like android.mjs, because plans
 * change only through account.mjs's recordPlan + membership.changed, and
 * features may not import account.mjs.
 *
 * The ledger (billing feature) hears about Stripe money through the
 * `stripeEvent` feature hook, called inside the webhook's one transaction,
 * so the event row, the plan change and the ledger rows commit together or
 * not at all (Stripe then retries).
 */

const APP_LINK = 'jkperformance://billing';

const live = (db, userId) => liveSubscription(db, userId);
const userById = (db, id) => (id ? db.prepare('SELECT * FROM users WHERE id=?').get(id) : null);

/** Every payment route: clients only, never a demo account, and Stripe on. */
function payer(ctx, { needPayments = true } = {}) {
  if (ctx.user.is_demo) fail(403, 'Demo accounts can\'t pay');
  if (ctx.user.role !== 'client') fail(403, 'Clients only');
  if (needPayments ? !paymentsOn(ctx.config) : !stripeOn(ctx.config)) fail(403, 'Payments are off on this server');
}

const purchasable = (config, platform) => !(platform === 'ios' && config.stripe && !config.stripe.iosPurchase);

// MARK: - What the apps show

function paymentsInfo(_req, ctx) {
  const platform = PLATFORMS.includes(ctx.query.platform) ? ctx.query.platform : 'web';
  const enabled = paymentsOn(ctx.config);
  return { enabled, provider: enabled ? 'stripe' : null, canPurchase: enabled && purchasable(ctx.config, platform) && !ctx.user?.is_demo };
}

// MARK: - Checkout, switch, cancel, portal

async function checkout(_req, ctx) {
  payer(ctx);
  const b = ctx.body;
  const platform = oneOf(b.platform, 'platform', PLATFORMS);
  if (!purchasable(ctx.config, platform)) fail(403, 'Joining isn\'t available in the iPhone app');
  const plan = oneOf(b.plan, 'plan', PLAN_IDS.filter(p => p !== 'none'));
  const interval = oneOf(b.interval, 'interval', INTERVALS);
  if (live(ctx.db, ctx.user.id)) fail(409, 'You already have a membership: change plan instead');
  const coachId = ctx.user.coach_id;
  const price = await ensurePrice(ctx.db, ctx.config, coachId, plan, interval);
  const customer = await ensureCustomer(ctx.db, ctx.config, ctx.user);
  const metadata = { userId: ctx.user.id, coachId, plan, interval };
  const session = await stripeApi(ctx.config, 'POST', '/checkout/sessions', {
    ...checkoutBase(ctx.config, { user: ctx.user, customer, kind: 'subscription', platform, metadata }),
    mode: 'subscription',
    line_items: [{ price: price.priceId, quantity: 1 }],
    subscription_data: { metadata },
  });
  return { url: session.url };
}

/**
 * Switch plan (prorated), cancel at period end (`plan: 'none'`) or resume
 * (the current plan and interval while cancelling). The row is refreshed from
 * Stripe's answer, the same object the webhook will bring, so the Me returned (bare,
 * like POST /api/me/membership) is current.
 */
async function changeSubscription(_req, ctx) {
  payer(ctx);
  const b = ctx.body;
  const plan = oneOf(b.plan, 'plan', PLAN_IDS);
  const row = live(ctx.db, ctx.user.id);
  if (!row) fail(404, 'No membership to change: subscribe first');
  const interval = plan === 'none' ? row.interval : oneOf(b.interval ?? row.interval, 'interval', INTERVALS);
  const path = `/subscriptions/${encodeURIComponent(row.id)}`;
  let sub;
  if (plan === 'none') {
    sub = row.cancel_at_period_end ? null : await stripeApi(ctx.config, 'POST', path, { cancel_at_period_end: true });
  } else if (plan === row.plan && interval === row.interval) {
    sub = row.cancel_at_period_end ? await stripeApi(ctx.config, 'POST', path, { cancel_at_period_end: false }) : null;
  } else {
    if (b.platform !== undefined && !purchasable(ctx.config, oneOf(b.platform, 'platform', PLATFORMS))) fail(403, 'Changing plan isn\'t available in the iPhone app');
    const price = await ensurePrice(ctx.db, ctx.config, ctx.user.coach_id, plan, interval);
    const current = await stripeApi(ctx.config, 'GET', path);
    const item = current.items?.data?.[0]?.id;
    if (!item) fail(502, 'Card payments aren\'t available right now. Try again in a few minutes.');
    sub = await stripeApi(ctx.config, 'POST', path, {
      items: [{ id: item, price: price.priceId }], proration_behavior: 'create_prorations', cancel_at_period_end: false,
      metadata: { userId: ctx.user.id, coachId: ctx.user.coach_id, plan, interval },
    });
  }
  if (sub) tx(ctx.db, () => mirror(ctx.db, sub));
  return meOut(ctx.db, userById(ctx.db, ctx.user.id));
}

async function billingPortal(_req, ctx) {
  payer(ctx, { needPayments: false });
  const platform = oneOf(ctx.body.platform ?? 'web', 'platform', PLATFORMS);
  const customer = userById(ctx.db, ctx.user.id).stripe_customer_id;
  if (!customer) fail(404, 'No billing account yet');
  const session = await stripeApi(ctx.config, 'POST', '/billing_portal/sessions', {
    customer, return_url: `${new URL(ctx.config.publicUrl).origin}/pay/done?kind=portal&platform=${platform}`,
  });
  return { url: session.url };
}

// MARK: - Mirroring Stripe

/**
 * Write Stripe's subscription into stripe_subscriptions and set the client's
 * plan from it (inside the caller's tx). The user comes from metadata.userId,
 * else the customer. Returns {row, user}, or null for a subscription that is
 * not one of ours.
 */
export function mirror(db, sub) {
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  let user = userById(db, sub.metadata?.userId);
  if (!user && customer) user = db.prepare('SELECT * FROM users WHERE stripe_customer_id=?').get(customer);
  if (!user || user.role !== 'client') { console.warn(`Stripe subscription ${sub.id}: no client for it`); return null; }
  const prior = db.prepare('SELECT * FROM stripe_subscriptions WHERE id=?').get(sub.id);
  const { plan, interval, priceId } = planOfSubscription(db, sub);
  const planId = PLAN_IDS.includes(plan) ? plan : prior?.plan ?? 'none';
  const at = nowIso();
  db.prepare(`INSERT INTO stripe_subscriptions (id, user_id, coach_id, plan, interval, price_id, status, current_period_end, cancel_at_period_end, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (id) DO UPDATE SET plan=excluded.plan, interval=excluded.interval, price_id=excluded.price_id, status=excluded.status,
      current_period_end=excluded.current_period_end, cancel_at_period_end=excluded.cancel_at_period_end, updated_at=excluded.updated_at`)
    .run(sub.id, user.id, sub.metadata?.coachId || user.coach_id, planId, INTERVALS.includes(interval) ? interval : 'month', priceId,
      String(sub.status), periodEndOf(sub), sub.cancel_at_period_end ? 1 : 0, at, at);
  if (customer) db.prepare('UPDATE users SET stripe_customer_id=COALESCE(stripe_customer_id, ?) WHERE id=?').run(customer, user.id);
  applyPlan(db, user);
  return { row: db.prepare('SELECT * FROM stripe_subscriptions WHERE id=?').get(sub.id), user: userById(db, user.id) };
}

/**
 * users.plan from the client's subscriptions: the live one's plan; none once
 * the last one is canceled / unpaid / expired; otherwise (incomplete) unchanged.
 * Emits membership.changed only when the plan actually changes.
 */
function applyPlan(db, user) {
  const row = currentSubscription(db, user.id);
  if (!row) return;
  const next = LIVE.includes(row.status) ? row.plan : DEAD.includes(row.status) ? 'none' : null;
  if (!next || next === user.plan) return;
  recordPlan(db, user.id, next);
  emit(db, 'membership.changed', { coachId: user.coach_id, clientId: user.id, summary: `Plan: ${planOf(db, { ...user, plan: next }).name}`, from: user.plan, to: next });
}

// MARK: - Webhook

const subIdOf = v => (typeof v === 'string' ? v : v?.id ?? null);
const invoiceSubscription = inv => subIdOf(inv.subscription) ?? subIdOf(inv.parent?.subscription_details?.subscription) ?? null;

/**
 * The network half of handling an event, before the transaction: the
 * subscription and invoice it concerns, fetched fresh at our pinned API
 * version (so out-of-order deliveries mirror Stripe's current state).
 */
async function gather(config, event) {
  const o = event.data?.object ?? {};
  const fetchSub = async id => {
    try { return await stripeApi(config, 'GET', `/subscriptions/${encodeURIComponent(id)}`); } catch (e) {
      if (e.stripeStatus === 404) return null;
      throw e;
    }
  };
  if (event.type === 'checkout.session.completed') {
    return { session: o, subscription: o.mode === 'subscription' && o.subscription ? await fetchSub(subIdOf(o.subscription)) : null };
  }
  if (event.type.startsWith('customer.subscription.')) return { subscription: (await fetchSub(o.id)) ?? o };
  if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    const invoice = await stripeApi(config, 'GET', `/invoices/${encodeURIComponent(o.id)}`);
    const subId = invoiceSubscription(invoice);
    return { invoice, subscription: subId ? await fetchSub(subId) : null };
  }
  return {};
}

async function webhook(req, ctx) {
  const { db, config } = ctx;
  if (!config.stripe) fail(404, 'Not found');
  const raw = ctx.rawBody ?? Buffer.alloc(0);
  const check = verifySignature(config.stripe.webhookSecret, req.headers['stripe-signature'], raw);
  if (!check.ok) fail(400, `Bad signature: ${check.reason}`);
  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { fail(400, 'Body is not valid JSON'); }
  if (typeof event?.id !== 'string' || typeof event.type !== 'string') fail(400, 'Not a Stripe event');
  if (db.prepare('SELECT 1 FROM stripe_events WHERE id=?').get(event.id)) return { received: true };
  const got = await gather(config, event);
  tx(db, () => {
    // A second delivery that raced this one past the first check commits nothing twice.
    if (db.prepare('SELECT 1 FROM stripe_events WHERE id=?').get(event.id)) return;
    db.prepare('INSERT INTO stripe_events (id, type, received_at) VALUES (?,?,?)').run(event.id, event.type, nowIso());
    const mirrored = got.subscription ? mirror(db, got.subscription) : null;
    const customer = subIdOf(got.invoice?.customer ?? got.session?.customer);
    const user = mirrored?.user ?? userById(db, got.session?.metadata?.userId)
      ?? (customer ? db.prepare('SELECT * FROM users WHERE stripe_customer_id=?').get(customer) : null);
    if (event.type === 'invoice.payment_failed' && user) paymentFailed(db, config, user, got.invoice);
    const payload = { type: event.type, eventId: event.id, object: event.data?.object ?? {}, session: got.session ?? null, invoice: got.invoice ?? null,
      subscription: mirrored?.row ?? null, user: user ?? null };
    for (const [, fn] of hooks('stripeEvent')) fn(db, config, payload);
  });
  return { received: true };
}

/** A card payment that didn't go through: the client hears on their phone, the coach in the desk (the need comes from past_due). */
function paymentFailed(db, config, user, invoice) {
  afterCommit(() => notify(db, config, user.id, { title: 'Card payment failed', body: 'Your card payment didn\'t go through. Update your card in Membership.', kind: 'membership' }));
  if (user.coach_id) {
    notifyCoach(db, config, user.coach_id, { clientId: user.id, kind: 'cardFailed', title: `${user.name}: card payment failed`,
      body: 'Stripe will try again. They have been asked to update their card.', path: `/clients/${user.id}/billing`, icon: 'credit_card_off', tone: 'attention',
      dedupe: `cardFailed:${invoice?.id ?? user.id}` });
  }
}

// MARK: - Pages Stripe sends the browser back to

/** Back to the app (or, on the web, a page that says so). `status` goes in jkperformance://billing?status=…. */
export function backToApp(ctx, status, { title, line }) {
  const platform = PLATFORMS.includes(ctx.query.platform) ? ctx.query.platform : 'web';
  const app = platform !== 'web';
  const link = `${APP_LINK}?${new URLSearchParams({ status, ...(ctx.query.kind ? { kind: String(ctx.query.kind).slice(0, 20) } : {}) })}`;
  return plainPage(200, title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(line)}</p>${app ? `<p><a class="btn" href="${escapeHtml(link)}">Back to the app</a></p>` : '<p>You can close this page.</p>'}`,
    { script: app ? `location.replace(${JSON.stringify(link)})` : null });
}

const DONE_LINE = {
  subscription: 'Payment received. Your membership starts as soon as Stripe confirms it, usually within a few seconds.',
  invoice: 'Payment received. Thank you.',
  portal: 'All done — back to the app.',
};
const done = (_req, ctx) => backToApp(ctx, 'success', { title: ctx.query.kind === 'portal' ? 'Billing updated' : 'Payment received', line: DONE_LINE[ctx.query.kind] ?? DONE_LINE.invoice });
const cancelled = (_req, ctx) => backToApp(ctx, 'cancelled', { title: 'Payment cancelled', line: 'Nothing was charged.' });

export function paymentRoutes(r) {
  r.add('GET', '/api/payments', paymentsInfo, { public: true });
  r.add('POST', '/api/me/checkout', checkout);
  r.add('POST', '/api/me/subscription', changeSubscription);
  r.add('POST', '/api/me/billing-portal', billingPortal);
  r.add('POST', '/api/stripe/webhook', webhook, { public: true, rawBody: 256 * 1024 });
  r.add('GET', '/pay/done', done, { public: true });
  r.add('GET', '/pay/cancelled', cancelled, { public: true });
}
