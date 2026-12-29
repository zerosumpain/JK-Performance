/**
 * Nothing about the business is fixed: a coach renames, deletes, adds and reorders every plan, pack, service, session type and programme,
 * then every address the server answers is read, as the coach, as a client and signed out, for anything left of what it came with.
 * Also here: what the coach does by hand (a client's plan, a group's weeks, their own kinds of exercise).
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { runPlanTerms } from '../payments.mjs';
import { signPayload } from '../stripe.mjs';
import { addDays, londonDay } from '../time.mjs';
import { fakeStripe } from './fakestripe.mjs';
import { makeWorld } from './helpers.mjs';

const TODAY = londonDay();
/** Give someone a phone, so what they are told can be counted (`w.pushes`). */
const phone = (w, userId) => { const token = userId.replace(/[^a-z0-9]/gi, '').padEnd(64, '0').slice(0, 64); w.db.prepare("INSERT INTO push_tokens (token, user_id, env, platform, created_at, updated_at) VALUES (?,?,'production','ios',?,?)").run(token, userId, TODAY, TODAY); return () => w.pushes.filter(p => p.token === token); };
/** Every GET address in the server's own source, so a new one is read too. */
const ROUTES = (() => {
  const files = ['..', '../features'].flatMap(d => readdirSync(new URL(`${d}/`, import.meta.url)).filter(f => f.endsWith('.mjs')).map(f => new URL(`${d}/${f}`, import.meta.url)));
  return [...new Set(files.flatMap(f => [...readFileSync(f, 'utf8').matchAll(/add\('GET', '([^']+)'/g)].map(m => m[1])))].filter(p => !p.includes('/stream') && !p.startsWith('/desk/') && !p.startsWith('/site/:'));
})();
/** What a new coach is given: plan names, prices in words and in pence, kinds of session, and the places older versions made up. */
const FIRST = /Foundation|(?<!JK )Performance(?! (?:data|tab))|\bElite\b|Per session|Video call|Group class|Studio 2|£(?:59|99|149|45|602|1,?010|1,?520)\b|\b(?:5900|9900|14900|60200|101000|152000|4500)\b/g;
/** A deleted plan or type is only ever a choice already made, and says so: those labels are left out. */
const asText = b => (Buffer.isBuffer(b) ? b.toString('utf8') : JSON.stringify(b)).replace(/"[^"]* \(deleted\)"/g, '""');

async function crawl(w, who, ids = {}) {
  const found = [], read = [];
  for (const route of ROUTES) {
    let path = route.replace(/^\/api\/coach\/clients\/:id/, `/api/coach/clients/${ids.client}`).replace('/api/clients/:id', `/api/clients/${ids.client}`).replace('/api/facts/clients/:id', `/api/facts/clients/${ids.client}`)
      .replace('/api/billing/invoices/:id', `/api/billing/invoices/${ids.invoice}`).replace('/enquire/:slug', '/enquire/train-with-jk').replace('/api/reports/week/:week', `/api/reports/week/${TODAY}`).replace('/api/diary/:day', `/api/diary/${TODAY}`);
    if (path.includes('/:')) continue;
    const join = path.includes('?') ? '&' : '?';
    if (['/api/bookings', '/api/calendar/busy'].includes(path)) path += `${join}from=${TODAY}&to=${addDays(TODAY, 30)}`;
    if (path === '/api/slots') path += `${join}from=${TODAY}&to=${addDays(TODAY, 7)}&typeId=${ids.type}`;
    for (const p of path === '/api/plans' ? [path, `${path}?v=2`] : [path]) {
      const r = await w.call('GET', p, { as: who });
      assert.ok(r.status < 500 || r.status === 503, `${p} → ${r.status}`);
      if (r.status !== 200) continue;
      read.push(p);
      const hits = asText(r.body).match(FIRST);
      if (hits) found.push(`${p}: ${[...new Set(hits)].join(', ')}`);
    }
  }
  return { found, read };
}

describe('everything replaced', () => {
  let w, as, ids;
  before(async () => {
    w = await makeWorld();
    as = (method, path, body) => w.ok(method, path, { as: w.coach, body });
    // Kinds of session: three new ones, two renamed, one deleted.
    for (const t of [{ name: 'Sports massage', kind: 'inperson', minutes: 45, place: 'The clinic', pricePence: 4700 }, { name: 'Assessment', kind: 'inperson', minutes: 90, place: 'The lab' }, { name: 'Track group', kind: 'group', minutes: 75, place: 'The track' }])
      await as('POST', '/api/coach/session-types', { active: true, ...t });
    let { types } = await as('GET', '/api/session-types');
    const type = n => types.find(t => t.name === n);
    for (const [id, name] of [['inperson', 'Coached hour'], ['video', 'Online catch-up'], ['group', 'Barn club']]) await as('PUT', `/api/coach/session-types/${id}`, { name });
    ({ types } = await as('GET', '/api/session-types'));
    await as('PUT', '/api/coach/session-types/order', { ids: [...types.map(t => t.id)].reverse() });
    // Plans: two renamed, two deleted, four added, turned round.
    await as('PUT', '/api/coach/plans/foundation', { name: 'Sprint block', detail: 'Twelve weeks on the track', pitch: 'For people getting ready to race.', prices: [{ every: 'once', pence: 24050, lasts: { count: 12, unit: 'week' } }], features: ['programme', 'sessions'], credits: 24, creditsPer: 'plan', creditTypes: [type('Assessment').id], lines: ['Race day plan'] });
    await as('PUT', '/api/coach/plans/performance', { name: 'All in', detail: 'Everything I do', pitch: 'For the whole year round.', prices: [{ every: 'month', pence: 11200 }, { every: 'year', pence: 121000 }], credits: 3 });
    await as('PUT', '/api/coach/plans/none', { name: 'Guest list', detail: 'News from the barn', pitch: 'For anyone who is curious.' });
    for (const id of ['elite', 'session']) await as('DELETE', `/api/coach/plans/${id}`);
    for (const p of [{ name: 'Season pass', prices: [{ every: 'quarter', pence: 33110 }], features: ['programme', 'guides'] }, { name: 'Drop in', prices: [{ every: 'adhoc', show: 'session', pence: 4300 }], features: ['sessions'] }, { name: 'Weekly club', prices: [{ every: 'week', pence: 1450 }], features: ['messaging'], lines: ['Saturday run'] }])
      await as('POST', '/api/coach/plans', p);
    const { plans } = await as('GET', '/api/coach/plans'), plan = n => plans.find(p => p.name === n).id;
    await as('PUT', '/api/coach/plans/order', { ids: plans.map(p => p.id).reverse() });
    // Packs, services and a programme.
    await as('POST', '/api/billing/packages', { name: 'Five on the table', sessions: 5, pricePence: 21700, validDays: 90, listed: true, types: [type('Sports massage').id] });
    const { exercises } = await as('GET', '/api/exercises');
    const programme = await as('POST', '/api/programs', { name: 'Bend sprints', detail: 'Fast legs by June', daysPerWeek: 1, weeks: 5, workouts: [{ dayOffset: 0, title: 'Hills', items: [{ exerciseId: exercises[0].id, sets: 3, reps: '10' }] }] });
    // People on them, a session, a group and a bill.
    const people = {};
    for (const [n, p, interval] of [['Ann Archer', 'Sprint block', 'once'], ['Bob Bishop', 'Season pass', 'quarter'], ['Cat Cole', 'Weekly club', 'week'], ['Dan Dunn', 'All in', 'month']]) {
      people[n] = w.user(n, 'client', w.coach.id);
      await as('PUT', `/api/coach/clients/${people[n].id}/plan`, { plan: plan(p), interval });
    }
    const ann = people['Ann Archer'];
    await as('PUT', '/api/availability', { rules: [1, 2, 3, 4, 5].map(weekday => ({ weekday, start: '07:00', end: '16:00', typeId: type('Assessment').id })) });
    const { slots } = await as('GET', `/api/slots?from=${addDays(TODAY, 1)}&to=${addDays(TODAY, 9)}&typeId=${type('Assessment').id}`);
    await as('POST', '/api/bookings', { clientId: ann.id, start: slots.find(s => s.open).start, typeId: type('Assessment').id });
    await as('POST', '/api/classes', { title: 'Track group', typeId: type('Track group').id, capacity: 8, start: `${addDays(TODAY, 3)}T19:30:00Z`, weeks: 3, anyway: true });
    await as('POST', `/api/programs/${programme.id ?? programme.program?.id}/assign`, { clientId: ann.id, startDate: TODAY, publish: true });
    const invoice = await as('POST', '/api/billing/invoices', { clientId: ann.id, lines: [{ description: 'Sprint block', qty: 1, unitPence: 24050 }] });
    await w.settle();
    ids = { client: ann.id, invoice: invoice.id ?? invoice.invoice?.id, type: type('Assessment').id, ann, people, plan };
  });
  after(() => w.close());

  test('nothing the coach came with is said at any address: coach, client, signed out', async () => {
    for (const [name, who, least] of [['coach', w.coach, 90], ['client', ids.ann, 25], ['signed out', null, 8]]) {
      const { found, read } = await crawl(w, who, ids);
      assert.deepEqual(found, [], name);
      assert.ok(read.length >= least, `${name} read ${read.length}`);
    }
  });

  test('what they made instead is on the page, in its structured data and in the enquiry', async () => {
    const page = asText((await w.call('GET', '/')).body), data = [...page.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join();
    for (const n of ['Sprint block', 'All in', 'Season pass', 'Drop in', 'Weekly club', '£240.50', '£112', '£331.10', '£43', '£14.50', 'Race day plan', 'Saturday run', 'Five on the table', '£217']) assert.ok(page.includes(n), n);
    for (const n of ['240.50', '331.10', '14.50']) assert.ok(data.includes(n), `${n} in the structured data`);
    const order = [...page.matchAll(/Weekly club|Drop in|Season pass|All in\b|Sprint block/g)].map(m => m[0]);
    assert.ok(order.indexOf('Weekly club') < order.indexOf('Sprint block'), 'in the coach\'s order');
  });

  test('the money, by hand: £331.10 a quarter, £14.50 a week and £112 a month', async () => {
    const { mrrPence } = await w.ok('GET', '/api/coach/business', { as: w.coach });
    assert.equal(mrrPence, 11037 + 6283 + 11200, '331.10 ÷ 3 = 110.37; 14.50 × 52 ÷ 12 = 62.83; one payment brings in nothing that repeats');
  });
});

describe('a client\'s plan, set by hand', () => {
  let w, plan;
  const set = (c, body) => w.call('PUT', `/api/coach/clients/${c.id}/plan`, { as: w.coach, body });
  const me = async c => (await w.ok('GET', '/api/me', { as: c })).membership;
  const billing = async c => (await w.ok('GET', `/api/coach/clients/${c.id}/billing`, { as: w.coach })).plan;
  const add = async body => (await w.ok('POST', '/api/coach/plans', { as: w.coach, body: { features: ['programme'], ...body } })).added;
  before(async () => {
    w = await makeWorld();
    plan = { block: await add({ name: 'Block', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }] }), pass: await add({ name: 'Pass', prices: [{ every: 'month', pence: 6100 }, { every: 'quarter', pence: 16500 }] }), drop: await add({ name: 'Drop', prices: [{ every: 'adhoc', show: 'from', pence: 4000 }] }) };
  });
  after(() => w.close());

  test('the price they join on is kept, they are told, and it is theirs to do once', async () => {
    const c = w.user('Pat Price', 'client', w.coach.id), told = phone(w, c.id);
    assert.equal((await set(c, { plan: plan.pass, interval: 'quarter' })).status, 200);
    await w.ok('PUT', `/api/coach/plans/${plan.pass}`, { as: w.coach, body: { prices: [{ every: 'month', pence: 6100 }, { every: 'quarter', pence: 19900 }] } });
    assert.equal((await me(c)).price.text, '£165 every 3 months');
    await w.settle();
    assert.deepEqual(told().map(p => p.aps.alert.title), ['You are on Pass']);
    const again = await set(c, { plan: plan.pass, interval: 'week' });
    assert.equal(again.status, 400);
    assert.equal((await set(c, { plan: plan.pass, interval: 'month' })).status, 200, 'the same plan, paid another way');
    const same = await set(c, { plan: plan.pass, interval: 'month' });
    assert.deepEqual([same.status, same.body.error], [409, 'Pat is already on Pass']);
  });

  test('one payment ends by itself; again it follows on, and both of them see the later day; moving on ends it today', async () => {
    const c = w.user('Oli Once', 'client', w.coach.id), first = addDays(TODAY, 84), second = addDays(TODAY, 168);
    await set(c, { plan: plan.block });
    assert.deepEqual([(await me(c)).endsOn, (await billing(c)).endsOn], [first, first]);
    await set(c, { plan: plan.block });
    assert.deepEqual([(await me(c)).endsOn, (await billing(c)).endsOn], [second, second]);
    await set(c, { plan: plan.pass, interval: 'month' });
    assert.equal((await billing(c)).endsOn ?? null, null);
    runPlanTerms(w.db, w.config, new Date(Date.now() + 90 * 864e5));
    assert.equal((await me(c)).planName, 'Pass', 'the old time does not take the new plan away');
  });

  test('as you go says the coach\'s own price; no plan at all; and only the coach, only for their own', async () => {
    const c = w.user('Ada Adhoc', 'client', w.coach.id);
    await set(c, { plan: plan.drop });
    assert.deepEqual([(await me(c)).price.text, (await me(c)).renewsOn], ['From £40', null]);
    await set(c, { plan: 'none' });
    assert.equal((await me(c)).plan, 'none');
    assert.equal((await w.call('PUT', `/api/coach/clients/${c.id}/plan`, { as: c, body: { plan: plan.pass } })).status, 403);
    const other = w.user('Other Coach', 'coach');
    assert.ok([403, 404].includes((await w.call('PUT', `/api/coach/clients/${c.id}/plan`, { as: other, body: { plan: 'none' } })).status));
  });

  test('by the session: the days they train', async () => {
    const c = w.user('Sue Session', 'client', w.coach.id);
    assert.equal((await set(c, { plan: 'session' })).status, 400);
    assert.equal((await set(c, { plan: 'session', perWeek: 2, days: ['tue', 'thu'] })).status, 200);
    const m = await me(c);
    assert.deepEqual([m.plan, m.sessionPlan.days], ['session', ['tue', 'thu']]);
  });
});

describe('with card payments on', () => {
  const SECRET = 'whsec_nolockin', stripe = fakeStripe();
  let w, c, id;
  const deliver = async (type, object) => {
    const raw = JSON.stringify({ id: `evt_${Math.random()}`, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
    assert.equal((await w.call('POST', '/api/stripe/webhook', { raw, headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(SECRET, raw) } })).status, 200);
    await w.settle();
  };
  before(async () => {
    w = await makeWorld({ config: { payments: true, gateServices: true, stripe: { secretKey: 'sk_test_x', webhookSecret: SECRET, apiBase: 'https://api.stripe.test/v1' } } });
    w.onFetch((url, init) => stripe.fetch(url, init));
    id = (await w.ok('POST', '/api/coach/plans', { as: w.coach, body: { name: 'Old name', features: ['programme'], prices: [{ every: 'month', pence: 6100 }] } })).added;
    c = w.user('Cara Card', 'client', w.coach.id);
  });
  after(() => w.close());
  const join = async () => {
    await w.ok('POST', '/api/me/checkout', { as: c, body: { plan: id, interval: 'month', platform: 'web' } });
    const sent = stripe.last('POST', '/checkout/sessions').params, price = stripe.prices.get(sent['line_items[0][price]']);
    const sub = stripe.subscribe({ customer: sent.customer, priceId: price.id, metadata: { userId: c.id, coachId: w.coach.id, plan: id, interval: 'month' } });
    await deliver('checkout.session.completed', { id: `cs_${sub.id}`, mode: 'subscription', subscription: sub.id, customer: sent.customer, metadata: { userId: c.id } });
    return { sub, price };
  };

  test('someone paying by card changes it themselves; a plan given after the card has gone is not taken back by old news', async () => {
    const { sub } = await join();
    const no = await w.call('PUT', `/api/coach/clients/${c.id}/plan`, { as: w.coach, body: { plan: 'none' } });
    assert.deepEqual([no.status, no.body.error], [409, 'Cara pays by card, so they change or cancel it in the app, under Plans and prices']);
    sub.status = 'canceled';
    await deliver('customer.subscription.deleted', sub);
    await w.ok('PUT', `/api/coach/clients/${c.id}/plan`, { as: w.coach, body: { plan: id, interval: 'month' } });
    await deliver('customer.subscription.updated', sub);
    assert.equal((await w.ok('GET', '/api/me', { as: c })).membership.plan, id);
  });

  test('a renamed plan says its new name on Stripe\'s page and receipts too', async () => {
    c = w.user('Nia New', 'client', w.coach.id);
    await join();
    await w.ok('PUT', `/api/coach/plans/${id}`, { as: w.coach, body: { name: 'New name' } });
    c = w.user('Nic Next', 'client', w.coach.id);
    const { price } = await join();
    assert.match(stripe.products.get(price.product).name, /New name/);
    assert.doesNotMatch([...stripe.products.values()].map(p => p.name).join(), /Old name/);
  });
});

describe('groups and exercises', () => {
  let w, type;
  const at = (days, time = '19:30') => `${addDays(TODAY, days)}T${time}:00Z`;
  const make = body => w.call('POST', '/api/classes', { as: w.coach, body: { title: 'Track group', typeId: type, capacity: 8, ...body } });
  before(async () => {
    w = await makeWorld();
    type = (await w.ok('POST', '/api/coach/session-types', { as: w.coach, body: { name: 'Track group', kind: 'group', minutes: 60, place: 'The track', active: true } })).added;
  });
  after(() => w.close());

  test('every week: weeks that clash are missed and said, a single clash asks first', async () => {
    assert.equal((await make({ start: at(10) })).status, 200);
    const clash = await make({ start: at(10, '20:00') });
    assert.equal(clash.status, 409);
    assert.match(clash.body.error, /^That time won't do: it clashes with Track group/);
    assert.equal((await make({ start: at(10, '20:00'), anyway: true })).status, 200, 'unless the coach says so');
    const series = await make({ start: at(3), weeks: 4 });
    assert.equal(series.status, 200, JSON.stringify(series.body));
    assert.deepEqual([series.body.booked.length, series.body.skipped.length], [3, 1]);
    assert.equal(series.body.location, 'The track');
    assert.equal((await make({ start: at(3), weeks: 1 })).status, 400);
    assert.match((await make({ start: at(3), weeks: 2 })).body.error, /^None of those weeks is free\. The first: it clashes with/);
  });

  test('ending the rest of a weekly group tells each person once', async () => {
    const { bookings } = await w.ok('GET', `/api/bookings?from=${TODAY}&to=${addDays(TODAY, 40)}`, { as: w.coach }), series = bookings.filter(b => b.seriesId);
    for (const b of series) await w.ok('POST', `/api/classes/${b.id}/join`, { as: w.client });
    await w.settle();
    const told = phone(w, w.client.id);
    await w.ok('POST', `/api/bookings/series/${series[0].seriesId}/cancel`, { as: w.coach, body: {} });
    await w.settle();
    assert.equal(told().length, 1, JSON.stringify(told().map(p => p.aps.alert)));
    assert.equal((await w.ok('GET', `/api/bookings?from=${TODAY}&to=${addDays(TODAY, 40)}`, { as: w.coach })).bookings.filter(b => b.seriesId && b.status !== 'cancelled').length, 0);
  });

  test('a session with no place says none, and never one somebody else made up', async () => {
    const id = (await w.ok('POST', '/api/coach/session-types', { as: w.coach, body: { name: 'Open run', kind: 'group', minutes: 30, active: true } })).added;
    const r = await make({ title: 'Open run', typeId: id, start: at(20) });
    assert.equal(r.status, 200);
    assert.ok(!r.body.location, String(r.body.location));
  });

  test('a kind of exercise in the coach\'s own words joins the list, once however it is typed', async () => {
    const put = (name, category) => w.ok('POST', '/api/exercises', { as: w.coach, body: { name, category } });
    await put('Bend bounds', 'Speed');
    await put('Flying thirties', 'speed');
    const { categories } = await w.ok('GET', '/api/exercises', { as: w.coach });
    assert.deepEqual(categories.filter(k => /speed/i.test(k)), ['Speed']);
    assert.equal((await w.ok('GET', '/api/exercises?category=Speed', { as: w.coach })).exercises.length, 2);
    assert.equal((await w.call('POST', '/api/exercises', { as: w.coach, body: { name: 'Too long', category: 'x'.repeat(25) } })).status, 400);
  });
});
