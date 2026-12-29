import { addDays } from './time.mjs';

/**
 * How often money is taken, and the one place that turns a price into words.
 *
 * A price is `{every, pence}`, and:
 * - `once`: `{every:'once', pence, lasts:{count, unit:'week'|'month'}}`, one payment for a plan that ends by itself;
 * - `adhoc`: `{every:'adhoc', show:'from'|'session'|'ask', pence}`, no set charge (pence null when `show` is 'ask').
 *
 * Plans, repeat invoices, Stripe, the public page, the studio and the apps all read this list, so a frequency is
 * added or reworded here and nowhere else.
 */
export const FREQUENCIES = [
  { id: 'week', label: 'Weekly', per: 'a week', each: 'every week', first: 'first week', perYear: 52, days: 7, stripe: ['week', 1] },
  { id: 'twoWeeks', label: 'Every 2 weeks', per: 'every 2 weeks', each: 'every 2 weeks', first: 'first 2 weeks', perYear: 26, days: 14, stripe: ['week', 2] },
  { id: 'fourWeeks', label: 'Every 4 weeks', per: 'every 4 weeks', each: 'every 4 weeks', first: 'first 4 weeks', perYear: 13, days: 28, stripe: ['week', 4] },
  { id: 'month', label: 'Monthly', per: 'a month', each: 'every month', first: 'first month', perYear: 12, months: 1, stripe: ['month', 1] },
  { id: 'quarter', label: 'Every 3 months', per: 'every 3 months', each: 'every 3 months', first: 'first 3 months', perYear: 4, months: 3, stripe: ['month', 3] },
  { id: 'halfYear', label: 'Every 6 months', per: 'every 6 months', each: 'every 6 months', first: 'first 6 months', perYear: 2, months: 6, stripe: ['month', 6] },
  { id: 'year', label: 'Yearly', per: 'a year', each: 'every year', first: 'first year', perYear: 1, months: 12, stripe: ['year', 1] },
  { id: 'once', label: 'One payment', perYear: 0 },
  { id: 'adhoc', label: 'As you go', perYear: 0 },
];
const BY_ID = new Map(FREQUENCIES.map(f => [f.id, f]));
export const frequency = id => BY_ID.get(id) ?? null;
export const PRICE_IDS = FREQUENCIES.map(f => f.id);
/** The ones that repeat, and so can be a subscription or a repeat invoice. */
export const RECURRING = FREQUENCIES.filter(f => f.perYear).map(f => f.id);
export const isRecurring = id => !!frequency(id)?.perYear;
/** Stripe's `recurring` for a frequency, and the frequency a Stripe price has (null when it is none of ours). */
export const stripeRecurring = id => { const [interval, interval_count] = frequency(id).stripe; return { interval, interval_count }; };
export const fromStripe = r => FREQUENCIES.find(f => f.stripe && f.stripe[0] === r?.interval && f.stripe[1] === (Number(r?.interval_count) || 1))?.id ?? null;

export const money = p => `${p < 0 ? '−' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: Math.abs(p) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const fmtDay = d => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '') : '');
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// MARK: - Sums

/** Money a month: a week × 52/12, three months ÷ 3, a year ÷ 12. One payment and as you go bring in nothing that repeats: 0. */
export const monthlyOf = (pence, every) => Math.round(((pence ?? 0) * (frequency(every)?.perYear ?? 0)) / 12);

/** What a price is worth a month while it lasts, one payment included: how an enquiry is valued, never recurring money. */
export const worthAMonth = p => (p.every === 'once' ? Math.round(p.pence / (p.lasts.unit === 'week' ? (p.lasts.count * 12) / 52 : p.lasts.count)) : monthlyOf(p.pence, p.every));

/** Add whole months to a day, clamped to the month's end; `anchor` keeps the original day of month (31 Jan → 28 Feb → 31 Mar). */
export function addMonths(d, n, anchor = Number(d.slice(8, 10))) {
  const [y, m] = d.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12), nm = total % 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(anchor, last)).padStart(2, '0')}`;
}

/** The next day money is due after `d`. */
export function nextBillingDay(d, every, anchor) {
  const f = frequency(every);
  if (!f?.perYear) throw new Error(`${every} does not repeat`);
  return f.days ? addDays(d, f.days) : addMonths(d, f.months, anchor);
}

/** The first day after a one-payment plan that started on `d`. */
export const endOf = (d, { count, unit }) => (unit === 'week' ? addDays(d, 7 * count) : addMonths(d, count));

/** The price a plan is known by: monthly when it has one, else the most frequent one. */
export const leadPrice = prices => prices.find(p => p.every === 'month') ?? prices[0] ?? null;

// MARK: - Words

const LASTS = l => plural(l.count, l.unit);

/** "£59 a month", "£165 every 3 months", "£240 for 12 weeks", "From £40", "£45 a session", "Enquire". */
export function priceText(p) {
  if (!p) return '';
  if (p.every === 'once') return `${money(p.pence)} for ${LASTS(p.lasts)}`;
  if (p.every === 'adhoc') return p.show === 'ask' ? 'Enquire' : p.show === 'session' ? `${money(p.pence)} a session` : `From ${money(p.pence)}`;
  return `${money(p.pence)} ${frequency(p.every).per}`;
}

/** What follows the figure when it is drawn on its own: "a month", "for 12 weeks", "a session". Empty for "From £40" and "Enquire". */
export const perText = p => (p.every === 'once' ? `for ${LASTS(p.lasts)}` : p.every === 'adhoc' ? (p.show === 'session' ? 'a session' : '') : frequency(p.every).per);

/** What is charged, how often and how to stop: read before anyone pays, whatever the frequency. `today` is less than the price while an offer is on. */
export function termsText(p, today = p.pence) {
  if (p.every === 'once') return `One payment of ${money(today)}. It lasts ${LASTS(p.lasts)} and then ends by itself. Nothing else is taken.`;
  if (p.every === 'adhoc' && p.show === 'session') return `${priceText(p)}, paid as you go. Nothing renews, and nothing is taken by itself.`;
  if (p.every === 'adhoc') return 'No set charge. Each payment is agreed with you first.';
  return `${money(today)} is taken today${today === p.pence ? ' and then' : `, then ${money(p.pence)}`} ${frequency(p.every).each}, until you cancel. You can cancel at any time in Plans and prices, and you keep the plan for the time you have paid for.`;
}

/** The same for someone whose coach set the plan up, with no card behind it: nothing here takes money from them. */
export function directText(p) {
  if (p.every === 'adhoc') return termsText(p);
  return `${priceText(p)}, paid to JK directly.${p.every === 'once' ? ' It ends by itself.' : ''}`;
}

/** The same for the plan paid for by the session. */
export const sessionTermsText = pence => `${money(pence)} a session, for the days you pick. The rest of this month is taken today, and each month's sessions on the 1st, until you cancel. You can cancel at any time in Plans and prices, and you keep the sessions you have paid for.`;

/**
 * What a year costs less this way than paying the plan's most frequent price all year: {pence, text}, or null when it saves
 * nothing. Never said of one payment or as you go.
 */
export function savingOf(price, prices) {
  const base = prices.filter(p => isRecurring(p.every)).sort((a, b) => frequency(b.every).perYear - frequency(a.every).perYear)[0];
  if (!base || !isRecurring(price.every) || base.every === price.every) return null;
  const pence = base.pence * frequency(base.every).perYear - price.pence * frequency(price.every).perYear;
  return pence > 0 ? { pence, pct: Math.round((100 * pence) / (base.pence * frequency(base.every).perYear)), text: `Saves ${money(pence)} a year on paying ${frequency(base.every).label.toLowerCase()}` } : null;
}

/** A price as every screen gets it: the numbers, and the words for them. */
export const priceOut = (p, prices = [p]) => ({
  every: p.every, pence: p.pence ?? null, lasts: p.lasts ?? null, show: p.show ?? null,
  label: p.every === 'once' ? `One payment, ${LASTS(p.lasts)}` : frequency(p.every).label, per: perText(p), text: priceText(p), terms: termsText(p),
  monthlyPence: monthlyOf(p.pence, p.every), saving: savingOf(p, prices),
});

/** The choices an editor offers, and what it needs to say a price while it is being typed (desk/plan-words.js). */
export const frequenciesOut = () => FREQUENCIES.map(f => ({ id: f.id, label: f.label, per: f.per ?? null, repeats: !!f.perYear, perYear: f.perYear }));

/** "2 sessions a month", "1 session a week", "8 sessions in all", or empty for none. */
export const PER_WORDS = { week: 'a week', month: 'a month', plan: 'in all' };
export const allowanceText = (n, per) => (n ? `${plural(n, 'session')} ${PER_WORDS[per] ?? PER_WORDS.month}` : '');
