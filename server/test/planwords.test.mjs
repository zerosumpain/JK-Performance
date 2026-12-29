/** What the plan editor says while a price is being typed is what the server says once it is saved. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowance, compared, lead, priceWords } from '../desk/plan-words.js';
import { allowanceText, FREQUENCIES, frequenciesOut, leadPrice, priceText, savingOf } from '../prices.mjs';

const freqs = frequenciesOut();
test('every kind of price reads the same before and after it is saved', () => {
  const prices = [...FREQUENCIES.filter(f => f.perYear).map((f, i) => ({ every: f.id, pence: 5950 + 100_005 * i })),
    { every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }, { every: 'once', pence: 24000, lasts: { count: 1, unit: 'month' } },
    { every: 'adhoc', show: 'from', pence: 4000 }, { every: 'adhoc', show: 'session', pence: 4550 }, { every: 'adhoc', show: 'ask' }];
  for (const p of prices) assert.equal(priceWords(p, freqs), priceText(p));
  for (const per of ['week', 'month', 'plan']) for (const n of [0, 1, 8]) assert.equal(allowance(n, per), allowanceText(n, per));
});
test('a saving is only said when it is true, in the same words', () => {
  const prices = [{ every: 'week', pence: 1500 }, { every: 'month', pence: 5900 }, { every: 'quarter', pence: 25000 }, { every: 'year', pence: 60200 }, { every: 'once', pence: 100, lasts: { count: 1, unit: 'week' } }];
  for (const p of prices) { const s = savingOf(p, prices), said = compared(p, prices, freqs); assert.equal(said.startsWith('Saves'), !!s); if (s) assert.equal(said, s.text); }
  assert.match(compared(prices[2], prices, freqs), /^Costs £220 a year more than paying weekly$/);
  assert.equal(lead(prices, freqs), leadPrice(prices));
  assert.equal(lead([prices[3], prices[2]], freqs).every, 'quarter');
});
test('an unfinished price is never a wrong one', () => {
  assert.equal(priceWords({ every: 'month', pence: null }, freqs), '£ a month');
  assert.equal(priceWords({ every: 'month', pence: NaN }, freqs), '£ a month');
  assert.equal(compared({ every: 'year', pence: null }, [{ every: 'month', pence: 100 }], freqs), '');
});
