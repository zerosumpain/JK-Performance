import { pence } from './coach';
import { money } from './format';
import type { Feature, Plan, Price } from './plans';

/** The trainer's plans as GET /api/coach/plans gives them, and the form that changes one. Frequencies and their words are the server's. */
export type Lasts = { count: number; unit: 'week' | 'month' };
export type CoachPrice = Price & { lasts?: Lasts | null };
export type CoachPlan = Omit<Plan, 'prices'> & { prices: CoachPrice[]; inUse?: number };
export type Frequency = { id: string; label: string; per: string | null };
export type Selling = { plans: CoachPlan[]; features: Feature[]; frequencies: Frequency[]; limits: { lines: number; line: number }; canAdd: boolean };

export type PriceDraft = { every: string; amount: string; show: string | null; count: string; unit: Lasts['unit'] };
export type PlanDraft = {
  name: string; detail: string; pitch: string; prices: PriceDraft[]; session: string; maxPerWeek: number;
  features: string[]; credits: string; creditsPer: string | null; lines: string; listed: boolean; featured: boolean;
};
export type Kind = 'free' | 'session' | 'plan';
export const kindOf = (p: Pick<Plan, 'id' | 'pricing'> | null): Kind => (p?.id === 'none' ? 'free' : p?.pricing === 'perSession' ? 'session' : 'plan');

/** 5950 → "59.50", for a box to type in. */
export const pounds = (n: number | null | undefined) => (n ? (n % 100 ? (n / 100).toFixed(2) : String(n / 100)) : '');
export const newPrice = (every: string): PriceDraft => ({ every, amount: '', show: null, count: '12', unit: 'week' });
export const linesOf = (typed: string) => typed.split('\n').map(t => t.trim()).filter(Boolean);

/** Null: what a new plan starts as, as in the studio. */
export function draftOf(p: CoachPlan | null): PlanDraft {
  if (!p) return { name: '', detail: '', pitch: '', prices: [newPrice('month')], session: '', maxPerWeek: 3, features: ['programme', 'messaging', 'progress'], credits: '4', creditsPer: 'month', lines: '', listed: true, featured: false };
  return {
    name: p.name, detail: p.detail ?? '', pitch: p.pitch ?? '', session: pounds(p.sessionPence), maxPerWeek: p.maxPerWeek ?? 3,
    prices: (p.prices ?? []).map(x => ({ every: x.every, amount: pounds(x.pence), show: x.show ?? null, count: String(x.lasts?.count ?? 12), unit: x.lasts?.unit ?? 'week' })),
    features: p.features ?? [], credits: String(p.credits || (p.features?.includes('sessions') ? 0 : 4)), creditsPer: p.creditsPer || 'month', lines: (p.lines ?? []).join('\n'), listed: p.listed !== false, featured: !!p.featured,
  };
}
/** One payment and nothing else: only then can sessions be counted for the whole plan. */
export const wholePlan = (d: PlanDraft) => d.prices.length === 1 && d.prices[0].every === 'once';
const asYouGo = (d: PlanDraft) => d.prices[0]?.every === 'adhoc';

/** What the server is sent. As you go with no amount is "Enquire". */
export function bodyOf(d: PlanDraft, kind: Kind) {
  const words = { name: d.name.trim(), detail: d.detail.trim(), pitch: d.pitch.trim(), features: d.features, lines: linesOf(d.lines) };
  if (kind === 'free') return words;
  const sold = { ...words, listed: d.listed, featured: d.featured };
  if (kind === 'session') return { ...sold, sessionPence: pence(d.session), maxPerWeek: d.maxPerWeek };
  return {
    ...sold, credits: d.features.includes('sessions') ? Number(d.credits.trim() || 0) : 0, creditsPer: d.creditsPer ?? 'month',
    prices: d.prices.map(p => {
      const n = pence(p.amount);
      if (p.every === 'adhoc') return n ? { every: p.every, show: p.show === 'session' ? 'session' : 'from', pence: n } : { every: p.every, show: 'ask' };
      return { every: p.every, pence: n, ...(p.every === 'once' ? { lasts: { count: Number(p.count), unit: p.unit } } : {}) };
    }),
  };
}

const between = (n: number, least: number, most: number) => (n < least || n > most ? `A price can be from ${money(least)} to ${money(most)}.` : null);
/** What is not finished yet, in a sentence, or null. The studio asks for the same things. */
export function unfinished(d: PlanDraft, kind: Kind, limits: Selling['limits']): string | null {
  const lines = linesOf(d.lines);
  if (!d.name.trim()) return 'Give the plan a name.';
  if (lines.length > limits.lines) return `Up to ${limits.lines} lines in your own words. There are ${lines.length}.`;
  if (lines.some(t => t.length > limits.line)) return `One of your lines is too long. Each can have ${limits.line} letters.`;
  if (!d.features.length && !lines.length) return 'Say what the plan includes: pick something, or write a line of your own.';
  if (kind === 'free') return null;
  if (kind === 'session') { const n = pence(d.session); return n === null ? 'Put in a price in pounds, like 45 or 45.50.' : between(n, 100, 50_000); }
  for (const p of d.prices) {
    const n = pence(p.amount);
    if (p.every === 'adhoc' && !p.amount.trim()) continue;
    if (n === null) return 'Put in a price in pounds, like 59 or 59.50.';
    const off = between(n, 30, 1_000_000), most = p.unit === 'month' ? 24 : 104, count = Number(p.count);
    if (off) return off;
    if (p.every === 'once' && !(Number.isInteger(count) && count >= 1 && count <= most)) return `Say how long it lasts, from 1 to ${most} ${p.unit}s.`;
  }
  if (!d.features.includes('sessions')) return null;
  const n = Number(d.credits.trim() || 0), most = d.creditsPer === 'plan' ? 200 : 31;
  if (d.creditsPer === 'plan' && !wholePlan(d)) return 'Say how often the sessions come: the plan no longer has just one payment.';
  if (!Number.isInteger(n) || n < 0 || n > most) return `Sessions can be a number up to ${most}.`;
  return n || asYouGo(d) ? null : 'Say how many sessions with you are in it, or take sessions out.';
}

/** How a plan stands with the trainer. */
export const standing = (p: CoachPlan) => (p.id === 'none' ? 'What everyone has before they join' : [
  p.inUse ? `${p.inUse} ${p.inUse === 1 ? 'person' : 'people'} on it` : 'Nobody on it yet',
  !p.listed ? 'Not on sale' : p.soldOnPhones ? 'On your website and in the app' : 'On your website, not in the app',
].join('. '));
