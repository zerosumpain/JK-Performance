import { dayLong, money } from './format';
import type { Membership } from './types';

/**
 * What JK sells, as GET /api/plans and GET /api/packages say it. Every name, price, frequency and word is the server's: nothing here knows
 * what "a month" is. Only the free plan (`none`) and a plan paid by the session (`perSession`) are special.
 */
export const PLANS = '/api/plans?v=2', PACKS = '/api/packages?v=2';

/** `every` only names a price to the server; `per` stands beside a big figure, `text` is the whole price in words, `terms` is said before anyone pays. */
export type Price = {
  every: string; pence: number | null; show?: string | null; label: string; per: string; text: string; terms: string | null; monthlyPence: number;
  saving?: { pence: number; pct: number; text: string } | null; offer?: { name: string; endsOn: string | null; pence: number; text: string } | null;
};
export type Plan = {
  id: string; name: string; detail: string; pitch: string; featured: boolean; listed: boolean; pricing: string; prices: Price[]; priceText: string; terms: string | null;
  features: string[]; lines: string[]; credits: number; creditsPer: string; sessionsText: string; sessionTypes: { id: string; name: string }[] | null;
  plates: number; buyable: boolean; soldOnPhones: boolean; sessionPence: number | null; maxPerWeek: number | null;
};
export type Feature = { id: string; title: string; short?: string; detail?: string };
export type Plans = { plans: Plan[]; features: Feature[] };
export type Pack = { id: string; name: string; description: string; sessions: number; pricePence: number; unitPence: number; validDays: number; countsFor: string; types: { id: string; name: string }[] | null; offer: { name: string; endsOn: string | null; pricePence: number } | null };
export type OwnPack = { id: string; name: string; sessionsLeft: number; sessionsTotal: number; expiresOn: string };
export type Packs = { packages: Pack[]; mine: OwnPack[] };

/** An answer from an older server, or a saved one, has no list of prices: such a plan shows its name and what it holds, and can't be bought until the new answer comes. Use as useLoad's `edit`. */
export function readPlans(x: Partial<Plans> | null): Plans {
  return {
    features: x?.features ?? [],
    plans: (x?.plans ?? []).map(p => ({
      ...p, detail: p.detail ?? '', pitch: p.pitch ?? '', featured: !!p.featured, listed: p.listed !== false, pricing: p.pricing ?? 'monthly', prices: p.prices ?? [], priceText: p.priceText ?? '', terms: p.terms ?? null,
      features: p.features ?? [], lines: p.lines ?? [], credits: p.credits ?? 0, creditsPer: p.creditsPer ?? '', sessionsText: p.sessionsText ?? '', sessionTypes: p.sessionTypes ?? null,
      plates: p.plates ?? 0, buyable: !!p.buyable, soldOnPhones: p.soldOnPhones !== false, sessionPence: p.sessionPence ?? null, maxPerWeek: p.maxPerWeek ?? null,
    })),
  };
}
export const readPacks = (x: Partial<Packs> | null): Packs => ({
  packages: (x?.packages ?? []).map(p => ({ ...p, description: p.description ?? '', countsFor: p.countsFor ?? '', types: p.types ?? null, offer: p.offer ?? null })), mine: x?.mine ?? [],
});

export const perSession = (p: Plan) => p.pricing === 'perSession';
/** The plans to show here. The phone apps may only sell live 1:1 coaching by card (Apple 3.1.3(d) and (e)), and the server marks which those are; the plan someone is on always shows. */
export const onOffer = (plans: Plan[], current: string, phone: boolean) => plans.filter(p => p.id !== 'none' && (p.id === current || (p.listed && (!phone || p.soldOnPhones))));

/** The ways of paying to choose between: only those that change something, so none when every plan has one price. Two one-payment plans of different lengths share a word ("One payment"). */
export function frequencies(plans: Plan[]): { every: string; label: string }[] {
  const out: { every: string; label: string }[] = [];
  for (const { every, label } of plans.filter(x => x.prices.length > 1).flatMap(p => p.prices)) {
    const same = out.find(f => f.every === every);
    if (!same) out.push({ every, label }); else if (same.label !== label) same.label = same.label.split(',')[0];
  }
  // Shortest first, whichever plan they came from; one this app hasn't heard of goes last.
  const at = (f: { every: string }) => (ORDER.indexOf(f.every) + 1 || 99);
  return out.sort((x, y) => at(x) - at(y));
}
const ORDER = ['week', 'twoWeeks', 'fourWeeks', 'month', 'quarter', 'halfYear', 'year', 'once', 'adhoc'];
/** Which of them to show first: how they pay now, monthly, or the first plan's usual price. */
export function firstEvery(plans: Plan[], now?: string | null) {
  const list = frequencies(plans).map(f => f.every), known = plans.map(p => priceAt(p, null)?.every).find(e => e && list.includes(e));
  return [now, 'month', known, list[0]].find(e => e && list.includes(e)) ?? null;
}
/** "save 15%", or "save up to 20%" when not every plan sold that way saves the same. Nothing when nobody saves. */
export function savingWords(plans: Plan[], every: string) {
  const off = plans.filter(p => p.prices.length > 1).flatMap(p => p.prices.filter(x => x.every === every).map(x => x.saving?.pct ?? 0)), best = Math.max(0, ...off);
  return best ? `save ${off.every(x => x === best) ? '' : 'up to '}${best}%` : null;
}
/** What a plan costs when paid as chosen: that price, or the one it is known by when it isn't sold that way. Null for one with no price list (paid by the session, or not known yet). */
export const priceAt = (p: Plan, every: string | null): Price | null => p.prices.find(x => x.every === every) ?? p.prices.find(x => x.text === p.priceText) ?? p.prices[0] ?? null;
/** The big figure and the words beside it. No figure: the words say it all ("Enquire"). */
export function figure(p: Plan, every: string | null): { amount: string | null; words: string } {
  if (perSession(p)) return { amount: p.sessionPence ? money(p.sessionPence) : null, words: 'a session' };
  const x = priceAt(p, every);
  return !x ? { amount: null, words: p.priceText } : !x.pence ? { amount: null, words: x.text } : x.per ? { amount: money(x.pence), words: x.per } : { amount: null, words: x.text };
}
/** What the figure alone doesn't say: that it is one payment, or none is fixed, and the plan's other prices. */
export function besides(p: Plan, x: Price | null) {
  if (perSession(p)) return 'billed monthly';
  const others = p.prices.filter(o => o !== x);
  return [x?.every === 'once' ? 'paid once, then it ends' : x?.every === 'adhoc' ? (x.pence ? 'paid as you go' : 'Each payment is agreed first') : null, others.length > 2 ? `or ${others.length} other ways to pay` : others.map(o => `or ${o.text}`).join(' ') || null].filter(Boolean).join(', ');
}
/** "New year offer: £79 for your first month, then £99 a month", while an offer takes something off. */
export const offerLine = (x: Price | null) => (x?.offer ? `${x.offer.name}: ${x.offer.text}` : null);

/** Whether a plan has all of the one before it and something more, so it can say "Everything in …" and add plates to the same bar. As on the website (site.mjs). */
export function buildsOn(p: Plan, before: Plan | undefined): boolean {
  if (!before || perSession(p) || perSession(before) || before.features.length <= 2) return false;
  const within = (a: string[], b: string[]) => a.every(x => b.includes(x)), kinds = (x: Plan) => (x.sessionTypes ?? []).map(t => t.id).join();
  return (p.credits > before.credits || p.features.length > before.features.length || p.lines.length > before.lines.length) && within(before.features, p.features) && within(before.lines, p.lines)
    && (!before.credits || (p.credits >= before.credits && p.creditsPer === before.creditsPer && kinds(p) === kinds(before)));
}
/** What a plan includes, in few words. */
export function includes(p: Plan, before: Plan | undefined, features: Feature[]) {
  const on = buildsOn(p, before) ? before! : null, title = new Map(features.map(f => [f.id, f.title]));
  const kinds = p.sessionTypes?.length ? `: ${p.sessionTypes.map(t => t.name).join(' or ')}` : '';
  return [on ? `Everything in ${on.name}` : null, p.sessionsText ? p.sessionsText.replace(/^(\d+ sessions?)/, '$1 with JK') + kinds : null,
    ...p.features.filter(f => !(p.credits && f === 'sessions') && !on?.features.includes(f)).map(f => title.get(f)), ...p.lines.filter(t => !on?.lines.includes(t))].filter((t): t is string => !!t);
}
/** The names on a plan's plates, sessions first: what it has that the plan before it hasn't. One of JK's own lines is a plate too, and says so when it is short. */
export function planPlates(p: Plan, before: Plan | undefined, features: Feature[]) {
  const on = buildsOn(p, before) ? before! : null, short = new Map(features.map(f => [f.id, f.short ?? f.title])), more = p.credits - (on?.credits ?? 0);
  const sessions = !p.features.includes('sessions') || (on && !more && on.features.includes('sessions')) ? [] : [on?.credits ? `${more} more ${more === 1 ? 'session' : 'sessions'}` : p.sessionsText || (short.get('sessions') ?? '')];
  return [...sessions, ...p.features.filter(f => f !== 'sessions' && !on?.features.includes(f)).map(f => short.get(f) ?? ''), ...p.lines.filter(t => !on?.lines.includes(t)).map(t => (t.length <= 16 ? t.replace(/[.]$/, '') : ''))];
}

export const packLine = (p: Pack) => `${p.sessions} ${p.sessions === 1 ? 'session' : 'sessions'}${p.countsFor ? ` ${p.countsFor}` : ''}. Use ${p.sessions === 1 ? 'it' : 'them'} within ${p.validDays} days.`;
/** The line under the prices, true of what is on show: plans that renew, ones that end by themselves, or neither (nothing said). */
export function renewalLine(plans: Plan[]) {
  const renews = plans.some(p => perSession(p) || p.prices.some(x => x.monthlyPence > 0)), ends = plans.some(p => p.prices.some(x => x.every === 'once'));
  return renews ? `Memberships renew until you cancel, which you can do here at any time.${ends ? ' A plan with one payment ends by itself.' : ''}` : ends ? 'Nothing renews: a plan with one payment ends by itself.' : null;
}

const on = (day: string) => dayLong(day.length === 10 ? `${day}T12:00:00Z` : day);
const LONG: Record<string, string> = { mon: 'Mondays', tue: 'Tuesdays', wed: 'Wednesdays', thu: 'Thursdays', fri: 'Fridays', sat: 'Saturdays', sun: 'Sundays' };
const days = (list: string[]) => list.map(d => LONG[d]).filter(Boolean).join(', ').replace(/, (?=[^,]*$)/, ' and ');
/** "Friday 1 January" → "1 January": the 1st needs no weekday. */
const first = (day: string) => on(day).replace(/^\S+ /, '');
/** What someone's own membership costs and what happens next, one plain line each. Works on what was saved before the server said any of this. */
export function membershipLines(m: Membership): string[] {
  // Before the server named the price, it gave the 1st of the month as `renewsOn` to people who pay JK directly: nothing renews then.
  const sub = m.subscription, live = !!sub && !['canceled', 'incomplete_expired', 'incomplete'].includes(sub.status), ending = live && sub.cancelAtPeriodEnd;
  const ends = m.endsOn ?? (ending ? sub.currentPeriodEnd : null), renews = ends ? null : (m.price === undefined ? null : m.renewsOn) ?? (live ? sub.currentPeriodEnd : null);
  const p = m.price, per = m.sessionPlan, next = per?.nextMonth, move = per?.pending;
  const pays = ending ? null
    // One payment is behind them, unless JK takes it by hand: then nobody here knows. An offer may have made it less than the price.
    : p?.every === 'once' ? (p.direct === false ? 'Paid once. Nothing else is taken' : `${p.text}${p.direct ? ', paid to JK directly' : ''}`)
    : p?.every === 'adhoc' ? (p.terms ?? p.text).replace(/[.]$/, '')
    : p?.text ? `You pay ${p.text}${p.direct ? ', to JK directly' : ''}`
    : per?.sessionPence ? `${money(per.sessionPence)} a session${per.days?.length ? `, on ${days(per.days)}` : ''}` : null;
  const then = m.switch ? `Changes to ${m.switch.planName} on ${on(m.switch.from)}${m.switch.priceText ? `, ${m.switch.priceText}` : ''}`
    : ends ? (m.paidAhead?.endsOn === ends ? null : ending && ['active', 'trialing'].includes(sub.status) ? `Paid until ${on(ends)}, then it ends` : `Ends ${on(ends)}`)
    // By the session, what is taken on the 1st says more than the day a card period ends.
    : live && next?.pence ? `${money(next.pence)} on ${first(`${next.month}-01`)} for ${next.sessions} ${next.sessions === 1 ? 'session' : 'sessions'}${move?.days.length ? `, when your ${move.days.length === 1 ? 'day changes' : 'days change'} to ${days(move.days)}` : ''}`
    : renews ? `Renews ${on(renews)}` : null;
  return [pays, then, m.paidAhead ? `${m.paidAhead.planName} is paid for. It starts ${on(m.paidAhead.startsOn)} and ends ${on(m.paidAhead.endsOn)}` : null].filter((t): t is string => !!t);
}
/** May this app take money for a plan? On a phone only for one with live sessions (docs/APP-STORE.md), whoever is already on it. */
export const mayBuy = (p: Plan, phone: boolean) => p.buyable && (!phone || p.soldOnPhones);
/** While time paid for in one payment is running or waiting, the server sells nothing but more of the same: from which day, and what has to end first. */
export function notBefore(p: Plan, price: Price | null, m: Membership | null, live: boolean): { from: string; name: string } | null {
  const paid = m?.paidAhead ?? (!live && m?.endsOn ? { plan: m.plan, planName: m.planName, endsOn: m.endsOn } : null);
  return !paid || (price?.every === 'once' && p.id === paid.plan) ? null : { from: on(live ? paid.endsOn : m?.endsOn ?? paid.endsOn), name: paid.planName };
}

/** What someone has left to book, and when there are more. */
export const sessionsLeft = (m: Membership) => (m.creditsTotal ? `${m.creditsLeft} of ${m.creditsTotal} ${m.creditsTotal === 1 ? 'session' : 'sessions'} left${m.creditsResetOn && !m.endsOn ? `, new ones on ${on(m.creditsResetOn)}` : ''}` : null);

export const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']] as const;
