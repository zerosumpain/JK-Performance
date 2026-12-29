import { directText, endOf, leadPrice, monthlyOf, priceOut } from './prices.mjs';
import { planOf, pricesAt, sessionPenceAt } from './plans.mjs';
import { sessionMonthPence } from './sessionplan.mjs';
import { nowIso } from './store.mjs';
import { LIVE } from './stripe.mjs';
import { addDays, daysBetween, londonDay, londonToUtc, mondayOf, monthBounds } from './time.mjs';

/**
 * What each client agreed to pay for their plan, and until when: one row in
 * plan_terms each time that starts or changes. Only one-payment time is ever
 * moved: cut short when they go on to something else (endTerms), or put off
 * while a card subscription runs, which comes first (waitForSubscription).
 *
 * `every` is the frequency (prices.mjs) and `pence` the price they joined on,
 * or null while nothing holds them to one (no card payments), when it is the
 * coach's price of the day. `ends_on` is the first day after a one-payment
 * plan (`lasts` is how long that is); a plan that renews has neither. `ref` is
 * the Stripe subscription, or the Checkout session that paid once, so a second
 * delivery adds nothing. No `ref` means the coach set it by hand. The Per
 * session plan keeps its record in session_plans; its term here (every
 * 'session') only says that the coach put them on it, and when.
 */

/** Add a term. With a `ref`, only when it says something its last one didn't. Returns whether it did. */
export function addTerm(db, { userId, plan, every, pence = null, startsOn = londonDay(), endsOn = null, lasts = null, ref = null }) {
  const last = ref ? db.prepare('SELECT * FROM plan_terms WHERE ref=? ORDER BY id DESC LIMIT 1').get(ref) : null;
  if (last && last.plan === plan && last.every === every && last.pence === pence) return false;
  db.prepare('INSERT INTO plan_terms (user_id, plan, every, pence, starts_on, ends_on, lasts, ref, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(userId, plan, every, pence, startsOn, endsOn, lasts ? JSON.stringify(lasts) : null, ref, nowIso());
  return true;
}

/** The one-payment time that covers `day`, or null. */
export const paidTerm = (db, userId, day = londonDay()) =>
  db.prepare('SELECT * FROM plan_terms WHERE user_id=? AND ends_on IS NOT NULL AND starts_on<=? AND ends_on>? ORDER BY starts_on, id LIMIT 1').get(userId, day, day) ?? null;
/** The last one-payment time that isn't over, running or still to start, or null: `ends_on` is when everything they have paid for is used up. */
export const lastPaidTerm = (db, userId, day = londonDay()) =>
  db.prepare('SELECT * FROM plan_terms WHERE user_id=? AND ends_on>? ORDER BY ends_on DESC, id DESC LIMIT 1').get(userId, day) ?? null;

const liveIn = () => LIVE.map(x => `'${x}'`).join(',');

/**
 * The term in force on a day for the plan a client was on then; null for someone from before there were terms. The live card
 * subscription's own term comes first, then the latest one that covers the day, then (in the minutes before the clock ends a
 * plan) the latest that has started. One cut short before it began covers nothing.
 */
const termOn = (db, userId, plan, day) =>
  db.prepare(`SELECT t.* FROM plan_terms t LEFT JOIN stripe_subscriptions s ON s.id=t.ref AND s.status IN (${liveIn()})
    WHERE t.user_id=?1 AND t.plan=?2 AND t.starts_on<=?3 AND (t.ends_on IS NULL OR t.ends_on>t.starts_on)
    ORDER BY s.id IS NOT NULL DESC, (t.ends_on IS NULL OR t.ends_on>?3) DESC, t.starts_on DESC, t.id DESC LIMIT 1`).get(userId, plan, day) ?? null;

/** Did the coach put them on this plan, rather than a card pay for it? True for someone from before there were terms. */
const byHand = (db, user, plan, day) => !db.prepare(`SELECT 1 FROM stripe_subscriptions WHERE user_id=? AND status IN (${liveIn()})`).get(user.id) && !termOn(db, user.id, plan, day)?.ref;

/** Whatever one-payment time is left ends today: they have moved to something else. Time that had not begun is left with no days at all. */
export const endTerms = (db, userId, day = londonDay()) =>
  db.prepare('UPDATE plan_terms SET starts_on=MIN(starts_on, ?1), ends_on=?1 WHERE user_id=?2 AND ends_on>?1').run(day, userId);

/** The first one-payment time that is still to start, or null. */
export const waitingTerm = (db, userId, day = londonDay()) =>
  db.prepare('SELECT * FROM plan_terms WHERE user_id=? AND starts_on>? AND ends_on>starts_on ORDER BY starts_on, id LIMIT 1').get(userId, day) ?? null;

const shift = (db, t, to) => {
  const lasts = t.lasts ? JSON.parse(t.lasts) : null, end = lasts && endOf(t.starts_on, lasts) === t.ends_on ? endOf(to, lasts) : addDays(to, daysBetween(t.starts_on, t.ends_on));
  db.prepare('UPDATE plan_terms SET starts_on=?, ends_on=? WHERE id=?').run(to, end, t.id);
  return end;
};
/**
 * One-payment time never runs out underneath a card subscription: all of it that is left starts on `from`, the day the time that
 * subscription has paid for ends, one after the other, whichever of the two was paid for first. Returns whether any was put off.
 */
export function waitForSubscription(db, userId, from, today = londonDay()) {
  let to = from, moved = false;
  for (const t of db.prepare('SELECT * FROM plan_terms WHERE user_id=? AND ends_on>? AND ends_on>starts_on ORDER BY starts_on, id').all(userId, today)) {
    if (t.starts_on >= to) { to = t.ends_on; continue; }
    moved = true;
    if (t.starts_on >= today) { to = shift(db, t, to); continue; }
    // Some of it has been used: those days stay where they were, and the rest comes after.
    db.prepare('UPDATE plan_terms SET ends_on=? WHERE id=?').run(today, t.id);
    const rest = addDays(to, daysBetween(today, t.ends_on));
    db.prepare('INSERT INTO plan_terms (user_id, plan, every, pence, starts_on, ends_on, lasts, ref, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(t.user_id, t.plan, t.every, t.pence, to, rest, t.lasts, t.ref, nowIso());
    to = rest;
  }
  return moved;
}

/** The subscription that time was waiting for was ended early (the coach did it at Stripe): it starts today instead. */
export function startWaiting(db, userId, today = londonDay()) {
  if (paidTerm(db, userId, today)) return;
  let to = today;
  for (const t of db.prepare('SELECT * FROM plan_terms WHERE user_id=? AND starts_on>? AND ends_on>starts_on ORDER BY starts_on, id').all(userId, today)) to = shift(db, t, to);
}

/** What a client pays, as a price: what they agreed, else the coach's own price of that kind in `prices`, else the plan's lead price. */
function agreed(term, prices) {
  const own = (term && prices.find(p => p.every === term.every)) ?? leadPrice(prices);
  return !term || term.pence === null ? own : { every: term.every, pence: term.pence, ...(term.lasts ? { lasts: JSON.parse(term.lasts) } : {}) };
}

/** Me's `membership.price` (prices.mjs's shape, and `direct`: they pay the coach, not by card here, so nobody can say it has been paid); null on no plan and on the Per session plan. */
export function clientPrice(db, user, day = londonDay()) {
  const plan = planOf(db, user);
  const p = plan.id === 'none' || plan.pricing === 'perSession' ? null : agreed(termOn(db, user.id, plan.id, day), plan.prices);
  if (!p) return null;
  const out = priceOut(p), direct = byHand(db, user, plan.id, day);
  return { ...out, direct, ...(direct ? { terms: directText(p) } : {}) };
}

/**
 * What clients' plans bring in a month at the end of a London day: `[[userId, plan], …]` → pence. Each at the price they
 * agreed (else the coach's price that day), as money a month; a Per session client at what their days cost that month.
 * One payment, as you go and Free bring in nothing that repeats.
 */
export function recurringOn(db, coachId, day, members) {
  const end = londonToUtc(addDays(day, 1)).toISOString(), prices = pricesAt(db, coachId, end), perSession = sessionPenceAt(db, coachId, end);
  let pence = 0;
  for (const [userId, plan] of members) {
    if (plan === 'session') { pence += sessionMonthPence(db, userId, day, perSession); continue; }
    const p = plan === 'none' ? null : agreed(termOn(db, userId, plan, day), prices.get(plan) ?? []);
    if (p) pence += monthlyOf(p.pence, p.every);
  }
  return pence;
}

/**
 * The days a client's session allowance runs over around `day`: {from, to, over}, `to` being the first day after (null: no end).
 * `over` is a day after a one-payment plan has ended, when there are none left whatever was used.
 */
export function allowancePeriod(db, user, plan, day) {
  const last = lastPaidTerm(db, user.id), over = last?.plan === plan.id && day >= last.ends_on;
  if (plan.creditsPer === 'week') return { from: mondayOf(day), to: addDays(mondayOf(day), 7), over };
  if (plan.creditsPer === 'plan') {
    const t = paidTerm(db, user.id, day);
    return t?.plan === plan.id ? { from: t.starts_on, to: t.ends_on, over } : { from: user.plan_since ? londonDay(new Date(user.plan_since)) : day, to: null, over };
  }
  const { first, next } = monthBounds(day);
  return { from: first, to: next, over };
}

/** When time bought today at `price` starts and ends: it follows on from whatever one-payment time is left. */
export function termDays(db, userId, price, from = londonDay()) {
  const startsOn = lastPaidTerm(db, userId, from)?.ends_on ?? from;
  return { startsOn, endsOn: price.every === 'once' ? endOf(startsOn, price.lasts) : null };
}
