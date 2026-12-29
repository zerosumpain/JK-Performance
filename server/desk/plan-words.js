/*
 * A price in words while it is still being typed, for the preview beside the plan editor. Once it is saved the server says it
 * (server/prices.mjs), and planwords.test.mjs holds the two to the same words. Nothing here touches the page.
 *
 * `freqs` is the list the server sends: [{id, label, per, repeats, perYear}].
 */
const money = p => `£${(p / 100).toLocaleString('en-GB', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const known = p => Number.isFinite(p?.pence) && p.pence > 0;

/** {big, per}: the figure, and what stands after it. An amount not typed yet is just "£". */
export function priceParts(p, freqs) {
  if (p.every === 'adhoc') return p.show === 'ask' ? { big: 'Enquire', per: '' } : { big: `${p.show === 'from' ? 'From ' : ''}${known(p) ? money(p.pence) : '£'}`, per: p.show === 'session' ? 'a session' : '' };
  return { big: known(p) ? money(p.pence) : '£', per: p.every === 'once' ? `for ${plural(p.lasts?.count || 0, p.lasts?.unit ?? 'week')}` : freqs.find(f => f.id === p.every)?.per ?? '' };
}
export const priceWords = (p, freqs) => Object.values(priceParts(p, freqs)).filter(Boolean).join(' ');

export const allowance = (n, per) => (n > 0 ? `${plural(n, 'session')} ${{ week: 'a week', plan: 'in all' }[per] ?? 'a month'}` : '');

/** The price a plan is known by: monthly when it has one, else the one paid most often. */
export const lead = (prices, freqs) => prices.find(p => p.every === 'month') ?? [...prices].sort((a, b) => freqs.findIndex(f => f.id === a.every) - freqs.findIndex(f => f.id === b.every))[0];

/** How a price that repeats compares, over a year, with the plan's most frequent one. Empty when there is nothing to compare. */
export function compared(p, prices, freqs) {
  const of = x => freqs.find(f => f.id === x.every), all = prices.filter(x => of(x)?.repeats && known(x)).sort((a, b) => of(b).perYear - of(a).perYear), base = all[0];
  if (!base || !all.includes(p) || base.every === p.every) return '';
  const year = base.pence * of(base).perYear, less = year - p.pence * of(p).perYear, on = `paying ${of(base).label.toLowerCase()}`;
  return less > 0 ? `Saves ${money(less)} a year on ${on}` : less < 0 ? `Costs ${money(-less)} a year more than ${on}` : `Comes to the same as ${on}`;
}
