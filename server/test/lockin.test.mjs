/**
 * Where money and sessions could go wrong between plans: nobody pays twice, is charged a price they didn't agree to, is billed for
 * too little, or trains outside what they bought without being told. Cards are the practice Stripe (fakestripe.mjs).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { credits } from '../bookings.mjs';
import { runAction } from '../facts.mjs';
import { runPlanTerms } from '../payments.mjs';
import { clientPrice, recurringOn } from '../planterms.mjs';
import { nextMonthFirst } from '../sessionplan.mjs';
import { newId, nowIso, openStore } from '../store.mjs';
import { signPayload } from '../stripe.mjs';
import { addDays, londonDay, londonToUtc, mondayOf } from '../time.mjs';
import { fakeStripe } from './fakestripe.mjs';
import { makeWorld } from './helpers.mjs';

const SECRET = 'whsec_test_secret_for_the_suite', TODAY = londonDay(), NEXT = nextMonthFirst(TODAY);
let w, stripe, seq = 0, block, seasons, go;
const one = (sql, ...a) => w.db.prepare(sql).get(...a), rows = (sql, ...a) => w.db.prepare(sql).all(...a);
const as = (who, method, path, body) => w.ok(method, path, { as: who, body });
const said = async (who, method, path, body) => { const r = await w.call(method, path, { as: who, body }); return [r.status, r.body.error]; };
const add = async body => (await as(w.coach, 'POST', '/api/coach/plans', { features: ['programme'], ...body })).added;
const me = async c => (await as(c, 'GET', '/api/me')).membership;
const client = (name = `Payer ${++seq}`) => w.user(name, 'client', w.coach.id);
const userRow = c => one('SELECT * FROM users WHERE id=?', c.id);
const put = (c, body) => as(w.coach, 'PUT', `/api/coach/clients/${c.id}/plan`, body);
const told = (c, kind) => rows('SELECT title, body FROM coach_notifications WHERE client_id=? AND kind=? ORDER BY rowid', c.id, kind);
const day = unix => londonDay(new Date(unix * 1000));
async function deliver(type, object) {
  const raw = JSON.stringify({ id: `evt_l${++seq}`, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
  const r = await w.call('POST', '/api/stripe/webhook', { raw, headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(SECRET, raw) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await w.settle();
}
const page = (c, plan, interval, more) => w.call('POST', '/api/me/checkout', { as: c, body: { plan, interval, platform: 'web', ...more } });
const lastPage = () => [...stripe.sessions.values()].at(-1);
/** The person pays on a page Stripe is showing them. */
async function pay(c, s) {
  const sent = s.params, meta = Object.fromEntries(Object.entries(sent).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
  s.status = 'complete';
  if (sent.mode === 'payment') return deliver('checkout.session.completed', { id: s.id, mode: 'payment', customer: sent.customer, metadata: meta, payment_status: 'paid', amount_total: Number(meta.pence), payment_intent: `pi_${s.id}` });
  const price = stripe.prices.get(sent['line_items[0][price]']);
  const sub = stripe.subscribe({ customer: sent.customer, priceId: price.id, quantity: Number(sent['line_items[0][quantity]'] ?? 1), periodEnd: stripe.periodEnd(price, Math.floor(Date.now() / 1000)), metadata: Object.fromEntries(Object.entries(sent).filter(([k]) => k.startsWith('subscription_data[metadata][')).map(([k, v]) => [k.slice(28, -1), v])) });
  await deliver('checkout.session.completed', { id: s.id, mode: 'subscription', subscription: sub.id, customer: sent.customer, metadata: meta });
  return sub;
}
async function buy(c, plan, interval, more) {
  const r = await page(c, plan, interval, more);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return pay(c, lastPage());
}
const change = (c, body) => said(c, 'POST', '/api/me/subscription', body);

before(async () => {
  stripe = fakeStripe();
  w = await makeWorld({ config: { gateServices: true, stripe: { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' }, payments: true } });
  w.onFetch((url, init) => stripe.fetch(url, init));
  block = await add({ name: 'Race block', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }] });
  seasons = await add({ name: 'Seasons', prices: [{ every: 'quarter', pence: 16500 }] });
  go = await add({ name: 'As we go', prices: [{ every: 'adhoc', show: 'from', pence: 4000 }] });
});
after(() => w.close());
/** Room for more plans: nobody on any, and the first list back. */
const startAgain = async () => { w.db.exec("UPDATE users SET plan='none'; DELETE FROM plan_terms; DELETE FROM stripe_subscriptions"); await as(w.coach, 'POST', '/api/coach/plans/reset'); };

describe('nobody pays twice', () => {
  test('with a plan paid for ahead, the cancelled membership can\'t be kept or changed until the coach takes it off', async () => {
    const c = client('Ada Ahead'), sub = await buy(c, 'performance', 'month'), ends = day(sub.current_period_end);
    assert.deepEqual(await change(c, { plan: 'none' }), [200, undefined]);
    await buy(c, block, 'once');
    assert.deepEqual((await me(c)).paidAhead, { plan: block, planName: 'Race block', startsOn: ends, endsOn: addDays(ends, 84) });
    const before = stripe.requests.length;
    for (const body of [{ plan: 'performance' }, { plan: 'performance', interval: 'month' }, { plan: 'elite', interval: 'month' }, { plan: 'session', perWeek: 1, days: ['mon'] }]) {
      const [status, why] = await change(c, body);
      assert.equal(status, 409, JSON.stringify(body));
      assert.match(why, /^You have paid for Race block, which starts .* \d.* when this membership ends\. Message JK/);
    }
    assert.equal(stripe.requests.length, before, 'nothing was asked of Stripe');

    const out = await as(w.coach, 'DELETE', `/api/coach/clients/${c.id}/paid-ahead`);
    assert.equal(out.paidAhead, null);
    assert.equal((await said(w.coach, 'DELETE', `/api/coach/clients/${c.id}/paid-ahead`))[0], 404);
    assert.equal((await said(c, 'DELETE', `/api/coach/clients/${c.id}/paid-ahead`))[0], 403);
    assert.deepEqual(await change(c, { plan: 'performance' }), [200, undefined]);
    assert.deepEqual([(await me(c)).endsOn, (await me(c)).plan], [null, 'performance']);
  });

  test('kept at Stripe\'s own page all the same: the paid time waits behind it and the coach hears', async () => {
    const c = client('Kay Keeps'), sub = await buy(c, 'performance', 'month');
    await change(c, { plan: 'none' });
    await buy(c, block, 'once');
    const renewed = sub.current_period_end + 30 * 86_400;
    Object.assign(stripe.subs.get(sub.id), { cancel_at_period_end: false, current_period_end: renewed });
    await deliver('customer.subscription.updated', { id: sub.id });
    assert.equal((await me(c)).paidAhead.startsOn, day(renewed), 'none of the twelve weeks runs out underneath');
    assert.ok(told(c, 'paidTwice').length >= 1);
  });

  test('one payment page at a time: opening a second closes the first, and paying on the first is respected', async () => {
    const c = client();
    await page(c, 'performance', 'month');
    const first = lastPage();
    await page(c, block, 'once');
    assert.deepEqual([first.status, lastPage().status], ['expired', 'open']);
    lastPage().status = 'complete'; // paid a second ago: Stripe has not told us yet
    const r = await page(c, 'elite', 'month');
    assert.deepEqual([r.status, r.body.error], [409, 'Your last payment is still going through. Give it a minute, then look at your plan again']);
    assert.equal(lastPage().status, 'expired', 'the page nobody was sent to');
    const paid = [...stripe.sessions.values()].at(-2);
    await pay(c, paid);
    assert.equal((await me(c)).plan, block);
  });

  test('two payments that did both go through: the coach hears, and the one-payment time is kept for after', async () => {
    const c = client('Tom Twice');
    await page(c, 'performance', 'month');
    const first = lastPage();
    await page(c, block, 'once');
    const second = lastPage();
    await pay(c, second);
    const sub = await pay(c, first), m = await me(c);
    assert.deepEqual([m.plan, m.paidAhead.plan, m.paidAhead.startsOn], ['performance', block, day(sub.current_period_end)]);
    assert.equal(m.paidAhead.endsOn, addDays(m.paidAhead.startsOn, 84), 'all twelve weeks');
    const [note] = told(c, 'paidTwice');
    assert.match(note.title, /Tom Twice/);
    assert.equal(told(c, 'paidTwice').length, 1);
  });
});

describe('a change that waits for the 1st', () => {
  const start = async c => { await w.tick('core.sessionPlans', londonToUtc(NEXT, '00:10')); return me(c); };
  const over = async sub => { stripe.subs.get(sub.id).status = 'canceled'; await deliver('customer.subscription.deleted', { id: sub.id }); };
  const session = c => buy(c, 'session', 'month', { perWeek: 1, days: ['wed'] });

  test('only to a plan that is sold that way', async () => {
    const c = client(), sub = await session(c);
    for (const [plan, interval] of [[seasons, 'month'], [seasons, 'week'], [go, 'month'], [block, 'month']]) assert.equal((await change(c, { plan, interval }))[0], 400, `${plan} ${interval}`);
    assert.equal(stripe.subs.get(sub.id).cancel_at, null, 'and the plan they are on goes on');
    assert.equal((await me(c)).switch, null);
    // One that was waiting is still waiting after a change that was refused.
    assert.equal((await change(c, { plan: seasons, interval: 'quarter' }))[0], 200);
    assert.equal((await change(c, { plan: go, interval: 'month' }))[0], 400);
    assert.equal((await me(c)).switch.plan, seasons);
    await change(c, { plan: 'session' });
  });

  test('at the price they agreed to, though the plan costs more by then or isn\'t sold that way any more', async () => {
    const id = await add({ name: 'Steady', prices: [{ every: 'month', pence: 5000 }] }), c = client(), sub = await session(c);
    await change(c, { plan: id, interval: 'month' });
    assert.deepEqual([(await me(c)).switch.pence, (await me(c)).switch.priceText], [5000, '£50 a month']);
    await as(w.coach, 'PUT', `/api/coach/plans/${id}`, { prices: [{ every: 'quarter', pence: 29700 }] });
    await over(sub);
    const m = await start(c), made = stripe.last('POST', '/subscriptions').params;
    assert.equal(stripe.prices.get(made['items[0][price]']).unit_amount, 5000);
    assert.deepEqual([m.plan, m.price.text], [id, '£50 a month']);
  });
});

describe('plans put on by hand', () => {
  test('one-payment time given up stays given up: what they pay is the plan they went on to', async () => {
    const id = await add({ name: 'Two ways', prices: [{ every: 'once', pence: 13000, lasts: { count: 4, unit: 'week' } }, { every: 'month', pence: 5000 }] }), c = client();
    await put(c, { plan: id, interval: 'once' });
    await put(c, { plan: id, interval: 'once' });
    assert.equal((await me(c)).paidAhead.startsOn, addDays(TODAY, 28));
    await put(c, { plan: id, interval: 'month' });
    for (const d of [0, 1, 27, 28, 29, 30, 56, 90]) {
      const on = addDays(TODAY, d);
      assert.equal(clientPrice(w.db, userRow(c), on).text, '£50 a month', `day ${d}`);
      assert.equal(recurringOn(w.db, w.coach.id, on, [[c.id, id]]), 5000, `day ${d}`);
      runPlanTerms(w.db, w.config, on);
      assert.equal(userRow(c).plan, id, `day ${d}`);
    }
    assert.equal((await me(c)).paidAhead, null);
  });

  test('says who they pay, never that a card is charged', async () => {
    const c = client();
    const m = await put(c, { plan: seasons, interval: 'quarter' }), byHand = (await as(w.coach, 'GET', `/api/coach/clients/${c.id}/billing`)).plan;
    assert.deepEqual([byHand.paid, byHand.paidAhead], [false, null]);
    assert.deepEqual([m.price.terms, m.renewsOn, m.endsOn], ['£165 every 3 months, paid to JK directly.', null, null]);
  });

  test('a late word about an old card subscription undoes nothing', async () => {
    const c = client(), sub = await buy(c, 'performance', 'month');
    await change(c, { plan: 'none' });
    stripe.subs.get(sub.id).status = 'canceled';
    await deliver('customer.subscription.deleted', { id: sub.id });
    assert.equal((await me(c)).plan, 'none');
    await new Promise(r => setTimeout(r, 5));
    await put(c, { plan: 'session', perWeek: 2, days: ['tue', 'thu'] });
    for (const type of ['customer.subscription.deleted', 'customer.subscription.updated']) await deliver(type, { id: sub.id });
    assert.deepEqual([(await me(c)).plan, (await me(c)).sessionPlan.perWeek], ['session', 2]);
  });
});

test('what is taken today is said with the offer in it, and what comes after without', async () => {
  const id = await add({ name: 'Longer', prices: [{ every: 'quarter', pence: 15000 }, { every: 'once', pence: 12000, lasts: { count: 8, unit: 'week' } }] });
  await as(w.coach, 'POST', '/api/news', { kind: 'offer', title: 'Half off', off: 'percent', value: 5000, appliesTo: 'plan', endsOn: '2099-01-31' });
  try {
    const { prices } = (await as(client(), 'GET', '/api/plans?v=2')).plans.find(p => p.id === id);
    assert.match(prices[0].terms, /^£75 is taken today, then £150 every 3 months, until you cancel\./);
    assert.match(prices[1].terms, /^One payment of £60\. /);
  } finally { w.db.prepare('DELETE FROM discounts').run(); }
});

describe('the invoice a rule sends each month', () => {
  before(startAgain);
  const run = (c, on) => runAction(w.db, w.config, 'invoice.create', { coachId: w.coach.id, client: userRow(c), params: { preset: 'planMonth', issue: 'no' }, now: londonToUtc(on, '09:00') });
  const lines = c => rows('SELECT l.description, l.quantity, i.total_pence FROM invoices i JOIN invoice_lines l ON l.invoice_id=i.id WHERE i.client_id=? ORDER BY i.rowid', c.id).map(l => [l.description.replace(/^.* · /, ''), l.quantity, l.total_pence]);
  const issue = c => w.db.prepare("UPDATE invoices SET issue_on=COALESCE(issue_on, substr(created_at,1,10)) WHERE client_id=?").run(c.id);
  const on = async (every, pence) => { const c = client(); await put(c, { plan: await add({ name: `Every ${every} ${++seq}`, prices: [{ every, pence }] }), interval: every }); return c; };

  test('£15 a week, on the 1st: every week is billed, once', async () => {
    const c = await on('week', 1500);
    for (const d of ['2027-01-01', '2027-02-01', '2027-02-02', '2027-03-01', '2027-04-01']) { run(c, d); issue(c); }
    // 1 week, then 8 Jan to 4 Feb, nothing the day after, 5 Feb to 4 Mar, 5 Mar to 1 Apr: 13 weeks to 1 April.
    assert.deepEqual(lines(c), [['1 Jan 2027 to 7 Jan 2027', 1, 1500], ['8 Jan 2027 to 4 Feb 2027', 4, 6000], ['5 Feb 2027 to 4 Mar 2027', 4, 6000], ['5 Mar 2027 to 1 Apr 2027', 4, 6000]]);
  });

  test('every 2 and 4 weeks, and never more than about a month at once', async () => {
    const two = await on('twoWeeks', 3000), four = await on('fourWeeks', 5500);
    for (const c of [two, four]) for (const d of ['2027-01-01', '2027-02-01']) { run(c, d); issue(c); }
    assert.deepEqual(lines(two), [['1 Jan 2027 to 14 Jan 2027', 1, 3000], ['15 Jan 2027 to 11 Feb 2027', 2, 6000]]);
    assert.deepEqual(lines(four), [['1 Jan 2027 to 28 Jan 2027', 1, 5500], ['29 Jan 2027 to 25 Feb 2027', 1, 5500]]);
    run(two, '2027-09-01');
    assert.deepEqual(lines(two).at(-1).slice(1), [3, 9000], 'a rule left off all summer does not ask for all of it');
  });

  test('£165 every 3 months: once a quarter', async () => {
    const c = await on('quarter', 16500);
    for (const d of ['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01']) { run(c, d); issue(c); }
    assert.deepEqual(lines(c), [['1 Jan 2027 to 31 Mar 2027', 1, 16500], ['1 Apr 2027 to 30 Jun 2027', 1, 16500]]);
  });
});

describe('sessions a plan gives', () => {
  let track, massage, monday;
  before(startAgain);
  const klass = async (on, more = {}) => as(w.coach, 'POST', '/api/classes', { title: 'Hills', start: londonToUtc(on, '19:30').toISOString(), typeId: track, capacity: 6, anyway: true, ...more });
  const left = (c, on) => credits(w.db, userRow(c), on).creditsLeft;
  const enter = (c, k) => said(c, 'POST', `/api/classes/${k.id}/join`), leave = (c, k) => as(c, 'POST', `/api/classes/${k.id}/leave`);
  const slot = async (type, on) => (await as(w.coach, 'GET', `/api/slots?from=${on}&to=${on}&typeId=${type}`)).slots.find(s => s.open).start;
  before(async () => {
    const type = async body => (await as(w.coach, 'POST', '/api/coach/session-types', body)).added;
    track = await type({ name: 'Track group', kind: 'group', minutes: 60 });
    massage = await type({ name: 'Sports massage', kind: 'inperson', minutes: 45 });
    await as(w.coach, 'PUT', '/api/availability', { rules: [1, 2, 3, 4, 5, 6, 7].flatMap(weekday => [{ weekday, start: '07:00', end: '12:00', typeId: massage }, { weekday, start: '13:00', end: '18:00', typeId: 'inperson' }]) });
    monday = addDays(mondayOf(TODAY), 7);
  });

  test('two groups a week: a place uses one, a third is refused, and it comes back when left in time', async () => {
    const id = await add({ name: 'Club', prices: [{ every: 'month', pence: 4000 }], features: ['sessions'], credits: 2, creditsPer: 'week', creditTypes: [track] }), c = client();
    await put(c, { plan: id, interval: 'month' });
    const [a, b, d, later] = [await klass(addDays(monday, 1)), await klass(addDays(monday, 2)), await klass(addDays(monday, 3)), await klass(addDays(monday, 9))];
    assert.deepEqual([(await enter(c, a))[0], (await enter(c, a))[0], left(c, monday)], [200, 200, 1], 'joining twice is one place');
    assert.equal((await enter(c, b))[0], 200);
    assert.deepEqual(await enter(c, d), [409, 'No session credits left that week']);
    assert.equal((await enter(c, later))[0], 200, 'the week after has its own two');
    assert.equal((await leave(c, a)).usesCredit, false);
    assert.equal(left(c, monday), 1);
    assert.equal((await enter(c, d))[0], 200);
    await as(w.coach, 'DELETE', `/api/bookings/${d.id}`);
    await w.settle();
    assert.equal(left(c, monday), 1, 'the coach called one off');
    // Too late to get it back: the coach wants a week's notice.
    await as(w.coach, 'PUT', '/api/calendar/prefs', { cancelNoticeHours: 168, cancelForfeitCredit: true });
    const soon = addDays(TODAY, 2), near = await klass(soon), had = left(c, soon);
    assert.equal((await enter(c, near))[0], 200);
    await leave(c, near);
    assert.equal(left(c, soon), had - 1, 'the place is given up and the session is used');
  });

  test('used up, a pack pays; left in time and joined again, it pays again', async () => {
    await as(w.coach, 'PUT', '/api/calendar/prefs', { cancelNoticeHours: 0 });
    const id = await add({ name: 'One a week', prices: [{ every: 'month', pence: 2000 }], features: ['sessions'], credits: 1, creditsPer: 'week', creditTypes: [track] }), c = client();
    await put(c, { plan: id, interval: 'month' });
    const { package: pack } = await as(w.coach, 'POST', '/api/billing/packages', { name: 'Track five', sessions: 5, pricePence: 5000, types: [track] });
    const { clientPackage } = await as(w.coach, 'POST', `/api/billing/packages/${pack.id}/sell`, { clientId: c.id, invoice: false });
    const used = async () => { await w.settle(); return one('SELECT sessions_used n FROM client_packages WHERE id=?', clientPackage.id).n; };
    const [a, b] = [await klass(addDays(monday, 1)), await klass(addDays(monday, 2))];
    await enter(c, a);
    assert.equal(await used(), 0);
    assert.equal((await enter(c, b))[0], 200);
    assert.equal(await used(), 1);
    await leave(c, b);
    assert.equal(await used(), 0);
    await enter(c, b);
    assert.equal(await used(), 1);
  });

  test('a session can\'t be moved into a week that is full', async () => {
    const id = await add({ name: 'Rub', prices: [{ every: 'month', pence: 4000 }], features: ['sessions'], credits: 1, creditsPer: 'week', creditTypes: [massage] }), c = client();
    await put(c, { plan: id, interval: 'month' });
    const book = async on => as(c, 'POST', '/api/bookings', { start: await slot(massage, on), typeId: massage });
    const a = await book(addDays(monday, 1)), b = await book(addDays(monday, 8));
    const move = async (x, on) => said(c, 'POST', `/api/bookings/${x.id}/reschedule`, { start: await slot(massage, on) });
    assert.deepEqual(await move(b, addDays(monday, 2)), [409, 'No session credits left that week']);
    assert.equal((await move(a, addDays(monday, 3)))[0], 200, 'within its own week');
    assert.equal((await move(b, addDays(monday, 15)))[0], 200, 'into an empty one');
  });

  test('something else than the plan covers: the client is told what it covers, the coach can book it anyway', async () => {
    const id = await add({ name: 'Rubs only', prices: [{ every: 'month', pence: 4000 }], features: ['sessions'], credits: 4, creditTypes: [massage] }), c = client('Una Usual');
    await put(c, { plan: id, interval: 'month' });
    const start = await slot('inperson', addDays(monday, 4)), body = { clientId: c.id, start, typeId: 'inperson' };
    assert.deepEqual(await said(c, 'POST', '/api/bookings', body), [409, 'Your plan covers Sports massage. To book In person, ask JK first']);
    assert.equal((await said(c, 'POST', '/api/bookings', { ...body, anyway: true }))[0], 409, 'only the coach can');
    const r = await w.call('POST', '/api/bookings', { as: w.coach, body });
    assert.deepEqual([r.status, r.body.code, r.body.error], [409, 'not_covered', 'In person isn\'t in Una\'s plan, which covers Sports massage']);
    const before = left(c, monday), b = await as(w.coach, 'POST', '/api/bookings', { ...body, anyway: true });
    assert.deepEqual([b.usesCredit, left(c, monday)], [false, before]);
  });

  test('a new name for a session is on the ones to come, and never on the past', async () => {
    const c = client('Nia Named'), start = await slot(massage, addDays(monday, 5));
    const b = await as(w.coach, 'POST', '/api/bookings', { clientId: c.id, start, typeId: massage, anyway: true }), own = await klass(addDays(monday, 6)), auto = await klass(addDays(monday, 6), { title: 'Track group', start: londonToUtc(addDays(monday, 6), '21:00').toISOString() });
    const past = `b_past${++seq}`;
    w.db.prepare("INSERT INTO bookings (id, coach_id, client_id, kind, type_id, type_name, start, end, title, created_at) SELECT ?, coach_id, client_id, kind, type_id, type_name, '2026-01-05T09:00:00.000Z', '2026-01-05T09:45:00.000Z', title, created_at FROM bookings WHERE id=?").run(past, b.id);
    const row = id => { const x = one('SELECT type_name, title FROM bookings WHERE id=?', id); return [x.type_name, x.title]; }, was = row(past);
    await as(w.coach, 'PUT', `/api/coach/session-types/${massage}`, { name: 'Deep tissue' });
    await as(w.coach, 'PUT', `/api/coach/session-types/${track}`, { name: 'Speed group' });
    await as(w.coach, 'PUT', '/api/coach/session-types/inperson', { name: 'Coached hour' });
    assert.deepEqual([row(b.id)[0], row(b.id)[1].replace(/ with .*/, '')], ['Deep tissue', 'Deep tissue']);
    assert.deepEqual([row(own.id), row(auto.id)], [['Speed group', 'Hills'], ['Speed group', 'Speed group']]);
    assert.deepEqual(row(past), was);
    assert.equal(rows("SELECT id FROM bookings WHERE type_id='inperson' AND start>? AND type_name IS NOT 'Coached hour'", new Date().toISOString()).length, 0);
    await as(w.coach, 'PUT', '/api/coach/session-types/inperson', { name: 'In person' });
  });
});

describe('the public page is true', () => {
  const html = async () => (await w.call('GET', '/')).body.toString('utf8');
  let quiet;
  before(async () => { quiet = await makeWorld({ config: { stripe: { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' }, payments: true } }); });
  after(() => quiet.close());
  test('cards and renewing are only spoken of when something on sale does either', async () => {
    const read = async () => (await quiet.call('GET', '/')).body.toString('utf8'), send = (m, p, body) => quiet.ok(m, p, { as: quiet.coach, body });
    assert.match(await html(), /Pay by card/);
    assert.match(await read(), /Pay by card/);
    for (const { id } of (await send('GET', '/api/coach/plans')).plans) if (id !== 'none') await send('DELETE', `/api/coach/plans/${id}`);
    for (const p of (await send('GET', '/api/billing/packages')).packages) await send('PUT', `/api/billing/packages/${p.id}`, { listed: false });
    let page = await read();
    assert.doesNotMatch(page, /Pay by card|renew/i, 'nothing on sale');
    await send('POST', '/api/coach/plans', { name: 'As we go', features: ['programme'], prices: [{ every: 'adhoc', show: 'ask' }] });
    assert.doesNotMatch(await read(), /Pay by card/);
    await send('POST', '/api/coach/plans', { name: 'Block', features: ['programme'], prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }] });
    page = await read();
    assert.match(page, /Pay by card/);
  });

  test('prices side by side are set small enough for the widest digits, and no smaller than they need', async () => {
    const x = await makeWorld(), size = async pence => {
      for (const [i, id] of ['foundation', 'performance', 'elite'].entries()) await x.ok('PUT', `/api/coach/plans/${id}`, { as: x.coach, body: { prices: [{ every: 'month', pence: pence[i] }] } });
      return /class="load [^"]*\bm(\d)"/.exec((await x.call('GET', '/')).body.toString('utf8'))[1];
    };
    // home.css gives m4 2.4 ems, m5 3 and m7 4.02; "£240" is 2.67 wide, "£4,000" 3.74 (measured in a browser at 360 to 1536).
    try { assert.deepEqual([await size([5900, 9900, 14900]), await size([24000, 28800, 40800]), await size([40000, 6000, 8000]), await size([400000, 600000, 9900])], ['4', '5', '5', '7']); } finally { x.close(); }
  });

  test('a way of training is only priced by a plan whose sessions are that kind', async () => {
    const { types } = await quiet.ok('GET', '/api/session-types', { as: quiet.coach }), video = types.find(t => t.kind === 'video').id;
    await quiet.ok('POST', '/api/coach/plans', { as: quiet.coach, body: { name: 'Calls', features: ['sessions'], credits: 2, creditTypes: [video], prices: [{ every: 'month', pence: 3300 }] } });
    const { autoPrices } = await quiet.ok('GET', '/api/coach/site', { as: quiet.coach });
    assert.deepEqual([autoPrices.inperson, autoPrices.video], [null, '£33 a month, with Calls']);
  });
});

test('the first message a new client gets is the coach\'s own, or none', async () => {
  const { setUpClient } = await import('../auth.mjs');
  const first = () => { const c = client(); setUpClient(w.db, c.id, w.coach.id); return one("SELECT text FROM messages WHERE client_id=? AND from_role='coach'", c.id)?.text ?? null; };
  assert.equal(first(), 'Welcome. Tell me a bit about where you are now and what you want from this.');
  const set = welcomeMessage => as(w.coach, 'PATCH', '/api/coach/settings', { welcomeMessage });
  assert.equal((await set('  Hello, good to have you.  ')).welcomeMessage, 'Hello, good to have you.');
  assert.equal(first(), 'Hello, good to have you.');
  assert.equal((await set('')).welcomeMessage, '');
  assert.equal(first(), null);
});

test('a client on a plan only their coach has can\'t be moved to another coach and left with nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jk-assign-')), db = openStore(join(dir, 'jk.sqlite'));
  const person = (name, role, coachId = null, plan = 'none') => { const id = newId('u'); db.prepare('INSERT INTO users (id, name, email, role, coach_id, plan, created_at) VALUES (?,?,?,?,?,?,?)').run(id, name, `${name.toLowerCase()}@example.com`, role, coachId, plan, nowIso()); return id; };
  const one = person('One', 'coach'), two = person('Two', 'coach');
  db.prepare("INSERT INTO plan_settings (coach_id, plan, name, detail, pitch, monthly_pence, annual_pence, credits, features, updated_at) VALUES (?,'p_club','Club','','',4000,0,0,'[]',?)").run(one, nowIso());
  const cal = person('Cal', 'client', one, 'p_club'), dee = person('Dee', 'client', one, 'elite');
  const assign = who => spawnSync(process.execPath, [new URL('../admin.mjs', import.meta.url).pathname, 'assign', `${who}@example.com`, 'two@example.com'], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
  const no = assign('cal');
  assert.equal(no.status, 1);
  assert.match(no.stderr, /Cal is on Club, which Two doesn't have/);
  assert.equal(assign('dee').status, 0);
  assert.deepEqual([cal, dee].map(id => db.prepare('SELECT coach_id FROM users WHERE id=?').get(id).coach_id), [one, two]);
  db.close();
});
