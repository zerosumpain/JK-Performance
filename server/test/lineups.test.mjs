/**
 * The website with any line-up of plans: one plan, twelve, packs only, nothing on sale, and every way of paying. It never says £0,
 * never points at what is not there, and says what is charged, how often and how to stop.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sitePage } from '../site.mjs';
import { makeWorld } from './helpers.mjs';

let w;
before(async () => { w = await makeWorld(); });
after(() => w.close());
const as = (method, path, body) => w.ok(method, path, { as: w.coach, body });
const add = async body => (await as('POST', '/api/coach/plans', { features: ['programme'], ...body })).added;
const html = async () => { const r = await w.call('GET', '/'); assert.equal(r.status, 200); return r.body.toString(); };
const text = page => page.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
async function only(...bodies) {
  await as('POST', '/api/coach/plans/reset');
  const ids = [];
  for (const b of bodies) ids.push(await add(b));
  for (const id of ['foundation', 'performance', 'elite', 'session']) await as('DELETE', `/api/coach/plans/${id}`);
  return ids;
}
/** What must be true of the page whatever is sold. */
async function sound() {
  const page = await html(), said = text(page);
  assert.doesNotMatch(said, /£0\b(?!\.)|undefined|NaN|\bnull\b|\[object|plan_[A-Za-z0-9_-]{6}/);
  for (const [, id] of page.matchAll(/href="#([^"]+)"/g)) assert.match(page, new RegExp(`id="${id}"`), `#${id} goes somewhere`);
  for (const [, json] of page.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    const offers = JSON.stringify(JSON.parse(json)).match(/"price":"?[\d.]+/g) ?? [];
    assert.ok(offers.every(o => Number(o.replace(/[^\d.]/g, '')) > 0), offers.join());
  }
  return said;
}

test('three ways of paying that are not a month', async () => {
  const [, , ask] = await only({ name: 'Seasonal', prices: [{ every: 'quarter', pence: 16500 }] }, { name: 'Race block', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }], lines: ['A plan for race day'] },
    { name: 'As you go', prices: [{ every: 'adhoc', show: 'ask' }] }, { name: 'Little and often', prices: [{ every: 'week', pence: 1500 }] });
  const said = await sound();
  for (const s of ['£165', 'every 3 months', '£240', '12 weeks', 'A plan for race day', '£15', 'a week', 'Enquire']) assert.ok(said.includes(s), s);
  for (const old of ['Foundation', 'Performance', 'Elite', '£59', '£99', '£149']) assert.ok(!said.includes(old), old);
  const pick = sitePage(w.db, w.config).prices;
  assert.deepEqual(pick.frequencies.map(f => f.id), ['week', 'quarter', 'once'], 'only what is on sale, and not as you go');
  assert.ok(pick.plans.some(p => p.id === ask));
});

test('one plan, twelve plans', async () => {
  await only({ name: 'The one', prices: [{ every: 'fourWeeks', pence: 9900 }] });
  assert.match(await sound(), /The one/);
  assert.deepEqual(sitePage(w.db, w.config).prices.frequencies, [], 'nothing to choose between');
  await only(...Array.from({ length: 7 }, (_, i) => ({ name: `Level ${i + 1}`, prices: [{ every: 'month', pence: 1000 * (i + 1) }] })));
  for (let i = 8; i <= 11; i++) await add({ name: `Level ${i}`, prices: [{ every: 'month', pence: 1000 * i }] });
  const said = await sound();
  for (let i = 1; i <= 11; i++) assert.ok(said.includes(`Level ${i}`));
});

test('packs only, then nothing at all', async () => {
  await only();
  const { package: pk } = await as('POST', '/api/billing/packages', { name: 'Ten sessions', sessions: 10, pricePence: 40000, listed: true });
  const said = await sound();
  assert.match(said, /Ten sessions/);
  assert.match(said, /£400/);
  await as('DELETE', `/api/billing/packages/${pk.id}`);
  assert.doesNotMatch(await sound(), /Ten sessions|£400/, 'a page is never behind a save');
});

test('a page saved a moment ago is the page a browser gets', async () => {
  const [id] = await only({ name: 'Quick change', prices: [{ every: 'month', pence: 5000 }] });
  const r = await w.call('GET', '/'), etag = r.headers.get('etag');
  assert.match(r.headers.get('cache-control'), /no-cache|max-age=0|no-store/);
  await as('PUT', `/api/coach/plans/${id}`, { prices: [{ every: 'month', pence: 5100 }] });
  const again = await w.call('GET', '/', { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 200);
  assert.match(again.body.toString(), /£51/);
});

test('the choice of how often: only when it changes something, and each plan shows what it has', async () => {
  const [a, b, c] = await only({ name: 'Both ways', prices: [{ every: 'month', pence: 5000 }, { every: 'quarter', pence: 13500 }, { every: 'year', pence: 48000 }], lines: ['Track days', 'A long line that would never fit on the side of a plate'] },
    { name: 'Weekly only', prices: [{ every: 'week', pence: 1450 }] }, { name: 'From here', prices: [{ every: 'adhoc', show: 'from', pence: 3500 }] });
  const page = await html(), said = await sound(), plan = id => page.slice(page.indexOf(`id="plan-${id}"`), page.indexOf('</article>', page.indexOf(`id="plan-${id}"`)));
  assert.deepEqual([...page.matchAll(/name="term" value="(\w+)"( checked)?><span>([^<]+)/g)].map(m => [m[1], !!m[2], m[3]]), [['month', true, 'Monthly'], ['quarter', false, 'Every 3 months, save 10%'], ['year', false, 'Yearly, save 20%']], 'nobody else is weekly, so weekly changes nothing');
  assert.match(page, new RegExp(`class="plan p-month p-quarter p-year s-quarter s-year" id="plan-${a}"`));
  assert.match(plan(a), /t-quarter">Save 10%<.*t-year lead">Save £120</s);
  assert.match(plan(a), /<span>Track days<\/span><\/div><div class="pl"><span><\/span><\/div>/, 'a line that fits is said on its plate; one that does not is a plain plate');
  assert.match(plan(a), new RegExp(`interest=plan%3A${a}&(?:amp;)?term=month`));
  assert.match(plan(b), /t t-week lead.*a week.*term=week/s);
  assert.match(plan(c), /£35.*and up.*paid as you go/s);
  assert.match(said, /Change or cancel whenever you like\./);
  await only({ name: 'One payment', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }] }, { name: 'Ask', prices: [{ every: 'adhoc', show: 'ask' }] });
  assert.doesNotMatch(await html(), /name="term" value/, 'one price each: nothing to switch');
  assert.match(await sound(), /Nothing renews: a plan with one payment ends by itself\..*paid once, then it ends/);
  await only({ name: 'Ask', prices: [{ every: 'adhoc', show: 'ask' }] });
  assert.match(await sound(), /We agree each payment before you make it\./);
});

test('sessions paid for as you go: one price each, nothing about renewing, and the phone app shows them too', async () => {
  const [talk, train, , app] = await only({ name: '1:1 Coaching', features: ['sessions', 'messaging', 'guides'], lines: ['Life coaching'], prices: [{ every: 'adhoc', show: 'session', pence: 4000 }] },
    { name: '1:1 Personal Training', features: ['sessions', 'programme', 'messaging', 'guides'], prices: [{ every: 'adhoc', show: 'session', pence: 4000 }] },
    { name: 'Groups & classes', features: [], lines: ['Bring a friend'], prices: [{ every: 'adhoc', show: 'ask' }] },
    { name: 'All in the app', features: ['programme'], prices: [{ every: 'adhoc', show: 'ask' }] });
  await as('PUT', '/api/coach/site', { services: [{ title: '1:1 coaching', text: 'Talk it through.', price: `plan:${talk}` }, { title: 'Training', text: '', price: `plan:${train}` }] });
  const said = await sound();
  assert.match(said, /Pay for each session as you go\. Nothing renews, so there is nothing to cancel\./);
  assert.match(said, /Ask about Groups &amp; classes/);
  assert.doesNotMatch(said, /Everything in 1:1|until you cancel|Can I change plan|Most popular/);
  assert.deepEqual(sitePage(w.db, w.config).services.map(s => s.cost.text), ['£40 a session', '£40 a session, with 1:1 Personal Training'], 'a service with the plan\'s own name does not say it twice');
  const { plans } = await w.ok('GET', '/api/plans?v=2'), sold = plans.filter(p => p.id !== 'none');
  assert.deepEqual(sold.map(p => [p.soldOnPhones, p.buyable]), [[true, false], [true, false], [true, false], [false, false]], 'live, or nothing to unlock: shown on a phone, never paid for there');
  assert.equal(sold[0].prices[0].terms, '£40 a session, paid as you go. Nothing renews, and nothing is taken by itself.');
  assert.ok(app);
  await as('PUT', '/api/coach/site', { services: null });
});
