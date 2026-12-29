import { requireCoach } from './access.mjs';
import { siteCoachId } from './auth.mjs';
import { fail, failWith, num, oneOf, str } from './http.mjs';
import {
  allowanceText, frequenciesOut, frequency, leadPrice, money, monthlyOf, PRICE_IDS, priceOut, priceText, sessionTermsText, termsText,
} from './prices.mjs';
import { hooks } from './registry.mjs';
import { typeIdsFrom, typeRefs } from './sessiontypes.mjs';
import { newId, nowIso, tx } from './store.mjs';

/**
 * Membership plans and what each one includes. A coach has their own list for
 * their own clients: they name, price, order, hide, add and delete plans.
 * A coach who has changed nothing gets DEFAULT_PLANS.
 *
 * - An id means nothing but "this plan": never derive a name, an order or a
 *   level from it (planName() and the plan's place in the list say those).
 *   The five first ids stay valid for old clients, prices and app builds;
 *   new ids are made here and never used again, so a deleted plan's row stays
 *   (deleted_at) to give its name to history.
 * - Two ids are special: `none` is having no plan (it can be hidden, not
 *   deleted) and `session` is the one plan priced per session (sessionplan.mjs).
 * - Prices are a list, `prices.mjs` has the shape and the words. Every price
 *   change is kept in plan_price_events, so the business numbers for a past
 *   day use the price that applied that day.
 *
 * The features are a fixed catalogue, because each one unlocks something: the
 * apps draw each with its own icon and preview (`short` is its name on a plate). A plan's own `lines` are the
 * coach's words beside them and unlock nothing.
 */
export const FEATURES = [
  { id: 'programme', title: 'Your programme', short: 'Your programme', detail: 'Workouts written for you every week, with each exercise, set, rep and load to hit.',
    points: ['Planned around your goal and the days you can train', 'Log every set as you go, even offline', 'Your coach adjusts it from how the week went'] },
  { id: 'messaging', title: 'Message your coach', short: 'Messages', detail: 'Ask anything, any day, and send a set or a workout to talk it through.',
    points: ['One thread with your coach', 'Share a workout straight into the chat', 'Notifications when they reply'] },
  { id: 'habits', title: 'Daily habits', short: 'Daily habits', detail: 'Steps, water, sleep and protein: the small things, ticked off every day.',
    points: ['Targets set with your coach', 'Steps and sleep fill in from your phone', 'Streaks that keep you honest'] },
  { id: 'progress', title: 'Progress and records', short: 'Progress', detail: 'Body weight, measurements, photos and personal bests, all in one place.',
    points: ['Charts for weight and measurements', 'Private progress photos', 'Personal records spotted for you'] },
  { id: 'checkin', title: 'Weekly check-in and feedback', short: 'Weekly check-in', detail: 'Tell your coach how the week went; get a written report and next week’s plan back.',
    points: ['Energy, sleep and any pain or injury', 'A written report every week', 'Wins and one clear focus for the week ahead'] },
  { id: 'sessions', title: '1:1 sessions', short: '1:1 sessions', detail: 'Book sessions with your coach, in person or on video, from their live calendar.',
    points: ['Sessions included in your plan', 'Book, move or cancel in the app', 'Reminders and calendar sync'] },
  { id: 'nutrition', title: 'Nutrition coaching', short: 'Nutrition', detail: 'Calorie and macro targets set for you, and a food log your coach reviews.',
    points: ['Targets for calories, protein, carbs and fat', 'Quick food logging', 'Feedback on what you actually ate'] },
  { id: 'priority', title: 'Priority support', short: 'Priority', detail: 'Your messages go to the top of your coach’s list, with same-day replies.',
    points: ['Same-day replies', 'First in the queue', 'Plan changes turned round fast'] },
  { id: 'guides', title: 'Coaching guides', short: 'Guides', detail: 'Short reads on training, food, sleep and recovery from your coach.',
    points: ['Two-minute reads', 'Training, nutrition and recovery', 'New guides added over time'] },
];
const FEATURE_IDS = FEATURES.map(f => f.id);

const flat = (month, year) => [{ every: 'month', pence: month }, { every: 'year', pence: year }];
/** The first list, until the coach changes it. Its words name no other plan and no number, so none of them goes stale when one is changed. */
export const DEFAULT_PLANS = [
  { id: 'none', name: 'Free', detail: 'News, free events, offers and guides', pitch: 'Hear about free events and offers first, and read the guides. No card needed, for as long as you like.',
    prices: [], credits: 0, featured: false, pricing: 'monthly', features: ['guides'] },
  { id: 'foundation', name: 'Foundation', detail: 'Programme + app messaging',
    pitch: 'For people who train on their own and want a plan that is written for them, with a coach a message away.',
    prices: flat(5900, 60200), credits: 0, featured: false, pricing: 'monthly', features: ['programme', 'messaging', 'habits', 'progress', 'guides'] },
  { id: 'performance', name: 'Performance', detail: 'Programme, sessions, weekly check-in',
    pitch: 'A plan that is written for you, sessions with your coach every month, and a weekly check-in that shapes the next week.',
    prices: flat(9900, 101000), credits: 2, featured: true, pricing: 'monthly', features: ['programme', 'messaging', 'habits', 'progress', 'checkin', 'sessions', 'guides'] },
  { id: 'elite', name: 'Elite', detail: 'Regular sessions, nutrition, priority messaging',
    pitch: 'The full service: regular sessions, your nutrition coached alongside your training, and your messages answered first.',
    prices: flat(14900, 152000), credits: 4, featured: false, pricing: 'monthly', features: ['programme', 'messaging', 'habits', 'progress', 'checkin', 'sessions', 'nutrition', 'priority', 'guides'] },
  // Priced per session and billed monthly by the client's weekdays (docs/design/stripe.md, "Per-session plan"); credits come from
  // the client's schedule, so the plan's own are 0.
  { id: 'session', name: 'Per session', detail: 'Pay for the sessions you book each month',
    pitch: 'Pick the days you train with your coach. Each month you pay for the sessions those days give you, and nothing else.',
    prices: [], credits: 0, featured: false, pricing: 'perSession', sessionPence: 4500, maxPerWeek: 3,
    features: ['sessions', 'messaging', 'guides'] },
];
/** Standard wording from before, saved with a plan whose price was changed: it named another plan or a number, so it reads as today's instead. */
const OLD_WORDS = new Map([
  ['Programme, 2 sessions / month, weekly check-in', 'performance'],
  ['Everything in Foundation, plus sessions with your coach every month and a weekly check-in that shapes the next week.', 'performance'],
  ['Weekly 1:1 sessions, nutrition, priority messaging', 'elite'],
  ['The full service: a session every week, your nutrition coached alongside your training, and your messages answered first.', 'elite'],
]);
const words = (text, key) => (OLD_WORDS.has(text) ? DEFAULT_PLANS.find(p => p.id === OLD_WORDS.get(text))[key] : text);

export const LIMITS = { plans: 12, lines: 8, line: 90, prices: PRICE_IDS.length };
const MAX_PENCE = 1_000_000; // £10,000
const MIN_PENCE = 30; // Stripe's least for a card payment
export const PER = ['week', 'month', 'plan'];
export const SESSION_PENCE = { min: 100, max: 50_000 };
export const isPerSession = plan => plan?.pricing === 'perSession';
/** What a one-off pack costs today: its offer while there is one, else its usual price. */
export const nowPence = pack => Math.min(pack.pricePence, pack.offer?.pricePence ?? Infinity);
/**
 * May a phone app sell this plan by card? Apple (3.1.3(d) and (e)) and Google let us only for live 1:1 coaching; a plan that is
 * all in the app (a programme, messaging) would need their own in-app purchase. So those plans are for the web and invoices.
 * One paid for as you go is never paid by card here, so it shows on phones when it is live coaching, or unlocks nothing in the
 * app (a class): only its words and "ask JK".
 */
export const soldOnPhones = plan => (buyable(plan) ? plan.features.includes('sessions') : isAdhoc(plan) && (plan.features.includes('sessions') || !plan.features.length));
/** No set charge: the coach takes payment or invoices as they go. Such a plan has that one price and nothing else. */
export const isAdhoc = plan => plan?.prices?.[0]?.every === 'adhoc';
/** Can it be paid for by card here? Not the free one, and not one the coach settles as they go. */
export const buyable = plan => plan.id !== 'none' && (isPerSession(plan) || plan.prices.some(p => p.every !== 'adhoc'));

const parsed = (text, fallback) => { try { return JSON.parse(text) ?? fallback; } catch { return fallback; } };
const priceOf = (prices, every) => prices.find(p => p.every === every)?.pence ?? 0;
/** A row from before plans had a list of prices: monthly and yearly, and one with neither has no set charge. */
const pricesOfRow = (r, plan = r.plan) => parsed(r.prices, null) ?? (plan === 'none' || plan === 'session' ? []
  : r.monthly_pence || r.annual_pence ? [r.monthly_pence && { every: 'month', pence: r.monthly_pence }, r.annual_pence && { every: 'year', pence: r.annual_pence }].filter(Boolean)
    : [{ every: 'adhoc', show: 'ask' }]);

const withPrices = p => ({ ...p, monthlyPence: priceOf(p.prices, 'month'), annualPence: priceOf(p.prices, 'year') });
const fromRow = (base, row) => withPrices(!row ? { ...base, listed: true, features: [...base.features], lines: [], creditsPer: 'month', creditTypes: null } : {
  id: row.plan, listed: row.listed !== 0, name: row.name, detail: words(row.detail, 'detail'), pitch: words(row.pitch, 'pitch'),
  prices: pricesOfRow(row), credits: row.credits, creditsPer: row.credits_per ?? 'month', creditTypes: parsed(row.credit_types, null),
  featured: !!row.featured, pricing: base?.pricing ?? 'monthly', features: JSON.parse(row.features).filter(f => FEATURE_IDS.includes(f)), lines: parsed(row.lines, []),
  ...(isPerSession(base) ? { sessionPence: row.session_pence ?? base.sessionPence, maxPerWeek: row.max_per_week ?? base.maxPerWeek } : {}),
  updatedAt: row.updated_at,
});

/** Every plan a coach has or had, in their order; a deleted one has `deleted: true`. */
export function allPlansFor(db, coachId) {
  const rows = coachId ? new Map(db.prepare('SELECT * FROM plan_settings WHERE coach_id=?').all(coachId).map(r => [r.plan, r])) : new Map();
  const list = DEFAULT_PLANS.map((p, i) => ({ plan: fromRow(p, rows.get(p.id)), at: rows.get(p.id)?.position ?? i, gone: rows.get(p.id)?.deleted_at }));
  for (const [id, r] of rows) if (!DEFAULT_PLANS.some(p => p.id === id)) list.push({ plan: fromRow(null, r), at: r.position ?? 100, gone: r.deleted_at });
  return list.sort((a, b) => a.at - b.at).map(({ plan, gone }) => (gone ? { ...plan, listed: false, deleted: true } : plan));
}

/** A coach's plans, in order. `coachId` null → the defaults. */
export const plansFor = (db, coachId) => allPlansFor(db, coachId).filter(p => !p.deleted);

export const coachOf = user => (user?.role === 'coach' ? user.id : user?.coach_id ?? null);

/** The plan a client is on, as their coach prices it. A plan deleted under them still counts: nobody loses what they had. */
export function planOf(db, user) {
  const all = allPlansFor(db, coachOf(user));
  return all.find(p => p.id === user.plan) ?? all.find(p => p.id === 'none');
}

/** What the coach calls a plan, deleted ones included. The one way from an id to a label; an id nobody knows is "a past plan". */
export const planName = (db, coachId, id) => allPlansFor(db, coachId).find(p => p.id === (id || 'none'))?.name ?? 'A past plan';

/** Every plan as a choice ("plan is …" in a rule): the coach's own order, deleted ones last, marked `gone` and offered only where already chosen. */
export const planOptions = (db, coachId) => allPlansFor(db, coachId).sort((a, b) => !!a.deleted - !!b.deleted)
  .map(p => (p.deleted ? { value: p.id, label: `${p.name} (deleted)`, gone: true } : { value: p.id, label: p.name }));

/** The next plan up from one that repeats: on sale, and the nearest that costs more a month; null for anyone else. */
export function nextPlanUp(db, coachId, id) {
  const aMonth = p => { const lead = leadPrice(p.prices); return lead ? monthlyOf(lead.pence, lead.every) : 0; };
  const plans = allPlansFor(db, coachId), now = aMonth(plans.find(p => p.id === id) ?? { prices: [] });
  return now ? plans.filter(p => p.listed && aMonth(p) > now).sort((a, b) => aMonth(a) - aMonth(b))[0] ?? null : null;
}

/** The plan a request names, on sale or not, and not one that was deleted. */
export function wantedPlan(db, coachId, id, name = 'plan') {
  if (typeof id !== 'string') fail(400, `${name} is required`);
  return plansFor(db, coachId).find(p => p.id === id) ?? fail(400, 'That plan isn\'t there any more. See Plans and prices for what is on sale now');
}

/** Each plan's prices on a day (an ISO instant: prices set before it count), from the coach's price history. */
export function pricesAt(db, coachId, beforeIso) {
  const out = new Map(DEFAULT_PLANS.map(p => [p.id, p.prices]));
  for (const r of db.prepare('SELECT plan, monthly_pence, annual_pence, prices FROM plan_price_events WHERE coach_id=? AND at < ? ORDER BY at, id').all(coachId, beforeIso)) out.set(r.plan, pricesOfRow(r));
  return out;
}

/** The Per session plan's price per session on a day (an ISO instant), from the coach's price history. */
export function sessionPenceAt(db, coachId, beforeIso) {
  const r = db.prepare("SELECT session_pence FROM plan_price_events WHERE coach_id=? AND plan='session' AND session_pence IS NOT NULL AND at < ? ORDER BY at DESC, id DESC LIMIT 1").get(coachId, beforeIso);
  return r?.session_pence ?? DEFAULT_PLANS.find(isPerSession).sessionPence;
}

// MARK: - Plans as the screens get them

/** The best offer announced in the app on a first payment of this much (billing's `inAppOffer`), or null. */
export const planOffer = (db, user, pence) => (pence > 0 ? hooks('inAppOffer').map(([, fn]) => fn(db, user, 'plan', pence)).find(Boolean) ?? null : null);

/** A plan's price in words: its lead price ("£59 a month"), "£45 a session, billed monthly", or "Free". */
export const planPriceText = p => (p.id === 'none' ? 'Free' : isPerSession(p) ? `${money(p.sessionPence)} a session, billed monthly` : priceText(leadPrice(p.prices)));

/** How many plates a plan has on its bar, 0 to 5, by how much it holds (features and own lines): the free one none, up to five things one, then one more for every two. */
const platesOf = p => (p.id === 'none' ? 0 : Math.min(5, Math.max(1, Math.ceil((p.features.length + p.lines.length - 3) / 2))));

/** One price with today's offer on the first payment, when there is one. */
function priceNow(db, user, price, prices) {
  const out = priceOut(price, prices), offer = price.every === 'adhoc' ? null : planOffer(db, user, price.pence);
  if (!offer) return { ...out, offer: null };
  const pence = price.pence - offer.cutPence;
  return { ...out, terms: termsText(price, pence), offer: { name: offer.name, endsOn: offer.endsOn, pence,
    text: price.every === 'once' ? `${money(pence)} instead of ${money(price.pence)}` : `${money(pence)} for your ${frequency(price.every).first}, then ${out.text}` } };
}

/** A coach's plans as `user` sees them, offers included: the app's Plans and prices, and the public page (site.mjs). */
export function planList(db, coachId, user) {
  const plans = plansFor(db, coachId);
  return { features: FEATURES, plans: plans.map(p => {
    const prices = p.prices.map(x => priceNow(db, user, x, p.prices)), at = e => prices.find(x => x.every === e), one = at('month')?.offer ?? at('year')?.offer;
    return { ...p, prices, priceText: planPriceText(p), terms: isPerSession(p) ? sessionTermsText(p.sessionPence) : null, sessionsText: allowanceText(p.credits, p.creditsPer), sessionTypes: typeRefs(db, coachId, p.creditTypes), plates: platesOf(p), buyable: buyable(p), soldOnPhones: soldOnPhones(p),
      offer: one ? { name: one.name, endsOn: one.endsOn, monthlyPence: at('month')?.offer?.pence ?? p.monthlyPence, annualPence: at('year')?.offer?.pence ?? p.annualPence } : null };
  }) };
}

/**
 * The same for an app build that knows only "a month" and "a year" (build 3000 and before): a plan it would show at £0
 * or at a wrong price is left out, sessions counted any other way than monthly and the coach's own lines go in as
 * lines of text, and nothing it does not know is sent.
 */
function forOldApps({ plans, features }) {
  const lines = [], line = (p, i, title) => { const id = `line-${p.id}-${i}`; lines.push({ id, title, detail: '', points: [] }); return id; };
  return {
    plans: plans.filter(p => p.id === 'none' || isPerSession(p) || (p.monthlyPence > 0 && p.annualPence > 0)).map(p => {
      const monthly = p.creditsPer === 'month', own = [...(monthly || !p.credits ? [] : [p.sessionsText]), ...p.lines].map((t, i) => line(p, i, t));
      return { id: p.id, name: p.name, detail: p.detail, pitch: p.pitch, monthlyPence: p.monthlyPence, annualPence: p.annualPence, credits: monthly ? p.credits : 0, featured: p.featured,
        pricing: p.pricing, ...(isPerSession(p) ? { sessionPence: p.sessionPence, maxPerWeek: p.maxPerWeek } : {}), features: [...p.features, ...own], listed: p.listed, soldOnPhones: p.soldOnPhones, offer: p.offer,
        ...(p.updatedAt ? { updatedAt: p.updatedAt } : {}) };
    }),
    features: [...features, ...lines],
  };
}

// MARK: - Who is on a plan

/** Everyone a plan still matters to: clients on it, a card subscription for it, a change to it on the way, or time already paid for. */
export function planUse(db, coachId, id) {
  const today = nowIso().slice(0, 10);
  return db.prepare(`SELECT u.id, u.name FROM users u WHERE u.coach_id=?1 AND u.role='client' AND (u.plan=?2
      OR EXISTS (SELECT 1 FROM stripe_subscriptions s WHERE s.user_id=u.id AND s.plan=?2 AND s.status NOT IN ('canceled','incomplete_expired'))
      OR EXISTS (SELECT 1 FROM plan_switches w WHERE w.user_id=u.id AND w.to_plan=?2)
      OR EXISTS (SELECT 1 FROM plan_terms t WHERE t.user_id=u.id AND t.plan=?2 AND t.ends_on>?3)) ORDER BY u.name`).all(coachId, id, today);
}

// MARK: - Routes

/**
 * Public: the plans and the feature catalogue. Signed in, a client sees their
 * coach's prices and a coach their own; signed out, the main coach's. `?v=2`
 * says the caller understands the list of prices; without it the answer is
 * the one app build 3000 draws.
 */
function getPlans(_req, ctx) {
  const list = planList(ctx.db, coachOf(ctx.user) ?? siteCoachId(ctx.db, ctx.config), ctx.user);
  return ctx.query.v === '2' ? list : forOldApps(list);
}

/** Room for another? The free one, which everybody has and nobody can delete, isn't counted. */
const room = plans => plans.filter(p => p.id !== 'none').length < LIMITS.plans;

/** What the studio's Plans and prices edits: the plans, who is on each, and the choices there are. */
function coachList(ctx) {
  const { db, user } = ctx, list = planList(db, user.id, user);
  return {
    plans: list.plans.map(p => { const on = p.id === 'none' ? [] : planUse(db, user.id, p.id); return { ...p, inUse: on.length, canDelete: p.id !== 'none' && !on.length }; }),
    features: list.features, frequencies: frequenciesOut(), limits: LIMITS,
    canAdd: room(list.plans), canAddPerSession: room(list.plans) && !list.plans.some(isPerSession),
  };
}
function getCoachPlans(_req, ctx) { requireCoach(ctx); return coachList(ctx); }

/** Prices from a request: one of each frequency, in the catalogue's order; as you go stands alone. */
function pricesFrom(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.prices) fail(400, 'prices must be a list');
  const out = raw.map((p, i) => {
    const every = oneOf(p?.every, `prices[${i}].every`, PRICE_IDS), pence = () => num(p.pence, `prices[${i}].pence`, { min: MIN_PENCE, max: MAX_PENCE, int: true });
    if (every === 'adhoc') { const show = oneOf(p.show ?? 'ask', `prices[${i}].show`, ['from', 'session', 'ask']); return { every, show, ...(show === 'ask' ? {} : { pence: pence() }) }; }
    if (every !== 'once') return { every, pence: pence() };
    const unit = oneOf(p.lasts?.unit, `prices[${i}].lasts.unit`, ['week', 'month']);
    return { every, pence: pence(), lasts: { count: num(p.lasts.count, `prices[${i}].lasts.count`, { min: 1, max: unit === 'week' ? 104 : 24, int: true }), unit } };
  });
  if (new Set(out.map(p => p.every)).size !== out.length) fail(400, 'A plan can have one price of each kind');
  if (out.length > 1 && out.some(p => p.every === 'adhoc')) fail(400, 'A plan you charge for as you go has no other price');
  return out.sort((a, b) => PRICE_IDS.indexOf(a.every) - PRICE_IDS.indexOf(b.every));
}

/** The plan `b` makes of `current`: what it leaves out stays. */
function fieldsFrom(ctx, current, b) {
  const free = current.id === 'none', perSession = isPerSession(current);
  const next = {
    ...current,
    name: str(b.name ?? current.name, 'name', { max: 30 }),
    detail: str(b.detail ?? current.detail, 'detail', { max: 90, min: 0 }),
    pitch: str(b.pitch ?? current.pitch, 'pitch', { max: 400, min: 0 }),
    featured: free ? false : (b.featured === undefined ? current.featured : !!b.featured),
    listed: b.listed === undefined ? current.listed : !!b.listed,
  };
  if (free) {
    if ((b.monthlyPence ?? 0) !== 0 || (b.annualPence ?? 0) !== 0 || (b.credits ?? 0) !== 0 || b.prices?.length) fail(400, 'The free plan has no price or session credits');
    next.listed = true;
  } else if (perSession) {
    next.sessionPence = num(b.sessionPence ?? current.sessionPence, 'sessionPence', { ...SESSION_PENCE, int: true });
    next.maxPerWeek = num(b.maxPerWeek ?? current.maxPerWeek, 'maxPerWeek', { min: 1, max: 5, int: true });
  } else {
    if (b.prices !== undefined) next.prices = pricesFrom(b.prices);
    else if (b.monthlyPence !== undefined || b.annualPence !== undefined) {
      // The two prices older callers know; 0 takes that one away.
      const set = (list, every, pence) => [...list.filter(p => p.every !== every && p.every !== 'adhoc'), ...(pence ? [{ every, pence }] : [])];
      next.prices = pricesFrom(set(set(current.prices, 'month', num(b.monthlyPence ?? current.monthlyPence, 'monthlyPence', { min: 0, max: MAX_PENCE, int: true })),
        'year', num(b.annualPence ?? current.annualPence, 'annualPence', { min: 0, max: MAX_PENCE, int: true })));
    }
    if (!next.prices.length) fail(400, 'Give the plan a price, or say you charge as you go');
    next.credits = num(b.credits ?? current.credits, 'credits', { min: 0, max: 200, int: true });
    next.creditsPer = oneOf(b.creditsPer ?? current.creditsPer, 'creditsPer', PER);
    if (next.credits && next.creditsPer === 'plan' && next.prices.some(p => p.every !== 'once')) fail(400, 'Sessions for the whole plan need a plan that ends: give it one payment and no other price');
    if (next.creditsPer !== 'plan' && next.credits > 31) fail(400, 'credits must be a number from 0 to 31');
    if (b.creditTypes !== undefined) next.creditTypes = typeIdsFrom(ctx.db, ctx.user.id, b.creditTypes, 'creditTypes');
  }
  if (b.features !== undefined) {
    if (!Array.isArray(b.features) || b.features.some(f => !FEATURE_IDS.includes(f))) fail(400, `features must be a list from ${FEATURE_IDS.join(', ')}`);
    next.features = FEATURE_IDS.filter(f => b.features.includes(f)); // catalogue order, no repeats
  }
  if (b.lines !== undefined) {
    if (!Array.isArray(b.lines) || b.lines.length > LIMITS.lines) fail(400, `lines must be a list of up to ${LIMITS.lines}`);
    next.lines = b.lines.map((t, i) => str(t, `lines ${i + 1}`, { max: LIMITS.line }));
  }
  if (!next.features.length && !next.lines.length) fail(400, 'Say what the plan includes: tick something or write a line of your own');
  if (perSession && !next.features.includes('sessions')) fail(400, `${next.name} is paid for by the session, so it must include 1:1 sessions`);
  if (next.features.includes('sessions') && next.credits === 0 && !free && !perSession && !isAdhoc(next)) fail(400, 'Give the plan session credits, or take 1:1 sessions off it');
  if (plansFor(ctx.db, ctx.user.id).some(p => p.id !== current.id && p.name.toLowerCase() === next.name.toLowerCase())) fail(409, `You already have a plan called ${next.name}`);
  return withPrices(next);
}

const priceKey = p => JSON.stringify([p.prices, p.sessionPence ?? null]);
const logPrice = (db, coachId, p, at) => db.prepare('INSERT INTO plan_price_events (coach_id, plan, monthly_pence, annual_pence, session_pence, prices, at) VALUES (?,?,?,?,?,?,?)')
  .run(coachId, p.id, p.monthlyPence, p.annualPence, p.sessionPence ?? null, JSON.stringify(p.prices), at);

/** Save a plan and its price history. In a transaction of its own. */
function store(db, coachId, next, current) {
  const at = nowIso();
  tx(db, () => {
    // One plan at a time is marked "most popular"; the one that had it (stored or default) loses it.
    if (next.featured) for (const p of plansFor(db, coachId)) if (p.id !== next.id && p.featured) save(db, coachId, { ...p, featured: false }, at);
    save(db, coachId, next, at);
    if (!current || priceKey(next) !== priceKey(current)) logPrice(db, coachId, next, at);
  });
}

const ownPlan = ctx => plansFor(ctx.db, ctx.user.id).find(p => p.id === ctx.params.id) ?? fail(404, 'Not found');

function putPlan(_req, ctx) {
  requireCoach(ctx);
  const current = ownPlan(ctx);
  store(ctx.db, ctx.user.id, fieldsFrom(ctx, current, ctx.body), current);
  return coachList(ctx);
}

/** POST /api/coach/plans: a new plan at the end of the list. `pricing: 'perSession'` brings back the per-session one. */
function addPlan(_req, ctx) {
  requireCoach(ctx);
  const { db, user, body: b } = ctx, plans = plansFor(db, user.id);
  if (!room(plans)) fail(409, `You can have up to ${LIMITS.plans} plans, and the free one. Delete one you don't use first`);
  const perSession = b.pricing === 'perSession';
  if (perSession && plans.some(isPerSession)) fail(409, 'You already have a plan paid for by the session');
  const base = perSession ? withPrices({ ...DEFAULT_PLANS.find(isPerSession), listed: true, lines: [], creditsPer: 'month', creditTypes: null })
    : { id: newId('plan'), name: undefined, detail: '', pitch: '', prices: [], monthlyPence: 0, annualPence: 0, credits: 0, creditsPer: 'month', creditTypes: null, featured: false, pricing: 'monthly', features: [], lines: [], listed: true };
  const next = fieldsFrom(ctx, base, b);
  const last = Math.max(DEFAULT_PLANS.length, ...db.prepare('SELECT position FROM plan_settings WHERE coach_id=? AND position IS NOT NULL').all(user.id).map(r => r.position + 1));
  store(db, user.id, next, null);
  db.prepare('UPDATE plan_settings SET position=?, deleted_at=NULL WHERE coach_id=? AND plan=?').run(last, user.id, next.id);
  return { ...coachList(ctx), added: next.id };
}

/** PUT /api/coach/plans/order {ids}: every plan's id, in the order they should be read. */
function orderPlans(_req, ctx) {
  requireCoach(ctx);
  const { db, user } = ctx, plans = plansFor(db, user.id), ids = ctx.body.ids;
  if (!Array.isArray(ids) || ids.length !== plans.length || new Set(ids).size !== ids.length || plans.some(p => !ids.includes(p.id))) fail(409, 'Your plans have changed since. Open the page again');
  const at = nowIso();
  tx(db, () => ids.forEach((id, i) => {
    if (!db.prepare('SELECT 1 FROM plan_settings WHERE coach_id=? AND plan=?').get(user.id, id)) save(db, user.id, plans.find(p => p.id === id), at);
    db.prepare('UPDATE plan_settings SET position=? WHERE coach_id=? AND plan=?').run(i, user.id, id);
  }));
  return coachList(ctx);
}

const bury = (db, coachId, plan, at) => { save(db, coachId, { ...plan, featured: false, listed: false }, at); db.prepare('UPDATE plan_settings SET deleted_at=? WHERE coach_id=? AND plan=?').run(at, coachId, plan.id); };

/** DELETE /api/coach/plans/:id: only a plan nobody is on; otherwise a 409 that says who, and hiding it is the way to stop selling it. */
function deletePlan(_req, ctx) {
  requireCoach(ctx);
  const plan = ownPlan(ctx);
  if (plan.id === 'none') fail(409, 'This is what someone has before they join, so it stays');
  const on = planUse(ctx.db, ctx.user.id, plan.id);
  if (on.length) {
    const names = on.slice(0, 3).map(c => c.name).join(', ');
    failWith(409, `${names}${on.length > 3 ? ` and ${on.length - 3} more` : ''} ${on.length === 1 ? 'is' : 'are'} on ${plan.name}. Stop selling it instead: they keep it, and nobody new can join.`, { clients: on });
  }
  tx(ctx.db, () => bury(ctx.db, ctx.user.id, plan, nowIso()));
  return coachList(ctx);
}

function save(db, coachId, p, at) {
  db.prepare(`INSERT INTO plan_settings (coach_id, plan, name, detail, pitch, monthly_pence, annual_pence, prices, credits, credits_per, credit_types, featured, features, lines, session_pence, max_per_week, listed, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (coach_id, plan) DO UPDATE SET name=excluded.name, detail=excluded.detail, pitch=excluded.pitch,
      monthly_pence=excluded.monthly_pence, annual_pence=excluded.annual_pence, prices=excluded.prices, credits=excluded.credits, credits_per=excluded.credits_per, credit_types=excluded.credit_types,
      featured=excluded.featured, features=excluded.features, lines=excluded.lines, session_pence=excluded.session_pence, max_per_week=excluded.max_per_week, listed=excluded.listed, updated_at=excluded.updated_at`)
    .run(coachId, p.id, p.name, p.detail, p.pitch, p.monthlyPence, p.annualPence, JSON.stringify(p.prices), p.credits, p.creditsPer, p.creditTypes ? JSON.stringify(p.creditTypes) : null,
      p.featured ? 1 : 0, JSON.stringify(p.features), JSON.stringify(p.lines), p.sessionPence ?? null, p.maxPerWeek ?? null, p.listed === false ? 0 : 1, at);
}

/**
 * Back to the first list (prices are recorded, so history stays right). A plan the coach added goes when nobody is on it;
 * one that somebody is on stays as it is for them, and is no longer sold.
 */
function resetPlans(_req, ctx) {
  requireCoach(ctx);
  const { db, user } = ctx, before = allPlansFor(db, user.id), at = nowIso();
  tx(db, () => {
    for (const p of before) {
      const d = DEFAULT_PLANS.find(x => x.id === p.id);
      if (d) {
        db.prepare('DELETE FROM plan_settings WHERE coach_id=? AND plan=?').run(user.id, p.id);
        if (priceKey(p) !== priceKey(d)) logPrice(db, user.id, withPrices(d), at);
      } else if (!p.deleted && planUse(db, user.id, p.id).length) save(db, user.id, { ...p, featured: false, listed: false }, at);
      else if (!p.deleted) bury(db, user.id, p, at);
    }
    // The ones that stay read after the first list.
    let i = DEFAULT_PLANS.length;
    for (const p of plansFor(db, user.id)) if (!DEFAULT_PLANS.some(d => d.id === p.id)) db.prepare('UPDATE plan_settings SET position=? WHERE coach_id=? AND plan=?').run(i++, user.id, p.id);
  });
  return coachList(ctx);
}

export function planRoutes(r) {
  r.add('GET', '/api/plans', getPlans, { public: true });
  r.add('GET', '/api/coach/plans', getCoachPlans);
  r.add('POST', '/api/coach/plans', addPlan);
  r.add('POST', '/api/coach/plans/reset', resetPlans);
  r.add('PUT', '/api/coach/plans/order', orderPlans);
  r.add('PUT', '/api/coach/plans/:id', putPlan);
  r.add('DELETE', '/api/coach/plans/:id', deletePlan);
}
