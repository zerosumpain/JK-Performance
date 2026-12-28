import { money } from './format';

/** What GET /api/plans and GET /api/packages say. Prices, wording and what's on sale are all set on the website. */
export type Plan = {
  id: string; name: string; detail?: string; pitch?: string; monthlyPence: number; annualPence: number; credits: number; featured?: boolean; features: string[];
  pricing?: string; sessionPence?: number | null; maxPerWeek?: number | null; listed?: boolean; soldOnPhones?: boolean;
  /** While an offer is on: what the first payment comes down to. */
  offer?: { name: string; endsOn: string | null; monthlyPence: number; annualPence: number } | null;
};
export type Plans = { plans: Plan[]; features: { id: string; title: string; detail?: string }[] };
export type Pack = { id: string; name: string; description?: string; sessions: number; pricePence: number; unitPence: number; validDays: number; bookingKind: string; offer?: { name: string; endsOn: string | null; pricePence: number } | null };
export type OwnPack = { id: string; name: string; sessionsLeft: number; sessionsTotal: number; expiresOn: string };
export type Packs = { packages: Pack[]; mine: OwnPack[] };
export type Interval = 'month' | 'year';

export const perSession = (p: Plan) => p.pricing === 'perSession';
/**
 * The plans to offer here. The phone apps may only sell live 1:1 coaching by card (Apple 3.1.3(d) and (e)), so the server marks which
 * those are; the plan someone is already on always shows.
 */
export const onOffer = (plans: Plan[], current: string, phone: boolean) =>
  plans.filter(p => p.id !== 'none' && (p.id === current || (p.listed !== false && (!phone || p.soldOnPhones !== false))));

export const priceOf = (p: Plan, every: Interval) =>
  perSession(p) ? { amount: money(p.sessionPence ?? 0), per: 'a session' } : every === 'year' ? { amount: money(p.annualPence), per: 'a year' } : { amount: money(p.monthlyPence), per: 'a month' };
/** "First month £79.20, then £99 a month", while an offer takes something off this plan. */
export function offerLine(p: Plan, every: Interval) {
  const now = every === 'year' ? p.offer?.annualPence : p.offer?.monthlyPence, usual = every === 'year' ? p.annualPence : p.monthlyPence;
  return now === undefined || now >= usual ? null : `${p.offer!.name}: ${money(now)} for your first ${every}, then ${money(usual)}.`;
}
/** The most any plan saves by paying yearly, as a whole percentage; 0 when none does. */
export const yearlySaving = (plans: Plan[]) => Math.max(0, ...plans.filter(p => !perSession(p) && p.monthlyPence > 0 && p.annualPence > 0).map(p => Math.round(100 - (100 * p.annualPence) / (12 * p.monthlyPence))));

/** What a plan includes, in few words: a plan that has all of the one before it says so and lists only what's new. */
export function includes(p: Plan, before: Plan | undefined, titles: Map<string, string>) {
  const builds = !!before && !perSession(p) && !perSession(before) && before.features.length > 2 && before.features.every(f => p.features.includes(f));
  const own = p.features.filter(f => !(p.credits && f === 'sessions') && !(builds && before.features.includes(f)));
  return [builds ? `Everything in ${before.name}` : null, p.credits ? `${p.credits} ${p.credits === 1 ? 'session' : 'sessions'} with JK a month` : null, ...own.map(f => titles.get(f))].filter((t): t is string => !!t);
}

const KIND: Record<string, string> = { inperson: 'in person', video: 'by video', group: 'in a group' };
export const packLine = (p: Pack) => `${p.sessions} ${p.sessions === 1 ? 'session' : 'sessions'}${KIND[p.bookingKind] ? ` ${KIND[p.bookingKind]}` : ''}. Use ${p.sessions === 1 ? 'it' : 'them'} within ${p.validDays} days.`;

export const DAYS = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']] as const;
