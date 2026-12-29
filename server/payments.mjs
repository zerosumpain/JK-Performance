import { mayUseServices } from './access.mjs';
import { meOut, recordPlan } from './account.mjs';
import { emit } from './events.mjs';
import { fail, oneOf } from './http.mjs';
import { notifyCoach } from './notifications.mjs';
import { escapeHtml, plainPage } from './pages.mjs';
import { allPlansFor, isPerSession, planName, planOf, planOffer, soldOnPhones, wantedPlan } from './plans.mjs';
import { addTerm, lastPaidTerm, paidTerm, startWaiting, termDays, waitForSubscription, waitingTerm } from './planterms.mjs';
import { fmtDay } from './prices.mjs';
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
  return { enabled, provider: enabled ? 'stripe' : null, canPurchase: enabled && purchasable(ctx.config, platform) && !ctx.user?.is_demo,
    // Only said when it is so: with nothing to buy here either, the app must not send them to a conversation that is shut to them.
    ...(ctx.user && !mayUseServices(ctx) ? { canMessage: false } : {}) };
}

// MARK: - Checkout, switch, cancel, portal

async function checkout(_req, ctx) {
  payer(ctx);
  const b = ctx.body;
  const platform = oneOf(b.platform, 'platform', PLATFORMS);
  if (!purchasable(ctx.config, platform)) fail(403, 'Joining isn\'t available in the iPhone app');
  const coachId = ctx.user.coach_id;
  const target = wantedPlan(ctx.db, coachId, b.plan), plan = target.id;
  if (plan === 'none') fail(400, 'That plan has no price to pay');
  const interval = oneOf(b.interval, 'interval', [...INTERVALS, 'once']), once = interval === 'once';
  const row = live(ctx.db, ctx.user.id), paid = lastPaidTerm(ctx.db, ctx.user.id);
  // One payment can be bought ahead: it starts when a membership that is ending ends, or adds on to the same plan.
  if (row && !(once && row.cancel_at_period_end)) fail(409, once ? 'You already have a membership. Cancel it first, and this plan can start when the time you have paid for ends' : 'You already have a membership: change plan instead');
  if (paid && !(once && paid.plan === plan)) fail(409, `${planName(ctx.db, coachId, paid.plan)} is paid for until ${fmtDay(paid.ends_on)}. You can choose another plan from then`);
  if (!target.listed) fail(409, 'That plan isn\'t on sale any more');
  if (platform !== 'web' && !soldOnPhones(target)) fail(403, 'That plan isn\'t sold in the app');
  const schedule = isPerSession(target) ? parseSchedule(b.perWeek, b.days, target.maxPerWeek) : null;
  const price = await ensurePrice(ctx.db, ctx.config, coachId, plan, interval);
  const customer = await ensureCustomer(ctx.db, ctx.config, ctx.user);
  const metadata = { userId: ctx.user.id, coachId, plan, interval };
  if (once) return onlyPage(ctx, await oneTimeCheckout(ctx, { customer, platform, metadata, price, target }));
  // An offer announced in the app comes off the first payment.
  const offer = schedule ? null : planOffer(ctx.db, ctx.user, price.amountPence);
  const base = checkoutBase(ctx.config, { user: ctx.user, customer, kind: 'subscription', platform,
    metadata: offer ? { ...metadata, discountId: offer.id, cutPence: String(offer.cutPence) } : metadata });
  const body = schedule ? perSessionCheckout(base, metadata, price, schedule, target) : {
    ...base, mode: 'subscription', line_items: [{ price: price.priceId, quantity: 1 }], subscription_data: { metadata },
    ...(offer ? { discounts: [{ coupon: await firstPaymentCoupon(ctx.config, offer) }] } : {}),
  };
  return onlyPage(ctx, body);
}

/**
 * Open a payment page for a plan, and close the one opened before it: two left open could both be paid. Someone who has just
 * paid on the first is told so (its webhook, which starts the plan, forgets the page).
 */
async function onlyPage({ db, config, user }, body) {
  const session = await stripeApi(config, 'POST', '/checkout/sessions', body), remember = id => db.prepare('UPDATE users SET stripe_checkout_id=? WHERE id=?').run(id, user.id);
  const before = userById(db, user.id).stripe_checkout_id;
  remember(session.id);
  if (before && !await closePage(config, before)) {
    await closePage(config, session.id);
    remember(before);
    fail(409, 'Your last payment is still going through. Give it a minute, then look at your plan again');
  }
  return { url: session.url };
}
/** Close a payment page. False when it can't be, because it has been paid. */
async function closePage(config, id) {
  const path = `/checkout/sessions/${encodeURIComponent(id)}`;
  try { await stripeApi(config, 'POST', `${path}/expire`); return true; } catch (e) {
    if (!(e.stripeStatus >= 400 && e.stripeStatus < 500)) throw e;
    return e.stripeStatus === 404 || (await stripeApi(config, 'GET', path)).status !== 'complete';
  }
}

/**
 * Checkout for a one-payment plan: a payment, never a subscription, so nothing renews and there is nothing to cancel. What was
 * bought (price, how long) travels in the metadata: a later edit of the plan doesn't change it. The webhook starts it.
 */
async function oneTimeCheckout(ctx, { customer, platform, metadata, price, target }) {
  const { lasts } = target.prices.find(p => p.every === 'once'), offer = planOffer(ctx.db, ctx.user, price.amountPence);
  const meta = { ...metadata, pence: String(price.amountPence), lastsCount: String(lasts.count), lastsUnit: lasts.unit, ...(offer ? { discountId: offer.id, cutPence: String(offer.cutPence) } : {}) };
  return {
    ...checkoutBase(ctx.config, { user: ctx.user, customer, kind: 'plan', platform, metadata: meta }), mode: 'payment',
    line_items: [{ price: price.priceId, quantity: 1 }], payment_intent_data: { metadata: meta, description: `${target.name}, one payment` },
    ...(offer ? { discounts: [{ coupon: await firstPaymentCoupon(ctx.config, offer) }] } : {}),
  };
}

/** A one-payment plan paid for in Checkout: the time it bought, after any already paid for, and the plan itself. Once per session. */
function planPaidOnce(db, config, session) {
  const m = session?.metadata, user = userById(db, m?.userId);
  if (session?.mode !== 'payment' || m?.interval !== 'once' || session.payment_status !== 'paid' || user?.role !== 'client') return;
  if (db.prepare('SELECT 1 FROM plan_terms WHERE ref=?').get(session.id)) return;
  const lasts = { count: Number(m.lastsCount), unit: m.lastsUnit }, row = live(db, user.id), today = londonDay();
  const other = lastPaidTerm(db, user.id, today);
  const from = row?.current_period_end ? londonDay(new Date(row.current_period_end)) : today;
  addTerm(db, { userId: user.id, plan: m.plan, every: 'once', pence: Number(m.pence), lasts, ref: session.id, ...termDays(db, user.id, { every: 'once', lasts }, from > today ? from : today) });
  applyPlan(db, user);
  // Bought on a page left open from before: nothing runs out unused, but they may not have meant to pay for both.
  if (row && !row.cancel_at_period_end) paidTwice(db, config, user, row.plan, m.plan, 'It starts when the time that membership has paid for ends, and moves on each time it renews.', session.id);
  else if (other && other.plan !== m.plan) paidTwice(db, config, user, other.plan, m.plan, `${planName(db, user.coach_id, m.plan)} starts when the other one ends.`, session.id);
}

/** Two plans paid for at once, which the payment pages try to prevent: the coach sorts it out, so they hear in plain words. */
function paidTwice(db, config, user, first, second, what, dedupe) {
  if (!user.coach_id) return;
  const [a, b] = [first, second].map(id => planName(db, user.coach_id, id));
  notifyCoach(db, config, user.coach_id, { clientId: user.id, kind: 'paidTwice', title: a === b ? `${user.name} has paid for ${a} twice` : `${user.name} has paid for two plans: ${a} and ${b}`,
    body: `${what} Ask which one they want. If it was a mistake, cancel the other in Stripe and refund it there.`, path: `/clients/${user.id}/billing`, icon: 'credit_card_off', tone: 'attention', dedupe: `paidTwice:${dedupe}` });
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
 * Nothing is sent to Stripe until the change is known to be possible, so a refused one leaves what they had, a change that is
 * waiting included. While a one-payment plan bought ahead is waiting, only cancelling works: anything else would pay twice.
 *
 * - `plan:'none'`: cancel at period end (and drop a scheduled switch).
 * - the current flat plan and interval while cancelling: resume.
 * - another flat plan or interval: switch now, prorated.
 * - a one-payment plan is bought in Checkout once this one is cancelled, and one JK charges for as they go is set up with JK: 409.
 * - Per session → Per session `{perWeek, days}`: the new schedule is pending from the 1st of next month (the month-end clock sets
 *   the quantity), and a cancelling subscription resumes.
 * - flat ↔ Per session: from the 1st of next month. The old subscription gets `cancel_at` = that 1st 00:00 London with
 *   `proration_behavior=create_prorations` (Stripe bills a flat plan only up to then), and plan_switches remembers the new plan
 *   and the price they agreed to, which the clock starts on the 1st on the card the old one used. No saved card: 409 `checkout_required`.
 */
async function changeSubscription(_req, ctx) {
  payer(ctx);
  const { db, config, user } = ctx;
  const b = ctx.body;
  const target = wantedPlan(db, user.coach_id, b.plan), plan = target.id;
  const row = live(db, user.id), paid = row ? null : lastPaidTerm(db, user.id);
  if (paid) fail(409, `Your plan is paid for until ${fmtDay(paid.ends_on)} and then ends by itself. Nothing more is taken`);
  if (!row) fail(404, 'No membership to change: subscribe first');
  const fromPerSession = row.plan === 'session';
  const toPerSession = isPerSession(target);
  const ahead = plan === 'none' ? null : waitingTerm(db, user.id);
  if (ahead) fail(409, `You have paid for ${planName(db, user.coach_id, ahead.plan)}, which starts ${fmtDay(ahead.starts_on)} when this membership ends. Message JK if you would rather keep the membership`);
  if (b.interval === 'once') fail(409, 'That plan is one payment. Cancel your membership first, and it can start when the time you have paid for ends');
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
    const price = await ensurePrice(db, config, user.coach_id, plan, interval);
    const card = await savedCard(config, row.id, userById(db, user.id).stripe_customer_id);
    if (!card) fail(409, 'checkout_required');
    sub = await stripeApi(config, 'POST', path, { cancel_at: unixAt(next), cancel_at_period_end: false, proration_behavior: 'create_prorations' });
    db.prepare(`INSERT INTO plan_switches (user_id, from_subscription, to_plan, interval, price_id, pence, days, payment_method, starts_on, failures, last_error, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,0,NULL,?) ON CONFLICT (user_id) DO UPDATE SET from_subscription=excluded.from_subscription, to_plan=excluded.to_plan,
        interval=excluded.interval, price_id=excluded.price_id, pence=excluded.pence, days=excluded.days, payment_method=excluded.payment_method, starts_on=excluded.starts_on, failures=0, last_error=NULL, created_at=excluded.created_at`)
      .run(user.id, row.id, plan, interval, price.priceId, price.amountPence, schedule ? daysText(schedule.days) : null, card, next, nowIso());
  } else if (plan === row.plan && interval === row.interval) {
    sub = await dropSwitch();
    if (row.cancel_at_period_end) sub = await stripeApi(config, 'POST', path, { cancel_at_period_end: false });
  } else {
    checkPlatform();
    const price = await ensurePrice(db, config, user.coach_id, plan, interval);
    const current = await stripeApi(config, 'GET', path);
    const item = current.items?.data?.[0]?.id;
    if (!item) fail(502, 'Card payments aren\'t available right now. Try again in a few minutes.');
    await dropSwitch();
    sub = await stripeApi(config, 'POST', path, {
      items: [{ id: item, price: price.priceId }], proration_behavior: 'create_prorations', cancel_at_period_end: false,
      metadata: { userId: user.id, coachId: user.coach_id, plan, interval },
    });
  }
  if (sub) tx(db, () => mirror(db, sub, config));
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
 * else the customer. One-payment time waits until the time a live one has paid for ends, and a second live one is told to the
 * coach. Returns {row, user}, or null for a subscription that is
 * not one of ours.
 */
export function mirror(db, sub, config = null) {
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  let user = userById(db, sub.metadata?.userId);
  if (!user && customer) user = db.prepare('SELECT * FROM users WHERE stripe_customer_id=?').get(customer);
  if (!user || user.role !== 'client') { console.warn(`Stripe subscription ${sub.id}: no client for it`); return null; }
  const prior = db.prepare('SELECT * FROM stripe_subscriptions WHERE id=?').get(sub.id);
  const { plan, interval, priceId } = planOfSubscription(db, sub);
  // Deleted plans count: someone may be paying for one that was removed before we heard of it.
  const planId = allPlansFor(db, user.coach_id).some(p => p.id === plan) ? plan : prior?.plan ?? 'none';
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
  // The price they joined on, or changed to: what the business numbers count, whatever the plan costs later.
  const pence = item?.price?.unit_amount ?? db.prepare('SELECT amount_pence FROM stripe_prices WHERE price_id=?').get(priceId)?.amount_pence;
  if (LIVE.includes(String(sub.status)) && !['none', 'session'].includes(planId) && pence) addTerm(db, { userId: user.id, plan: planId, every: interval, pence, ref: sub.id });
  if (customer) db.prepare('UPDATE users SET stripe_customer_id=COALESCE(stripe_customer_id, ?) WHERE id=?').run(customer, user.id);
  const isLive = LIVE.includes(String(sub.status)), wasLive = LIVE.includes(prior?.status), now = live(db, user.id);
  if (now?.current_period_end) {
    const paid = lastPaidTerm(db, user.id), moved = waitForSubscription(db, user.id, londonDay(new Date(now.current_period_end)));
    // A new membership over time already paid for, or a cancelled one taken up again on Stripe's own page.
    if (isLive && paid && ((!wasLive && moved) || (prior?.cancel_at_period_end && !sub.cancel_at_period_end))) paidTwice(db, config, user, paid.plan, planId, 'The one-payment plan waits, and starts when the membership ends.', sub.id);
  } else if (!isLive && wasLive && !sub.cancel_at_period_end) startWaiting(db, user.id);
  const second = isLive && !wasLive && db.prepare(`SELECT plan FROM stripe_subscriptions WHERE user_id=? AND id<>? AND status IN (${LIVE.map(() => '?').join(',')}) LIMIT 1`).get(user.id, sub.id, ...LIVE);
  if (second) paidTwice(db, config, user, second.plan, planId, 'Both memberships will go on taking money.', sub.id);
  applyPlan(db, user);
  return { row: db.prepare('SELECT * FROM stripe_subscriptions WHERE id=?').get(sub.id), user: userById(db, user.id) };
}

/**
 * users.plan from what the client pays for: the live subscription's plan; else
 * the one-payment plan whose time it is; none once the last subscription is
 * canceled / unpaid / expired; otherwise (incomplete) unchanged.
 * Emits membership.changed only when the plan actually changes.
 */
function applyPlan(db, user, today = londonDay()) {
  const row = currentSubscription(db, user.id), term = paidTerm(db, user.id, today);
  if (!row && !term) return;
  const next = row && LIVE.includes(row.status) ? row.plan : term ? term.plan : DEAD.includes(row.status) ? 'none' : null;
  // A plan the coach put them on since (account.mjs) stands, whatever is still heard about an old subscription.
  if (next === 'none' && user.plan !== 'none') {
    const last = db.prepare('SELECT * FROM plan_terms WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
    if (last && !last.ref && last.plan === user.plan && !last.ends_on && last.created_at > row.created_at) return;
  }
  // A switch in progress: the old subscription ended at midnight and the clock is about to start the new one.
  if (next === 'none' && db.prepare('SELECT 1 FROM plan_switches WHERE user_id=?').get(user.id)) return;
  changePlan(db, user, next);
}
function changePlan(db, user, next) {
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
    const mirrored = got.subscription ? mirror(db, got.subscription, config) : null;
    const customer = subIdOf(got.invoice?.customer ?? got.session?.customer);
    const user = mirrored?.user ?? userById(db, got.session?.metadata?.userId)
      ?? (customer ? db.prepare('SELECT * FROM users WHERE stripe_customer_id=?').get(customer) : null);
    if (event.type === 'checkout.session.completed') db.prepare('UPDATE users SET stripe_checkout_id=NULL WHERE stripe_checkout_id=?').run(got.session?.id ?? '');
    if (event.type === 'checkout.session.completed') planPaidOnce(db, config, got.session);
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
 * One-payment plans, on the same clock and with or without card payments: a week before the end the client and the coach hear,
 * on its first day a plan bought ahead starts, and on the day after its last it ends by itself (back to `none`) and both hear.
 * A subscription always wins over it.
 */
export function runPlanTerms(db, config, today = londonDay()) {
  const out = { started: 0, ended: 0, warned: 0 };
  const people = db.prepare(`SELECT DISTINCT u.* FROM plan_terms t JOIN users u ON u.id=t.user_id WHERE t.ends_on IS NOT NULL
    AND (t.starts_on<=?1 AND t.ends_on>?1 OR u.plan=t.plan)`).all(today);
  for (const user of people) {
    try {
      tx(db, () => {
        if (live(db, user.id)) return;
        const now = paidTerm(db, user.id, today), name = id => planName(db, user.coach_id, id);
        const tell = (title, body, coachTitle, coachBody, dedupe) => {
          afterCommit(() => notify(db, config, user.id, { title, body, kind: 'membership' }));
          if (user.coach_id) notifyCoach(db, config, user.coach_id, { clientId: user.id, kind: 'planEnding', title: coachTitle, body: coachBody, path: `/clients/${user.id}/billing`, icon: 'event_busy', tone: 'attention', dedupe });
        };
        if (now) {
          if (now.plan !== user.plan) { changePlan(db, user, now.plan); out.started++; }
          if (!now.warned_at && now.ends_on <= addDays(today, 7) && lastPaidTerm(db, user.id, today).id === now.id) {
            db.prepare('UPDATE plan_terms SET warned_at=? WHERE id=?').run(nowIso(), now.id);
            tell(`${name(now.plan)} ends ${fmtDay(now.ends_on)}`, 'It ends by itself and nothing more is taken. To carry on, see Plans and prices.',
              `${user.name}: ${name(now.plan)} ends ${fmtDay(now.ends_on)}`, 'One payment, so it does not renew. Ask what they would like next.', `planEnding:${now.id}`);
            out.warned++;
          }
          return;
        }
        // The last thing they had on this plan was one payment, and its time is up.
        const last = db.prepare('SELECT * FROM plan_terms WHERE user_id=? AND plan=? AND starts_on<=? AND (ends_on IS NULL OR ends_on>starts_on) ORDER BY starts_on DESC, id DESC LIMIT 1').get(user.id, user.plan, today);
        if (!last?.ends_on || last.ends_on > today) return;
        changePlan(db, user, 'none');
        tell(`${name(last.plan)} has ended`, 'Nothing more is taken. To carry on, see Plans and prices.', `${user.name}: ${name(last.plan)} has ended`, 'Their one payment has run its time.', `planEnded:${last.id}`);
        out.ended++;
      });
    } catch (e) { console.error(`Plan term for ${user.id} failed`, e); }
  }
  return out;
}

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
  runPlanTerms(db, config, today);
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
      tx(db, () => mirror(db, sub, config));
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
  // At the price they agreed to: the plan may have been repriced since, or no longer be sold that way.
  const priceId = sw.price_id ?? (await ensurePrice(db, config, user.coach_id, sw.to_plan, sw.interval)).priceId;
  const days = parseDaysText(sw.days);
  const perSession = sw.to_plan === 'session';
  const metadata = { userId: user.id, coachId: user.coach_id, plan: sw.to_plan, interval: sw.interval,
    ...(perSession ? { perWeek: String(days.length), days: daysText(days), startedOn: sw.starts_on } : {}) };
  const sub = await stripeApi(config, 'POST', '/subscriptions', {
    customer: user.stripe_customer_id, default_payment_method: sw.payment_method, metadata,
    items: [{ price: priceId, quantity: perSession ? sessionsInMonth(monthKey(sw.starts_on), days) : 1 }],
    proration_behavior: 'none', payment_behavior: 'allow_incomplete',
  }, { idempotencyKey: `jk-switch-${user.id}-${sw.starts_on}-${sw.to_plan}-${priceId}` });
  tx(db, () => {
    db.prepare('DELETE FROM plan_switches WHERE user_id=?').run(user.id);
    mirror(db, sub, config);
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
    description: `${planName(db, sub.coach_id, 'session')}: ${diff > 0 ? '+' : ''}${diff} session${Math.abs(diff) === 1 ? '' : 's'} to match ${monthName(month)}`,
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
    { script: app ? `location.replace(${JSON.stringify(link)})` : null, plates: status === 'success' && ctx.query.kind !== 'portal' ? ['Paid'] : [] });
}

const DONE_LINE = {
  subscription: 'Your membership starts as soon as Stripe confirms it, usually within a few seconds.',
  invoice: 'Thank you.',
  plan: 'Your plan starts as soon as Stripe confirms it, usually within a few seconds. It was one payment, so nothing renews.',
  package: 'Your sessions are added as soon as Stripe confirms it, usually within a few seconds.',
  portal: 'All done. Back to the app.',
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
