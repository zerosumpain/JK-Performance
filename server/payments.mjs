import { meOut, recordPlan } from './account.mjs';
import { emit } from './events.mjs';
import { fail, oneOf } from './http.mjs';
import { notifyCoach } from './notifications.mjs';
import { escapeHtml, plainPage } from './pages.mjs';
import { PLAN_IDS, isPerSession, planOf, planOffer, soldOnPhones } from './plans.mjs';
import { notify } from './push.mjs';
import { hooks } from './registry.mjs';
import {
  daysText, monthKey, monthName, nextMonthFirst, parseDaysText, parseSchedule, promotePending, saveSchedule, scheduleRow,
  sessionsBetween, sessionsForMonth, sessionsInMonth,
} from './sessionplan.mjs';
import {
  DEAD, INTERVALS, LIVE, PLATFORMS, checkoutBase, currentSubscription, ensureCustomer, ensurePrice, firstPaymentCoupon, itemOf, liveSubscription,
  paymentsOn, periodEndOf, planOfSubscription, savedCard, stripeApi, stripeOn, verifySignature,
} from './stripe.mjs';
import { afterCommit, nowIso, tx } from './store.mjs';
import { addDays, londonDay, londonToUtc } from './time.mjs';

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
/** The UNIX time of a London day's midnight (Stripe's anchors and cancel_at). */
const unixAt = dayString => Math.floor(londonToUtc(dayString).getTime() / 1000);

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
  const target = planOf(ctx.db, { ...ctx.user, plan });
  if (!target.listed) fail(409, 'That plan isn\'t on sale any more');
  if (platform !== 'web' && !soldOnPhones(target)) fail(403, 'That plan isn\'t sold in the app');
  const schedule = isPerSession(target) ? parseSchedule(b.perWeek, b.days, target.maxPerWeek) : null;
  const price = await ensurePrice(ctx.db, ctx.config, coachId, plan, interval);
  const customer = await ensureCustomer(ctx.db, ctx.config, ctx.user);
  const metadata = { userId: ctx.user.id, coachId, plan, interval };
  // An offer announced in the app comes off the first payment.
  const offer = schedule ? null : planOffer(ctx.db, ctx.user, price.amountPence);
  const base = checkoutBase(ctx.config, { user: ctx.user, customer, kind: 'subscription', platform,
    metadata: offer ? { ...metadata, discountId: offer.id, cutPence: String(offer.cutPence) } : metadata });
  const body = schedule ? perSessionCheckout(base, metadata, price, schedule, target) : {
    ...base, mode: 'subscription', line_items: [{ price: price.priceId, quantity: 1 }], subscription_data: { metadata },
    ...(offer ? { discounts: [{ coupon: await firstPaymentCoupon(ctx.config, offer) }] } : {}),
  };
  const session = await stripeApi(ctx.config, 'POST', '/checkout/sessions', body);
  return { url: session.url };
}

/**
 * Per session Checkout: the recurring Price of one session at quantity = next
 * month's sessions, anchored to the 1st of next month 00:00 London with no
 * proration, plus a one-time line for the sessions left this month (today
 * counts), left out when there are none.
 */
export function perSessionCheckout(base, metadata, price, { perWeek, days }, plan, today = londonDay()) {
  const next = nextMonthFirst(today);
  const now = sessionsBetween(today, next, days);
  const meta = { ...metadata, perWeek: String(perWeek), days: daysText(days), startedOn: today };
  return {
    ...base, metadata: meta, mode: 'subscription',
    line_items: [
      { price: price.priceId, quantity: sessionsInMonth(monthKey(next), days) },
      ...(now ? [{ quantity: now, price_data: { currency: 'gbp', unit_amount: price.amountPence,
        product_data: { name: `${plan.name}: ${now} session${now === 1 ? '' : 's'}, rest of ${monthName(monthKey(today))}` } } }] : []),
    ],
    subscription_data: { metadata: meta, billing_cycle_anchor: unixAt(next), proration_behavior: 'none' },
  };
}

/**
 * Change a live subscription. The Me returned is bare, like
 * POST /api/me/membership, and current (rows are refreshed from Stripe's answer,
 * the same object the webhook brings next).
 *
 * - `plan:'none'`: cancel at period end (and drop a scheduled switch).
 * - the current flat plan and interval while cancelling: resume.
 * - another flat plan or interval: switch now, prorated.
 * - Per session → Per session `{perWeek, days}`: the new schedule is pending from the 1st of next month (the month-end clock sets
 *   the quantity), and a cancelling subscription resumes.
 * - flat ↔ Per session: from the 1st of next month. The old subscription gets `cancel_at` = that 1st 00:00 London with
 *   `proration_behavior=create_prorations` (Stripe bills a flat plan only up to then), and plan_switches remembers the new plan,
 *   which the clock starts on the 1st on the card the old one used. No saved card: 409 `checkout_required`.
 */
async function changeSubscription(_req, ctx) {
  payer(ctx);
  const { db, config, user } = ctx;
  const b = ctx.body;
  const plan = oneOf(b.plan, 'plan', PLAN_IDS);
  const row = live(db, user.id);
  if (!row) fail(404, 'No membership to change: subscribe first');
  const target = planOf(db, { ...user, plan });
  const fromPerSession = row.plan === 'session' || isPerSession(planOf(db, { ...user, plan: row.plan }));
  const toPerSession = isPerSession(target);
  const interval = toPerSession ? 'month' : plan === 'none' ? row.interval : oneOf(b.interval ?? row.interval, 'interval', INTERVALS);
  const path = `/subscriptions/${encodeURIComponent(row.id)}`;
  const pending = db.prepare('SELECT * FROM plan_switches WHERE user_id=?').get(user.id);
  const today = londonDay();
  const next = nextMonthFirst(today);
  const checkPlatform = () => {
    if (b.platform !== undefined && !purchasable(config, oneOf(b.platform, 'platform', PLATFORMS))) fail(403, 'Changing plan isn\'t available in the iPhone app');
    if (b.platform !== undefined && b.platform !== 'web' && !soldOnPhones(target)) fail(403, 'That plan isn\'t sold in the app');
    if (!target.listed) fail(409, 'That plan isn\'t on sale any more');
  };
  // Calling off a scheduled switch: the old subscription carries on.
  const dropSwitch = async () => {
    if (!pending) return null;
    const out = await stripeApi(config, 'POST', path, { cancel_at: '' });
    db.prepare('DELETE FROM plan_switches WHERE user_id=?').run(user.id);
    return out;
  };
  let sub = null;
  if (plan === 'none') {
    sub = (await dropSwitch()) ?? sub;
    if (!row.cancel_at_period_end) sub = await stripeApi(config, 'POST', path, { cancel_at_period_end: true });
  } else if (toPerSession && fromPerSession) {
    // No perWeek/days = "keep my plan": call off a switch or a cancellation and leave the schedule (and any pending change) alone.
    const keep = b.perWeek === undefined && b.days === undefined;
    const schedule = keep ? null : parseSchedule(b.perWeek, b.days, target.maxPerWeek);
    sub = await dropSwitch();
    if (row.cancel_at_period_end) sub = await stripeApi(config, 'POST', path, { cancel_at_period_end: false });
    if (schedule) tx(db, () => saveSchedule(db, user.id, { days: schedule.days, pendingFrom: next }));
  } else if (toPerSession !== fromPerSession) {
    checkPlatform();
    const schedule = toPerSession ? parseSchedule(b.perWeek, b.days, target.maxPerWeek) : null;
    const card = await savedCard(config, row.id, userById(db, user.id).stripe_customer_id);
    if (!card) fail(409, 'checkout_required');
    sub = await stripeApi(config, 'POST', path, { cancel_at: unixAt(next), cancel_at_period_end: false, proration_behavior: 'create_prorations' });
    db.prepare(`INSERT INTO plan_switches (user_id, from_subscription, to_plan, interval, days, payment_method, starts_on, failures, last_error, created_at)
      VALUES (?,?,?,?,?,?,?,0,NULL,?) ON CONFLICT (user_id) DO UPDATE SET from_subscription=excluded.from_subscription, to_plan=excluded.to_plan,
        interval=excluded.interval, days=excluded.days, payment_method=excluded.payment_method, starts_on=excluded.starts_on, failures=0, last_error=NULL, created_at=excluded.created_at`)
      .run(user.id, row.id, plan, interval, schedule ? daysText(schedule.days) : null, card, next, nowIso());
  } else if (plan === row.plan && interval === row.interval) {
    sub = await dropSwitch();
    if (row.cancel_at_period_end) sub = await stripeApi(config, 'POST', path, { cancel_at_period_end: false });
  } else {
    checkPlatform();
    await dropSwitch();
    const price = await ensurePrice(db, config, user.coach_id, plan, interval);
    const current = await stripeApi(config, 'GET', path);
    const item = current.items?.data?.[0]?.id;
    if (!item) fail(502, 'Card payments aren\'t available right now. Try again in a few minutes.');
    sub = await stripeApi(config, 'POST', path, {
      items: [{ id: item, price: price.priceId }], proration_behavior: 'create_prorations', cancel_at_period_end: false,
      metadata: { userId: user.id, coachId: user.coach_id, plan, interval },
    });
  }
  if (sub) tx(db, () => mirror(db, sub));
  return meOut(db, userById(db, user.id));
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
  const item = itemOf(sub);
  db.prepare(`INSERT INTO stripe_subscriptions (id, user_id, coach_id, plan, interval, price_id, status, current_period_end, cancel_at_period_end, item_id, quantity, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (id) DO UPDATE SET plan=excluded.plan, interval=excluded.interval, price_id=excluded.price_id, status=excluded.status,
      current_period_end=excluded.current_period_end, cancel_at_period_end=excluded.cancel_at_period_end, item_id=excluded.item_id,
      quantity=excluded.quantity, updated_at=excluded.updated_at`)
    .run(sub.id, user.id, user.coach_id || sub.metadata?.coachId, planId, INTERVALS.includes(interval) ? interval : 'month', priceId,
      String(sub.status), periodEndOf(sub), sub.cancel_at_period_end ? 1 : 0, item?.id ?? null, item?.quantity ?? null, at, at);
  // A new Per session subscription brings its schedule in its metadata (Checkout, or a switch the clock started).
  if (planId === 'session' && sub.metadata?.days && scheduleRow(db, user.id)?.subscription_id !== sub.id && LIVE.includes(String(sub.status))) {
    saveSchedule(db, user.id, { days: parseDaysText(sub.metadata.days), startedOn: sub.metadata.startedOn || londonDay(),
      sessionPence: item?.price?.unit_amount ?? null, subscriptionId: sub.id });
  }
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
  // A switch in progress: the old subscription ended at midnight and the clock is about to start the new one.
  if (next === 'none' && db.prepare('SELECT 1 FROM plan_switches WHERE user_id=?').get(user.id)) return;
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
  if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed' || event.type === 'invoice.created') {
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
  if (event.type === 'invoice.created' && got.invoice) await sessionBackstop(db, config, got.invoice);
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

// MARK: - Per session: the month's quantity, pending schedules and switches

/**
 * The `core.sessionPlans` clock (every 10 minutes, `now` injected):
 * 1. a pending schedule whose 1st has come becomes the schedule;
 * 2. switches due today start: the new subscription on the saved card (a Per session one at this month's sessions), then the
 *    old one, already ended by its cancel_at, is history;
 * 3. on the last day of a month (London), every live Per session subscription's quantity is set to next month's sessions with
 *    proration_behavior=none, so Stripe's draft for the 1st at 00:00 London is right. A change made in the last minutes is
 *    caught by the invoice.created backstop below.
 */
export async function runSessionPlans(db, config, now = new Date()) {
  const today = londonDay(now);
  const out = { promoted: promotePending(db, today), switched: 0, quantities: 0, failed: 0 };
  if (!config.stripe) return out;
  for (const sw of db.prepare('SELECT * FROM plan_switches WHERE starts_on<=?').all(today)) {
    try {
      await startSwitch(db, config, sw, today);
      out.switched++;
    } catch (e) {
      out.failed++;
      switchFailed(db, config, sw, e);
    }
  }
  if (addDays(today, 1) !== nextMonthFirst(today)) return out;
  const month = monthKey(nextMonthFirst(today));
  const subs = db.prepare(`SELECT s.* FROM stripe_subscriptions s WHERE s.plan='session' AND s.status IN ('active','trialing','past_due') AND s.cancel_at_period_end=0
    AND NOT EXISTS (SELECT 1 FROM plan_switches w WHERE w.from_subscription=s.id)`).all();
  for (const s of subs) {
    const want = sessionsForMonth(scheduleRow(db, s.user_id), month);
    if (!want || want === s.quantity) continue;
    try {
      const item = s.item_id ?? itemOf(await stripeApi(config, 'GET', `/subscriptions/${encodeURIComponent(s.id)}`))?.id;
      const sub = await stripeApi(config, 'POST', `/subscriptions/${encodeURIComponent(s.id)}`, { items: [{ id: item, quantity: want }], proration_behavior: 'none' });
      tx(db, () => mirror(db, sub));
      out.quantities++;
    } catch (e) {
      out.failed++;
      console.error(`Per session quantity for ${s.id}: ${e.stripeError?.message ?? e.message}`);
    }
  }
  return out;
}

async function startSwitch(db, config, sw, today) {
  const user = userById(db, sw.user_id);
  if (!user) { db.prepare('DELETE FROM plan_switches WHERE user_id=?').run(sw.user_id); return; }
  const price = await ensurePrice(db, config, user.coach_id, sw.to_plan, sw.interval);
  const days = parseDaysText(sw.days);
  const perSession = sw.to_plan === 'session';
  const metadata = { userId: user.id, coachId: user.coach_id, plan: sw.to_plan, interval: sw.interval,
    ...(perSession ? { perWeek: String(days.length), days: daysText(days), startedOn: sw.starts_on } : {}) };
  const sub = await stripeApi(config, 'POST', '/subscriptions', {
    customer: user.stripe_customer_id, default_payment_method: sw.payment_method, metadata,
    items: [{ price: price.priceId, quantity: perSession ? sessionsInMonth(monthKey(sw.starts_on), days) : 1 }],
    proration_behavior: 'none', payment_behavior: 'allow_incomplete',
  }, { idempotencyKey: `jk-switch-${user.id}-${sw.starts_on}-${sw.to_plan}` });
  tx(db, () => {
    db.prepare('DELETE FROM plan_switches WHERE user_id=?').run(user.id);
    mirror(db, sub);
  });
}

/** A switch that could not start: retried by the next ticks; after three failures it is dropped and both sides hear. */
function switchFailed(db, config, sw, e) {
  console.error(`Plan switch for ${sw.user_id}: ${e.stripeError?.message ?? e.message}`);
  tx(db, () => {
    db.prepare('UPDATE plan_switches SET failures=failures+1, last_error=? WHERE user_id=?').run(String(e.stripeError?.message ?? e.message).slice(0, 300), sw.user_id);
    if (sw.failures + 1 < 3) return;
    db.prepare('DELETE FROM plan_switches WHERE user_id=?').run(sw.user_id);
    const user = userById(db, sw.user_id);
    if (!user) return;
    applyPlan(db, user);
    afterCommit(() => notify(db, config, user.id, { title: 'Your plan didn\'t switch', body: 'Your card couldn\'t be charged for your new plan. Choose a plan again in Membership.', kind: 'membership' }));
    if (user.coach_id) notifyCoach(db, config, user.coach_id, { clientId: user.id, kind: 'cardFailed', title: `${user.name}: plan switch failed`,
      body: 'Their new plan could not start on the saved card.', path: `/clients/${user.id}/billing`, icon: 'credit_card_off', tone: 'attention', dedupe: `switchFailed:${user.id}:${sw.starts_on}` });
  });
}

/**
 * The backstop for a Per session month: on `invoice.created` for a `subscription_cycle` draft, if the sessions billed (the
 * line's quantity plus our earlier adjustments) differ from the schedule's sessions for that month, an invoice item for the
 * difference goes onto the draft before Stripe finalises it (drafts stay open about an hour). Idempotent: a replay finds
 * nothing to add.
 */
async function sessionBackstop(db, config, invoice) {
  if (invoice.billing_reason !== 'subscription_cycle' || invoice.status !== 'draft') return;
  const sub = db.prepare("SELECT * FROM stripe_subscriptions WHERE id=? AND plan='session'").get(invoiceSubscription(invoice));
  if (!sub) return;
  const lines = invoice.lines?.data ?? [];
  const line = lines.find(l => l.price?.id === sub.price_id) ?? lines.find(l => l.price?.recurring);
  if (!line?.period?.start) return;
  const month = monthKey(londonDay(new Date(line.period.start * 1000)));
  const want = sessionsForMonth(scheduleRow(db, sub.user_id), month);
  const adjusted = lines.reduce((n, l) => n + (Number(l.metadata?.jkSessionAdjust) || 0), 0);
  const diff = want - ((line.quantity ?? 0) + adjusted);
  const unit = line.price?.unit_amount;
  if (!diff || !unit) return;
  await stripeApi(config, 'POST', '/invoiceitems', {
    customer: subIdOf(invoice.customer), invoice: invoice.id, currency: 'gbp', amount: diff * unit,
    description: `Per session: ${diff > 0 ? '+' : ''}${diff} session${Math.abs(diff) === 1 ? '' : 's'} to match ${monthName(month)}`,
    metadata: { jkSessionAdjust: String(diff), month },
  }, { idempotencyKey: `jk-backstop-${invoice.id}-${want}` });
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
  package: 'Payment received. Your sessions are added as soon as Stripe confirms it, usually within a few seconds.',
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
