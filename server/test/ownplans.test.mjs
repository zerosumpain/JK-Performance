/**
 * Nothing about the business is fixed: a coach's own plans, prices, session types, packs and the lists made from them
 * (docs/API.md "Plans" and "Session types"). Paying for them by card is in frequencies.test.mjs.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { credits } from '../bookings.mjs';
import { factCatalogue, runAction } from '../facts.mjs';
import { runRecurring } from '../features/billing.mjs';
import { recurringOn } from '../planterms.mjs';
import { DEFAULT_PLANS, nextPlanUp } from '../plans.mjs';
import { nowIso } from '../store.mjs';
import { addDays, londonDay, londonToUtc, mondayOf } from '../time.mjs';
import { makeWorld } from './helpers.mjs';

let w, other, seq = 0;
before(async () => {
  w = await makeWorld({ config: { gateServices: true } });
  other = await w.signIn('own-coach2', 'coach2@example.com', { givenName: 'Other', familyName: 'Coach' });
});
after(() => w.close());
// Every test starts from the first list.
afterEach(async () => { w.db.exec("UPDATE users SET plan='none'; DELETE FROM plan_terms"); await w.ok('POST', '/api/coach/plans/reset', { as: w.coach }); });

const one = (sql, ...a) => w.db.prepare(sql).get(...a);
const as = (who, method, path, body) => w.ok(method, path, { as: who, body });
const said = async (who, method, path, body) => { const r = await w.call(method, path, { as: who, body }); return [r.status, r.body.error]; };
const mine = () => as(w.coach, 'GET', '/api/coach/plans');
const add = async body => (await as(w.coach, 'POST', '/api/coach/plans', { features: ['programme'], prices: [{ every: 'month', pence: 5000 }], ...body })).added;
const put = (id, body) => as(w.coach, 'PUT', `/api/coach/plans/${id}`, body);
const client = (name = `Someone ${++seq}`, plan = 'none') => {
  const c = w.user(name, 'client', w.coach.id);
  w.db.prepare('UPDATE users SET plan=?, plan_since=? WHERE id=?').run(plan, nowIso(), c.id);
  return c;
};
const names = out => out.plans.map(p => p.name);

describe('plans', () => {
  test('a new one, with every kind of price, says itself in words everywhere', async () => {
    const quarter = await add({ name: 'Seasonal', detail: 'Three months at a time', prices: [{ every: 'year', pence: 60000 }, { every: 'quarter', pence: 16500 }], lines: ['A call at the start of each season', 'Kit advice'], features: ['programme', 'sessions'], credits: 2, creditsPer: 'week' });
    const block = await add({ name: 'Race block', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }], features: ['sessions'], credits: 10, creditsPer: 'plan' });
    const asYouGo = await add({ name: 'As you go', prices: [{ every: 'adhoc', show: 'from', pence: 4000 }], features: ['sessions'] });
    const list = await mine(), of = id => list.plans.find(p => p.id === id);
    assert.deepEqual(names(list).slice(-3), ['Seasonal', 'Race block', 'As you go'], 'new ones go last');
    assert.match(quarter, /^plan_/);
    assert.deepEqual(of(quarter).prices.map(p => [p.every, p.text, p.saving?.text ?? null]), [['quarter', '£165 every 3 months', null], ['year', '£600 a year', 'Saves £60 a year on paying every 3 months']]);
    assert.deepEqual([of(quarter).sessionsText, of(quarter).lines.length, of(quarter).monthlyPence, of(quarter).buyable], ['2 sessions a week', 2, 0, true]);
    assert.deepEqual([of(block).priceText, of(block).sessionsText, of(block).prices[0].monthlyPence], ['£240 for 12 weeks', '10 sessions in all', 0]);
    assert.deepEqual([of(asYouGo).priceText, of(asYouGo).buyable, of(asYouGo).prices[0].terms], ['From £40', false, of(asYouGo).prices[0].terms]);
    assert.ok(list.plans.every(p => p.plates >= 0 && p.plates <= 5));

    // App build 3000 knows only monthly and yearly: it is not sent what it would show at £0 or get wrong.
    const c = client(), old = await as(c, 'GET', '/api/plans');
    assert.deepEqual(old.plans.map(p => p.id), ['none', 'foundation', 'performance', 'elite', 'session']);
    assert.ok(old.plans.every(p => p.id === 'none' || p.sessionPence || (p.monthlyPence > 0 && p.annualPence > 0)));
    await put('foundation', { lines: ['A welcome call'], features: ['programme', 'sessions'], credits: 1, creditsPer: 'week' });
    const f = (await as(c, 'GET', '/api/plans')), lines = f.plans[1].features.map(id => f.features.find(x => x.id === id).title);
    assert.deepEqual([f.plans[1].credits, lines.slice(-2)], [0, ['1 session a week', 'A welcome call']], 'as lines it can already draw');
    await put('foundation', { lines: [], features: DEFAULT_PLANS[1].features, credits: 0, creditsPer: 'month' });
  });

  test('says no to what cannot be sold, in plain words', async () => {
    const no = async body => (await said(w.coach, 'POST', '/api/coach/plans', { name: 'Odd', features: ['programme'], prices: [{ every: 'month', pence: 5000 }], ...body }));
    assert.equal((await no({ prices: [] }))[1], 'Give the plan a price, or say you charge as you go');
    assert.equal((await no({ prices: [{ every: 'month', pence: 5000 }, { every: 'month', pence: 6000 }] }))[1], 'A plan can have one price of each kind');
    assert.equal((await no({ prices: [{ every: 'month', pence: 5000 }, { every: 'adhoc', show: 'ask' }] }))[1], 'A plan you charge for as you go has no other price');
    assert.equal((await no({ prices: [{ every: 'fortnight', pence: 5000 }] }))[0], 400);
    assert.equal((await no({ prices: [{ every: 'month', pence: 29 }] }))[0], 400, 'under what a card can take');
    assert.equal((await no({ prices: [{ every: 'once', pence: 5000 }] }))[0], 400, 'how long does it last?');
    assert.equal((await no({ prices: [{ every: 'once', pence: 5000, lasts: { count: 0, unit: 'week' } }] }))[0], 400);
    assert.match((await no({ features: ['sessions'], credits: 5, creditsPer: 'plan' }))[1], /need a plan that ends/);
    assert.equal((await no({ features: [], lines: [] }))[1], 'Say what the plan includes: tick something or write a line of your own');
    assert.equal((await no({ lines: Array(9).fill('x') }))[0], 400);
    assert.deepEqual(await no({ name: 'elite' }), [409, 'You already have a plan called elite']);
    assert.equal((await no({ pricing: 'perSession' }))[0], 409);
    assert.equal((await said(w.client, 'POST', '/api/coach/plans', { name: 'Mine' }))[0], 403);
    assert.equal((await mine()).plans.length, 5);
  });

  test('renamed, everything says the new name; a saved group and an old link still work once it has gone', async () => {
    const id = await add({ name: 'Bronze' }), c = client('Bea Smith', id);
    w.db.prepare('INSERT INTO membership_events (user_id, plan, at) VALUES (?,?,?)').run(c.id, id, nowIso());
    await put(id, { name: 'Copper' });
    const me = await as(c, 'GET', '/api/me'), said1 = JSON.stringify([await as(w.coach, 'GET', `/api/coach/clients/${c.id}`), await as(w.coach, 'GET', '/api/search?q=Bea'), await as(w.coach, 'GET', `/api/coach/clients/${c.id}/timeline`)]);
    assert.equal(me.membership.planName, 'Copper');
    assert.match(said1, /Copper/);
    assert.doesNotMatch(said1, /Bronze"|Plan: Bronze/);
    const rules = { match: 'all', rules: [{ fact: 'core.plan', op: 'eq', value: id }] };
    const { segment } = await as(w.coach, 'POST', '/api/segments', { name: 'On Copper', rules });
    assert.equal((await as(w.coach, 'POST', '/api/segments/preview', { rules })).count, 1);

    // Someone is on it, so it can't go; the answer says who and what to do instead.
    const r = await w.call('DELETE', `/api/coach/plans/${id}`, { as: w.coach });
    assert.deepEqual([r.status, r.body.clients, r.body.error], [409, [{ id: c.id, name: 'Bea Smith' }], 'Bea Smith is on Copper. Stop selling it instead: they keep it, and nobody new can join.']);
    assert.deepEqual((await mine()).plans.filter(p => p.id === id).map(p => [p.inUse, p.canDelete]), [[1, false]]);
    await put(id, { listed: false });
    assert.equal((await as(c, 'GET', '/api/me')).membership.planName, 'Copper', 'they keep it');

    w.db.prepare("UPDATE users SET plan='none' WHERE id=?").run(c.id);
    await as(w.coach, 'DELETE', `/api/coach/plans/${id}`);
    assert.equal((await mine()).plans.some(p => p.id === id), false);
    assert.equal((await as(w.coach, 'POST', '/api/segments/preview', { rules })).count, 0);
    assert.equal((await as(w.coach, 'PUT', `/api/segments/${segment.id}`, { name: 'Was on Copper', rules })).segment?.name ?? 'Was on Copper', 'Was on Copper');
    const options = factCatalogue(w.db, w.coach.id).find(f => f.id === 'core.plan').options;
    assert.deepEqual(options.at(-1), { value: id, label: 'Copper (deleted)', gone: true });
    assert.match(JSON.stringify(await as(w.coach, 'GET', `/api/coach/clients/${c.id}/timeline`)), /Copper/, 'history keeps its name');
    assert.deepEqual(await said(w.coach, 'PUT', `/api/coach/plans/${id}`, { name: 'Back' }), [404, 'Not found']);
    assert.equal((await add({ name: 'Copper' })) === id, false, 'a name can come back, an id never does');
    await as(w.coach, 'DELETE', `/api/coach/plans/${(await mine()).plans.find(p => p.name === 'Copper').id}`);
    for (const q of [`interest=plan:${id}`, `interest=plan:${id}&term=quarter`, 'interest=plan:nonsense&term=nonsense', 'interest=pack:gone']) {
      const page = await w.call('GET', `/enquire/train-with-jk?${q}`);
      assert.equal(page.status, 200, q);
      assert.doesNotMatch(page.body.toString(), /Copper|undefined|£0|value="plan:[^"]*" checked/, q);
    }
  });

  test('order and the plan above come from the list, and the plates from what a plan holds, never from ids', async () => {
    const gold = await add({ name: 'Gold', prices: [{ every: 'week', pence: 5000 }] });
    let list = await mine();
    const ids = list.plans.map(p => p.id), next = id => nextPlanUp(w.db, w.coach.id, id)?.name ?? null;
    assert.equal(next('elite'), 'Gold', '£50 a week is £216.67 a month, over £149');
    assert.equal(next(gold), null);
    const turned = ['none', gold, 'session', 'elite', 'foundation', 'performance'];
    list = await as(w.coach, 'PUT', '/api/coach/plans/order', { ids: turned });
    assert.deepEqual(list.plans.map(p => [p.id, p.plates]), [['none', 0], [gold, 1], ['session', 1], ['elite', 3], ['foundation', 1], ['performance', 2]]);
    assert.deepEqual((await as(client(), 'GET', '/api/plans')).plans.map(p => p.id), turned.filter(id => id !== gold));
    assert.equal((await said(w.coach, 'PUT', '/api/coach/plans/order', { ids: ids.slice(1) }))[0], 409);
    assert.equal((await said(w.coach, 'PUT', '/api/coach/plans/order', { ids: [...ids.slice(0, 5), 'foundation'] }))[0], 409);
    assert.deepEqual((await as(other, 'GET', '/api/coach/plans')).plans.map(p => p.id), DEFAULT_PLANS.map(p => p.id), 'another coach has their own');
    assert.equal((await said(other, 'DELETE', `/api/coach/plans/${gold}`))[0], 404);
  });

  test('up to 12 and the free one; first plans can go too; starting again strands nobody', async () => {
    const c = client('Kit Keeps'), added = [];
    for (let i = 0; i < 8; i++) added.push(await add({ name: `Plan ${i}` }));
    const full = await mine();
    assert.deepEqual([full.plans.length, full.canAdd], [13, false]);
    assert.equal(full.plans.at(-1).plates, 1, 'last of twelve, and it still holds one thing');
    const most = await as(w.coach, 'PUT', `/api/coach/plans/${added[0]}`, { features: full.features.map(f => f.id), credits: 1, lines: Array.from({ length: 8 }, (_, i) => `Line ${i}`) });
    assert.equal(most.plans.find(p => p.id === added[0]).plates, 5);
    assert.equal((await said(w.coach, 'POST', '/api/coach/plans', { name: 'One more', features: ['programme'], prices: [{ every: 'month', pence: 100 }] }))[0], 409);
    w.db.prepare('UPDATE users SET plan=? WHERE id=?').run(added[0], c.id);
    for (const id of ['foundation', 'performance', 'elite', 'session']) await as(w.coach, 'DELETE', `/api/coach/plans/${id}`);
    assert.equal((await said(w.coach, 'DELETE', '/api/coach/plans/none'))[0], 409);
    assert.equal((await mine()).canAddPerSession, true);
    assert.equal((await as(w.coach, 'POST', '/api/coach/plans', { pricing: 'perSession', name: 'By the session', sessionPence: 5000 })).added, 'session');
    assert.equal((await mine()).plans.at(-1).name, 'By the session');

    const again = await as(w.coach, 'POST', '/api/coach/plans/reset');
    assert.deepEqual(again.plans.map(p => [p.id, p.listed]), [...DEFAULT_PLANS.map(p => [p.id, true]), [added[0], false]]);
    assert.equal((await as(c, 'GET', '/api/me')).membership.planName, 'Plan 0');
  });
});

describe('money', () => {
  test('what comes in a month, summed by hand, at the prices of the day', () => {
    // On a coach of their own, so only these count.
    const coach = w.user('Sums Coach', 'coach'), at = (day, plan, prices, session = null) => w.db.prepare('INSERT INTO plan_price_events (coach_id, plan, monthly_pence, annual_pence, session_pence, prices, at) VALUES (?,?,0,0,?,?,?)').run(coach.id, plan, session, JSON.stringify(prices), londonToUtc(day).toISOString());
    at('2026-01-01', 'p_week', [{ every: 'week', pence: 1500 }]);
    at('2026-01-01', 'p_q', [{ every: 'quarter', pence: 16500 }, { every: 'year', pence: 60000 }]);
    at('2026-01-01', 'p_once', [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }]);
    at('2026-01-01', 'p_go', [{ every: 'adhoc', show: 'from', pence: 4000 }]);
    at('2026-06-01', 'p_q', [{ every: 'quarter', pence: 18000 }]);
    const people = ['p_week', 'p_q', 'p_once', 'p_go', 'none'].map((p, i) => [`nobody${i}`, p]);
    // £15 × 52 ÷ 12 = £65; £165 ÷ 3 = £55, then £180 ÷ 3 = £60; one payment and as you go: nothing that repeats.
    assert.equal(recurringOn(w.db, coach.id, '2026-05-31', people), 6500 + 5500);
    assert.equal(recurringOn(w.db, coach.id, '2026-06-01', people), 6500 + 6000);
    assert.equal(recurringOn(w.db, coach.id, '2026-06-01', [['nobody', 'performance']]), 9900, 'a first plan never touched');
  });

  test('without card payments a client can try any plan: the price they chose, the day it renews or ends', async () => {
    const q = await add({ name: 'Seasons', prices: [{ every: 'quarter', pence: 15000 }, { every: 'year', pence: 50000 }] }), once = await add({ name: 'Block', prices: [{ every: 'once', pence: 9000, lasts: { count: 1, unit: 'month' } }] }), c = client();
    const join = (plan, interval) => as(c, 'POST', '/api/me/membership', { plan, interval });
    let m = (await join(q, 'year')).membership;
    assert.deepEqual([m.planName, m.price.text, m.endsOn], ['Seasons', '£500 a year', null]);
    assert.equal(m.price.direct, true, 'not paid by card, so nobody can say it has been');
    assert.equal(m.renewsOn, null, 'nothing is charged by itself, so there is no next charge');
    m = (await join(once)).membership;
    assert.deepEqual([m.price.text, m.renewsOn, m.endsOn > londonDay()], ['£90 for 1 month', null, true]);
    m = (await join('none')).membership;
    assert.deepEqual([m.price, m.renewsOn, m.endsOn], [null, null, null]);
    assert.equal((await said(c, 'POST', '/api/me/membership', { plan: q, interval: 'week' }))[0], 400);
  });

  test('a repeat invoice of any frequency, and the month\'s plan at the price they pay', async () => {
    const c = client('Rae Repeat'), now = new Date(), today = londonDay(now), start = '2027-01-31';
    const want = { week: '2027-02-07', twoWeeks: '2027-02-14', fourWeeks: '2027-02-28', month: '2027-02-28', quarter: '2027-04-30', halfYear: '2027-07-31', year: '2028-01-31' };
    for (const [every, next] of Object.entries(want)) {
      const { schedule } = await as(w.coach, 'POST', '/api/billing/schedules', { clientId: c.id, label: every, amountPence: 10000, interval: every, nextOn: start });
      assert.equal(schedule.text, { week: '£100 a week', twoWeeks: '£100 every 2 weeks', fourWeeks: '£100 every 4 weeks', month: '£100 a month', quarter: '£100 every 3 months', halfYear: '£100 every 6 months', year: '£100 a year' }[every]);
      assert.equal(runRecurring(w.db, w.config, londonToUtc(start, '09:00')), 1);
      assert.equal(one('SELECT next_on FROM billing_schedules WHERE id=?', schedule.id).next_on, next, every);
      await as(w.coach, 'DELETE', `/api/billing/schedules/${schedule.id}`);
    }
    for (const every of ['once', 'adhoc', 'day']) assert.equal((await said(w.coach, 'POST', '/api/billing/schedules', { clientId: c.id, label: 'x', amountPence: 100, interval: every, nextOn: today }))[0], 400);

    const q = await add({ name: 'Seasons', prices: [{ every: 'quarter', pence: 15000 }] }), go = await add({ name: 'Go', prices: [{ every: 'adhoc', show: 'ask' }] });
    const bill = plan => { const x = client('Ina Voice', plan); const out = () => runAction(w.db, w.config, 'invoice.create', { coachId: w.coach.id, client: one('SELECT * FROM users WHERE id=?', x.id), params: { preset: 'planMonth', issue: 'no' }, now }); return [out, x]; };
    const [run, ina] = bill(q);
    run();
    assert.equal(one('SELECT total_pence FROM invoices WHERE client_id=?', ina.id).total_pence, 15000);
    run();
    assert.equal(one('SELECT COUNT(*) n FROM invoices WHERE client_id=?', ina.id).n, 1, 'three months are paid for once');
    const [none, greg] = bill(go);
    none();
    assert.equal(one('SELECT COUNT(*) n FROM invoices WHERE client_id=?', greg.id).n, 0, 'as you go has no amount to bill');
  });
});

describe('session types', () => {
  const types = (who = w.coach) => as(who, 'GET', '/api/session-types');
  const addType = async body => (await as(w.coach, 'POST', '/api/coach/session-types', body)).added;
  let massage, assess, track;
  before(async () => {
    massage = await addType({ name: 'Sports massage', kind: 'inperson', minutes: 45, place: 'The clinic', pricePence: 5000, description: 'Hands on.' });
    assess = await addType({ name: 'Assessment', kind: 'inperson', minutes: 90 });
    track = await addType({ name: 'Track group', kind: 'group', minutes: 75, place: 'The track' });
    // Every day, so the days these run on make no difference: massage early, assessments late, the usual hour between.
    await as(w.coach, 'PUT', '/api/availability', { rules: [1, 2, 3, 4, 5, 6, 7].flatMap(weekday => [{ weekday, start: '07:00', end: '10:00', typeId: massage }, { weekday, start: '11:00', end: '15:00', kind: 'inperson' }, { weekday, start: '16:00', end: '19:00', typeId: assess }]) });
  });
  const slots = async (who, q) => (await as(who, 'GET', `/api/slots?from=${addDays(londonDay(), 3)}&to=${addDays(londonDay(), 3)}&${q}`)).slots;

  test('JK\'s own words, length and place, all the way to the diary; a new name on what is to come, never on the past', async () => {
    assert.deepEqual((await types()).types.map(t => [t.name, t.kindLabel, t.minutes, t.priceText, t.standard, t.canDelete]), [
      ['In person', 'In person', 60, null, true, false], ['Video call', 'By video', 60, null, true, false], ['Group class', 'In a group', 60, null, true, false],
      ['Sports massage', 'In person', 45, '£50', false, true], ['Assessment', 'In person', 90, null, false, true], ['Track group', 'In a group', 75, null, false, true]]);
    const go = await add({ name: 'Go', prices: [{ every: 'adhoc', show: 'session', pence: 4500 }], features: ['sessions'] }), c = client('Tia Types', go);
    const s = await slots(c, `typeId=${massage}`);
    assert.deepEqual([s.length, s[0].typeName, s[0].location, (Date.parse(s[0].end) - Date.parse(s[0].start)) / 60000], [4, 'Sports massage', 'The clinic', 45]);
    assert.equal((await slots(c, 'kind=inperson')).every(x => x.typeId === 'inperson'), true, 'an app that knows only kinds is offered the usual ones');
    assert.equal((await slots(c, '')).length, 4 + 4 + 2);
    const b = await as(c, 'POST', '/api/bookings', { start: s[0].start, typeId: massage });
    assert.deepEqual([b.typeId, b.typeName, b.kind, b.usesCredit], [massage, 'Sports massage', 'inperson', false]);
    const klass = await as(w.coach, 'POST', '/api/classes', { title: 'Hills', start: londonToUtc(addDays(londonDay(), 3), '20:00').toISOString(), typeId: track, capacity: 6 });
    assert.deepEqual([klass.typeName, klass.location, (Date.parse(klass.end) - Date.parse(klass.start)) / 60000], ['Track group', 'The track', 75]);

    await w.settle();
    // The phone's calendar, the reminder, the search and the client's page all call it what JK does.
    assert.ok(w.pushes.every(p => !/In person ·/.test(p.aps?.alert?.body ?? '')));
    const where = JSON.stringify([await as(w.coach, 'GET', `/api/coach/clients/${c.id}/timeline`), await as(w.coach, 'GET', `/api/coach/clients/${c.id}`), await as(w.coach, 'GET', '/api/automations/catalogue')]);
    assert.ok(where.split('Sports massage').length > 2, 'timeline and the lists an automation picks from');
    await as(w.coach, 'PUT', `/api/coach/session-types/${massage}`, { name: 'Deep tissue', minutes: 40 });
    assert.equal((await slots(c, `typeId=${massage}`))[0].typeName, 'Deep tissue');
    assert.equal((await slots(c, `typeId=${massage}`)).length, 4, '40 minutes now, four in three hours');
    assert.equal((await as(c, 'GET', '/api/bookings')).bookings.find(x => x.id === b.id).typeName, 'Deep tissue', 'the one still to come');
    const [status, why] = await said(w.coach, 'DELETE', `/api/coach/session-types/${massage}`);
    assert.deepEqual([status, why], [409, 'Deep tissue is used by sessions in your calendar. Switch it off instead: what is booked stays, and nobody can book a new one.']);
    await as(w.coach, 'PUT', `/api/coach/session-types/${massage}`, { active: false });
    assert.equal((await types(c)).types.some(t => t.id === massage), false);
    assert.deepEqual([(await said(c, 'GET', `/api/slots?typeId=${massage}`))[0], (await said(c, 'POST', '/api/bookings', { start: s[1].start, typeId: massage }))[1]], [409, 'Deep tissue can\'t be booked at the moment']);
    assert.equal((await as(c, 'GET', '/api/bookings')).bookings.length > 0, true);
    await as(w.coach, 'PUT', `/api/coach/session-types/${massage}`, { active: true, name: 'Sports massage', minutes: 45 });
    await as(c, 'DELETE', `/api/bookings/${b.id}`);
  });

  test('order, names once each, the first three stay, and another coach has their own', async () => {
    const ids = (await types()).types.map(t => t.id).reverse();
    assert.deepEqual((await as(w.coach, 'PUT', '/api/coach/session-types/order', { ids })).types.map(t => t.id), ids);
    await as(w.coach, 'PUT', '/api/coach/session-types/order', { ids: ids.reverse() });
    assert.equal((await said(w.coach, 'POST', '/api/coach/session-types', { name: 'sports MASSAGE', kind: 'video' }))[0], 409);
    assert.equal((await said(w.coach, 'DELETE', '/api/coach/session-types/video'))[0], 409);
    assert.equal((await said(other, 'PUT', `/api/coach/session-types/${massage}`, { name: 'Theirs' }))[0], 404);
    assert.equal((await types(other)).types.length, 3);
    const gone = await addType({ name: 'Never used', kind: 'video' });
    assert.equal((await as(w.coach, 'DELETE', `/api/coach/session-types/${gone}`)).types.some(t => t.id === gone), false);
  });

  test('a pack and a plan count for the types JK says', async () => {
    const { package: pk } = await as(w.coach, 'POST', '/api/billing/packages', { name: 'Massage five', sessions: 5, pricePence: 22000, types: [massage, assess], listed: true });
    assert.deepEqual([pk.countsFor, pk.types.map(t => t.name), pk.bookingKind], ['(Sports massage or Assessment)', ['Sports massage', 'Assessment'], 'inperson']);
    const c = client('Pam Pack');
    assert.deepEqual((await as(c, 'GET', '/api/packages')).packages.find(p => p.id === pk.id).countsFor, '(Sports massage or Assessment)');
    const shown = async q => (await as(c, 'GET', `/api/packages${q}`)).packages.find(p => p.id === pk.id).description;
    assert.deepEqual([await shown(''), await shown('?v=2')], ['Only for Sports massage or Assessment.', ''], 'an app that knows only kinds is told in words');
    const s = await slots(w.coach, `typeId=${massage}`), hour = await slots(w.coach, 'kind=inperson'), book = (start, typeId) => said(c, 'POST', '/api/bookings', { start, typeId });
    assert.equal((await book(s[0].start, massage))[0], 403, 'nothing bought yet');
    const { clientPackage } = await as(w.coach, 'POST', `/api/billing/packages/${pk.id}/sell`, { clientId: c.id, invoice: false });
    assert.equal((await book(hour[0].start, 'inperson'))[0], 409, 'not one of the two');
    assert.equal((await book(s[0].start, massage))[0], 200);
    await w.settle();
    assert.equal(one('SELECT sessions_used FROM client_packages WHERE id=?', clientPackage.id).sessions_used, 1);

    // A plan's sessions, for one type, by the week: two this week, none of anything else, and two again the next.
    const id = await add({ name: 'Weekly rub', features: ['sessions'], credits: 2, creditsPer: 'week', creditTypes: [massage] }), d = client('Wes Weekly', id);
    assert.deepEqual((await mine()).plans.find(p => p.id === id).sessionTypes, [{ id: massage, name: 'Sports massage' }]);
    const monday = addDays(mondayOf(londonDay()), 7), day = async on => (await as(d, 'GET', `/api/slots?from=${on}&to=${on}&typeId=${massage}`)).slots.filter(x => x.open);
    const take = async on => said(d, 'POST', '/api/bookings', { start: (await day(on))[0].start, typeId: massage });
    assert.deepEqual([(await take(addDays(monday, 1)))[0], (await take(addDays(monday, 2)))[0]], [200, 200]);
    assert.deepEqual(await take(addDays(monday, 3)), [409, 'No session credits left that week']);
    assert.equal((await take(addDays(monday, 8)))[0], 200);
    assert.deepEqual([credits(w.db, one('SELECT * FROM users WHERE id=?', d.id), monday).creditsLeft, credits(w.db, one('SELECT * FROM users WHERE id=?', d.id), addDays(monday, 7)).creditsLeft, credits(w.db, one('SELECT * FROM users WHERE id=?', d.id), monday).creditsResetOn], [0, 1, addDays(monday, 7)]);
    const usual = (await as(d, 'GET', `/api/slots?from=${addDays(monday, 9)}&to=${addDays(monday, 9)}&kind=inperson`)).slots[0];
    assert.equal((await said(d, 'POST', '/api/bookings', { start: usual.start, typeId: 'inperson' }))[1], 'Your plan covers Sports massage. To book In person, ask JK first');
    assert.match((await said(w.coach, 'DELETE', `/api/coach/session-types/${massage}`))[1], /a plan/);
  });
});

test('programmes: any name, length and days; a year of every day fits; one that is deleted leaves what it gave', async () => {
  const workouts = Array.from({ length: 364 }, (_, i) => ({ dayOffset: i, title: `Day ${i + 1}`, items: [] }));
  const p = await as(w.coach, 'POST', '/api/programs', { name: 'A year of it', detail: '', daysPerWeek: 7, weeks: 52, workouts }), c = client('Yan Year');
  assert.deepEqual(await as(w.coach, 'POST', `/api/programs/${p.id}/assign`, { clientId: c.id, startDate: londonDay() }), { created: 364 });
  await as(w.coach, 'PUT', `/api/programs/${p.id}`, { ...p, name: 'Every single day', workouts: workouts.slice(0, 1) });
  const has = async name => JSON.stringify([await as(w.coach, 'GET', '/api/programs'), await as(w.coach, 'GET', '/api/search?q=every%20single'), await as(w.coach, 'GET', '/api/automations/catalogue')]).split(name).length - 1;
  assert.ok(await has('Every single day') >= 3);
  assert.equal(await has('A year of it'), 0);
  await as(w.coach, 'DELETE', `/api/programs/${p.id}`);
  assert.equal(await has('Every single day'), 0);
  assert.equal(one('SELECT COUNT(*) n FROM workouts WHERE client_id=?', c.id).n, 364);
  assert.equal(runAction(w.db, w.config, 'program.assign', { coachId: w.coach.id, client: one('SELECT * FROM users WHERE id=?', c.id), params: { programId: p.id }, now: new Date() }), 'Skipped: that programme has been deleted');
});
