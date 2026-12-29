/**
 * Every way of paying, on the practice Stripe (fakestripe.mjs): each frequency started, renewed, changed, failed, cancelled and
 * ended; the plan with one payment that ends by itself; and the plan with no set charge. The sums are worked by hand.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { addMonths, endOf, FREQUENCIES, fromStripe, monthlyOf, nextBillingDay, priceOut, priceText, savingOf, stripeRecurring, worthAMonth } from '../prices.mjs';
import { runPlanTerms } from '../payments.mjs';
import { signPayload } from '../stripe.mjs';
import { addDays, londonDay } from '../time.mjs';
import { fakeStripe } from './fakestripe.mjs';
import { makeWorld } from './helpers.mjs';

const SECRET = 'whsec_test_secret_for_the_suite';
let w, stripe, seq = 0;
before(async () => {
  stripe = fakeStripe();
  w = await makeWorld({ config: { stripe: { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' }, payments: true } });
  w.onFetch((url, init) => stripe.fetch(url, init));
});
after(() => w.close());

const one = (sql, ...a) => w.db.prepare(sql).get(...a), rows = (sql, ...a) => w.db.prepare(sql).all(...a);
const newClient = (name = `Payer ${++seq}`) => w.user(name, 'client', w.coach.id);
const plans = (method, path, body) => w.ok(method, `/api/coach/plans${path}`, { as: w.coach, body });
const add = async body => (await plans('POST', '', { features: ['programme', 'messaging'], ...body })).added;
const me = async c => (await w.ok('GET', '/api/me', { as: c })).membership;
const checkout = (c, plan, interval, platform = 'web') => w.call('POST', '/api/me/checkout', { as: c, body: { plan, interval, platform } });
const change = (c, body) => w.call('POST', '/api/me/subscription', { as: c, body });
async function deliver(type, object, id = `evt_f${++seq}`) {
  const raw = JSON.stringify({ id, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
  const r = await w.call('POST', '/api/stripe/webhook', { raw, headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(SECRET, raw) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await w.settle();
}
/** Through Checkout, as Stripe does it: the subscription at the price that was sent, and its first invoice paid. */
async function join(c, plan, interval) {
  const r = await checkout(c, plan, interval);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sent = stripe.last('POST', '/checkout/sessions').params, price = stripe.prices.get(sent['line_items[0][price]']), start = Math.floor(Date.now() / 1000);
  const sub = stripe.subscribe({ customer: sent.customer, priceId: price.id, periodEnd: stripe.periodEnd(price, start), metadata: { userId: c.id, coachId: w.coach.id, plan, interval } });
  await deliver('checkout.session.completed', { id: `cs_${++seq}`, mode: 'subscription', subscription: sub.id, customer: sent.customer, metadata: { userId: c.id } });
  await bill(sub, start);
  return { sub, price, start };
}
async function bill(sub, start, type = 'invoice.paid') {
  const price = stripe.subs.get(sub.id).items.data[0].price, id = `in_f${++seq}`, end = stripe.periodEnd(price, start);
  stripe.invoices.set(id, { id, customer: sub.customer, subscription: sub.id, amount_paid: type === 'invoice.paid' ? price.unit_amount : 0, amount_due: price.unit_amount, payment_intent: `pi_${id}`,
    lines: { data: [{ proration: false, amount: price.unit_amount, period: { start, end } }] } });
  await deliver(type, { id });
  return end;
}
/** A one-payment plan paid for: what Checkout was sent comes back in the completed event. */
async function payOnce(c, plan, { id = `cs_once_${++seq}`, paid = 'paid' } = {}) {
  const r = await checkout(c, plan, 'once');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sent = stripe.last('POST', '/checkout/sessions').params, metadata = Object.fromEntries(Object.entries(sent).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
  const session = { id, mode: sent.mode, customer: sent.customer, metadata, payment_status: paid, amount_total: Number(metadata.pence) - Number(metadata.cutPence ?? 0), payment_intent: `pi_${id}` };
  await deliver('checkout.session.completed', session);
  return { sent, session };
}
const day = unix => londonDay(new Date(unix * 1000));
const long = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

describe('the one place that knows a price', () => {
  test('money a month, worked by hand', () => {
    assert.deepEqual(FREQUENCIES.map(f => [f.id, monthlyOf(12000, f.id)]), [
      ['week', 52000], ['twoWeeks', 26000], ['fourWeeks', 13000], ['month', 12000], ['quarter', 4000], ['halfYear', 2000], ['year', 1000], ['once', 0], ['adhoc', 0]]);
    assert.equal(monthlyOf(1000, 'week'), 4333, '£10 × 52 ÷ 12 = £43.33');
    assert.equal(worthAMonth({ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }), 8667, '£240 over 12 weeks (2.769 months)');
    assert.equal(worthAMonth({ every: 'once', pence: 24000, lasts: { count: 3, unit: 'month' } }), 8000);
  });

  test('words', () => {
    const p = (every, pence, rest) => ({ every, pence, ...rest }), said = x => priceText(x);
    assert.deepEqual([p('week', 1500), p('twoWeeks', 2900), p('fourWeeks', 5550), p('month', 5900), p('quarter', 16500), p('halfYear', 30000), p('year', 60200),
      p('once', 24000, { lasts: { count: 12, unit: 'week' } }), p('once', 9000, { lasts: { count: 1, unit: 'month' } }), p('adhoc', 4000, { show: 'from' }), p('adhoc', 4500, { show: 'session' }), p('adhoc', null, { show: 'ask' })].map(said),
    ['£15 a week', '£29 every 2 weeks', '£55.50 every 4 weeks', '£59 a month', '£165 every 3 months', '£300 every 6 months', '£602 a year', '£240 for 12 weeks', '£90 for 1 month', 'From £40', '£45 a session', 'Enquire']);
    // What is charged, how often and how to stop, before anyone pays.
    for (const f of FREQUENCIES.filter(x => x.stripe)) assert.match(priceOut({ every: f.id, pence: 1000 }).terms, new RegExp(`^£10 is taken today and then ${f.each}, until you cancel\\. You can cancel at any time`));
    assert.equal(priceOut({ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }).terms, 'One payment of £240. It lasts 12 weeks and then ends by itself. Nothing else is taken.');
  });

  test('a saving is only said when it is one', () => {
    const month = { every: 'month', pence: 5900 }, year = { every: 'year', pence: 60200 }, quarter = { every: 'quarter', pence: 17700 };
    assert.deepEqual(savingOf(year, [month, year]), { pence: 10600, pct: 15, text: 'Saves £106 a year on paying monthly' }, '12 × £59 = £708, less £602');
    assert.equal(savingOf(quarter, [month, quarter]), null, '3 × £59 is £177: the same');
    assert.equal(savingOf({ every: 'quarter', pence: 18000 }, [month]), null, 'dearer');
    assert.equal(savingOf(month, [month, year]), null);
    assert.equal(savingOf({ every: 'once', pence: 100, lasts: { count: 1, unit: 'month' } }, [month]), null);
  });

  test('days: months are clamped and come back, weeks are whole', () => {
    assert.equal(nextBillingDay('2027-01-31', 'quarter', 31), '2027-04-30');
    assert.equal(nextBillingDay('2027-04-30', 'quarter', 31), '2027-07-31');
    assert.equal(nextBillingDay('2028-02-29', 'year', 29), '2029-02-28');
    assert.equal(nextBillingDay('2026-12-28', 'twoWeeks'), '2027-01-11');
    assert.equal(addMonths('2026-08-31', 6), '2027-02-28');
    assert.equal(endOf('2026-12-28', { count: 12, unit: 'week' }), '2027-03-22');
    assert.equal(endOf('2026-12-28', { count: 3, unit: 'month' }), '2027-03-28');
    for (const f of FREQUENCIES.filter(x => x.stripe)) assert.equal(fromStripe(stripeRecurring(f.id)), f.id);
    assert.equal(fromStripe({ interval: 'month' }), 'month', 'a price from before there were counts');
    assert.equal(fromStripe({ interval: 'day', interval_count: 1 }), null);
  });
});

describe('every frequency', () => {
  const EXPECT = { week: ['week', '1'], twoWeeks: ['week', '2'], fourWeeks: ['week', '4'], month: ['month', '1'], quarter: ['month', '3'], halfYear: ['month', '6'], year: ['year', '1'] };
  for (const [every, [interval, count]] of Object.entries(EXPECT)) {
    test(`${every}: start, renew, fail, change, cancel, keep, end`, async () => {
      const other = every === 'month' ? 'week' : 'month';
      const id = await add({ name: `Plan ${every}`, prices: [{ every, pence: 16500 }, { every: other, pence: 7000 }] }), c = newClient();
      const before = (await w.ok('GET', '/api/coach/business', { as: w.coach })).mrrPence;
      const { sub, start } = await join(c, id, every), p = stripe.last('POST', '/prices').params;
      assert.deepEqual([p['recurring[interval]'], p['recurring[interval_count]'], p.unit_amount, p.lookup_key], [interval, count, '16500', `jk_${w.coach.id}_${id}_${every}_16500`]);
      assert.equal(stripe.last('POST', '/checkout/sessions').params.mode, 'subscription');
      let m = await me(c);
      assert.deepEqual([m.plan, m.subscription.interval, m.price.text, m.renewsOn, m.endsOn], [id, every, priceText({ every, pence: 16500 }), day(sub.current_period_end), null]);

      // The business figures count it as money a month, at the price they joined on.
      const mrr = async () => (await w.ok('GET', '/api/coach/business', { as: w.coach })).mrrPence - before;
      assert.equal(await mrr(), monthlyOf(16500, every));
      await plans('PUT', `/${id}`, { prices: [{ every, pence: 20000 }, { every: other, pence: 7000 }] });
      assert.equal(await mrr(), monthlyOf(16500, every), 'a new price is for new subscriptions');
      assert.equal((await me(c)).price.pence, 16500);
      assert.equal((await me(c)).price.direct, false, 'paid by card');
      await plans('PUT', `/${id}`, { prices: [{ every, pence: 16500 }, { every: other, pence: 7000 }] });

      // Renewed: the period moves on and the money is in the ledger, with the days it covers.
      const next = stripe.periodEnd(sub.items.data[0].price, start);
      Object.assign(stripe.subs.get(sub.id), { current_period_end: await bill(sub, next) });
      await deliver('customer.subscription.updated', { id: sub.id });
      assert.equal((await me(c)).renewsOn, day(stripe.periodEnd(sub.items.data[0].price, next)));
      const lines = rows("SELECT l.description, i.total_pence, i.status FROM invoices i JOIN invoice_lines l ON l.invoice_id=i.id WHERE i.client_id=? AND i.source='stripe' ORDER BY i.rowid", c.id);
      assert.deepEqual(lines.map(l => [l.description, l.total_pence, l.status]), [
        [`Plan ${every} membership, ${long(day(start))} – ${long(day(next))}`, 16500, 'paid'], [`Plan ${every} membership, ${long(day(next))} – ${long(day(stripe.periodEnd(sub.items.data[0].price, next)))}`, 16500, 'paid']]);
      assert.equal((await w.ok('GET', `/api/coach/clients/${c.id}/billing`, { as: w.coach })).ltvPence, 33000);

      // A failed payment keeps the plan while Stripe tries again; both hear.
      stripe.subs.get(sub.id).status = 'past_due';
      await bill(sub, next, 'invoice.payment_failed');
      assert.deepEqual([(await me(c)).plan, (await me(c)).subscription.status], [id, 'past_due']);
      assert.equal(one("SELECT COUNT(*) n FROM coach_notifications WHERE client_id=? AND kind='cardFailed'", c.id).n, 1);
      stripe.subs.get(sub.id).status = 'active';
      await deliver('customer.subscription.updated', { id: sub.id });

      // Changed to the plan's other price, now and in proportion.
      assert.equal((await change(c, { plan: id, interval: other })).status, 200);
      const up = stripe.last('POST', `/subscriptions/${sub.id}`).params, price = stripe.prices.get(up['items[0][price]']);
      assert.deepEqual([up.proration_behavior, price.unit_amount, fromStripe(price.recurring)], ['create_prorations', 7000, other]);
      m = await me(c);
      assert.deepEqual([m.subscription.interval, m.price.text], [other, priceText({ every: other, pence: 7000 })]);
      assert.equal(await mrr(), monthlyOf(7000, other));
      assert.equal((await change(c, { plan: id, interval: every })).status, 200, 'and back');
      assert.equal(await mrr(), monthlyOf(16500, every));

      // Cancelled: kept to the end of what was paid for, then gone. Changing their mind first keeps it.
      await change(c, { plan: 'none' });
      m = await me(c);
      assert.deepEqual([m.plan, m.subscription.cancelAtPeriodEnd, m.endsOn === m.renewsOn && !!m.endsOn], [id, true, true]);
      assert.equal((await change(c, { plan: id, interval: every })).body.membership.endsOn, null);
      await change(c, { plan: 'none' });
      stripe.subs.get(sub.id).status = 'canceled';
      await deliver('customer.subscription.deleted', { id: sub.id });
      assert.equal((await me(c)).plan, 'none');
      assert.equal(await mrr(), 0);
      await plans('DELETE', `/${id}`);
    });
  }

  test('a price that is no longer sold, a hidden plan and a deleted one are refused politely', async () => {
    const id = await add({ name: 'Short lived', prices: [{ every: 'quarter', pence: 16500 }] }), c = newClient();
    const said = async (plan, interval) => { const r = await checkout(c, plan, interval); return [r.status, r.body.error]; };
    assert.deepEqual(await said(id, 'month'), [400, 'That plan isn\'t sold that way any more. Choose again in Plans and prices']);
    assert.deepEqual((await said(id, 'fortnightly'))[0], 400);
    await plans('PUT', `/${id}`, { listed: false });
    assert.deepEqual(await said(id, 'quarter'), [409, 'That plan isn\'t on sale any more']);
    await plans('DELETE', `/${id}`);
    assert.deepEqual(await said(id, 'quarter'), [400, 'That plan isn\'t there any more. See Plans and prices for what is on sale now']);
    const ask = await add({ name: 'As we go', prices: [{ every: 'adhoc', show: 'from', pence: 4000 }] });
    assert.deepEqual(await said(ask, 'month'), [400, 'That plan has no price to pay']);
    assert.equal((await said(ask, 'adhoc'))[0], 400);
    await plans('DELETE', `/${ask}`);
  });
});

describe('one payment', () => {
  let id;
  // The clock is wound forward for one person at a time: nobody from the test before is left for it to act on.
  afterEach(() => w.db.exec("DELETE FROM plan_terms WHERE ends_on IS NOT NULL"));
  before(async () => { id = await add({ name: 'Race block', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }], features: ['programme', 'sessions'], credits: 8, creditsPer: 'plan' }); });

  test('is a payment and never a subscription; it lasts its weeks, warns, and ends by itself', async () => {
    const c = newClient('Olive Once'), today = londonDay(), ends = addDays(today, 84), mrr = (await w.ok('GET', '/api/coach/business', { as: w.coach })).mrrPence;
    const { sent, session } = await payOnce(c, id);
    assert.deepEqual([sent.mode, sent['line_items[0][quantity]'], Object.keys(sent).filter(k => k.startsWith('subscription_data')).length], ['payment', '1', 0]);
    const p = stripe.last('POST', '/prices').params;
    assert.deepEqual([p.unit_amount, Object.keys(p).some(k => k.startsWith('recurring'))], ['24000', false]);
    let m = await me(c);
    assert.deepEqual([m.plan, m.price.text, m.renewsOn, m.endsOn, m.subscription], [id, '£240 for 12 weeks', null, ends, null]);
    assert.deepEqual([m.creditsLeft, m.creditsTotal, m.creditsPer, m.creditsResetOn], [8, 8, 'plan', ends]);
    // In the ledger once, with its days and a receipt, however often Stripe says so; not in what comes in every month.
    await deliver('checkout.session.completed', session);
    const inv = rows("SELECT i.id, i.status, i.total_pence, l.description FROM invoices i JOIN invoice_lines l ON l.invoice_id=i.id WHERE i.client_id=?", c.id);
    assert.deepEqual(inv.map(i => [i.status, i.total_pence, i.description]), [['paid', 24000, `Race block, one payment, ${long(today)} – ${long(addDays(ends, -1))}`]]);
    assert.equal(one('SELECT COUNT(*) n FROM payments WHERE client_id=?', c.id).n, 1);
    assert.equal(one('SELECT COUNT(*) n FROM plan_terms WHERE user_id=?', c.id).n, 1);
    assert.equal((await w.ok('GET', '/api/coach/business', { as: w.coach })).mrrPence, mrr);

    // There is nothing to cancel, and nothing else to pay until it ends.
    assert.deepEqual([(await change(c, { plan: 'none' })).status, (await checkout(c, 'elite', 'month')).status], [409, 409]);
    assert.match((await checkout(c, 'elite', 'month')).body.error, /^Race block is paid for until /);
    const renewals = async days => (await w.ok('GET', `/api/retention/renewals?days=${days}`, { as: w.coach })).items.filter(i => i.client.id === c.id);
    assert.deepEqual([(await renewals(30)).length, (await renewals(90)).map(i => [i.kind, i.label, i.on])], [0, [['plan', 'Race block', ends]]]);

    // The clock: a week before the end both hear, once; on the last day it is still theirs; the day after it has ended.
    const run = d => runPlanTerms(w.db, w.config, d), told = () => rows("SELECT title FROM coach_notifications WHERE client_id=? AND kind='planEnding' ORDER BY rowid", c.id).map(n => n.title.replace(/ ends .*/, ' ends'));
    assert.deepEqual(run(addDays(ends, -8)), { started: 0, ended: 0, warned: 0 });
    assert.deepEqual([run(addDays(ends, -7)).warned, run(addDays(ends, -6)).warned, run(addDays(ends, -1)).ended], [1, 0, 0]);
    assert.equal((await me(c)).plan, id);
    assert.deepEqual([run(ends).ended, run(ends).ended], [1, 0]);
    assert.equal((await me(c)).plan, 'none');
    assert.deepEqual(told(), ['Olive Once: Race block ends', 'Olive Once: Race block has ended']);
    assert.equal(one('SELECT COUNT(*) n FROM payments WHERE client_id=?', c.id).n, 1, 'nothing else was taken');
  });

  test('bought again before it ends it follows on; an unpaid page gives nothing', async () => {
    const c = newClient(), today = londonDay();
    await payOnce(c, id, { paid: 'unpaid' });
    assert.equal((await me(c)).plan, 'none');
    await payOnce(c, id);
    await payOnce(c, id);
    assert.deepEqual(rows('SELECT starts_on, ends_on FROM plan_terms WHERE user_id=? ORDER BY id', c.id).map(t => [t.starts_on, t.ends_on]), [[today, addDays(today, 84)], [addDays(today, 84), addDays(today, 168)]]);
    assert.equal(runPlanTerms(w.db, w.config, addDays(today, 80)).warned, 0, 'there is more to come');
    assert.equal(runPlanTerms(w.db, w.config, addDays(today, 84)).ended, 0);
    assert.equal((await me(c)).plan, id);
  });

  test('what was bought stays as it was: a new price or length is for the next person', async () => {
    const c = newClient(), r = await checkout(c, id, 'once');
    assert.equal(r.status, 200);
    const sent = stripe.last('POST', '/checkout/sessions').params;
    await plans('PUT', `/${id}`, { prices: [{ every: 'once', pence: 30000, lasts: { count: 6, unit: 'month' } }] });
    const metadata = Object.fromEntries(Object.entries(sent).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
    await deliver('checkout.session.completed', { id: 'cs_late', mode: 'payment', customer: sent.customer, metadata, payment_status: 'paid', amount_total: 24000, payment_intent: 'pi_late' });
    assert.deepEqual([(await me(c)).price.text, (await me(c)).endsOn], ['£240 for 12 weeks', addDays(londonDay(), 84)]);
    await plans('PUT', `/${id}`, { prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }] });
  });

  test('from a membership: cancel first, then it starts when what is paid for ends', async () => {
    const c = newClient('Moe Moves'), { sub } = await join(c, 'performance', 'month'), end = day(sub.current_period_end);
    assert.match((await checkout(c, id, 'once')).body.error, /Cancel it first/);
    assert.equal((await change(c, { plan: id, interval: 'once' })).status, 409);
    await change(c, { plan: 'none' });
    await payOnce(c, id);
    assert.equal((await me(c)).plan, 'performance', 'still what they paid for');
    assert.deepEqual(one('SELECT starts_on, ends_on FROM plan_terms WHERE user_id=? AND every=?', c.id, 'once').starts_on, end);
    stripe.subs.get(sub.id).status = 'canceled';
    await deliver('customer.subscription.deleted', { id: sub.id });
    assert.equal(runPlanTerms(w.db, w.config, end).started, one('SELECT plan FROM users WHERE id=?', c.id).plan === id ? 1 : 0);
    assert.equal(one('SELECT plan FROM users WHERE id=?', c.id).plan, id);
  });

  test('an offer comes off the one payment, and is used up', async () => {
    await w.ok('POST', '/api/news', { as: w.coach, body: { kind: 'offer', title: 'Spring offer', off: 'percent', value: 1000, appliesTo: 'plan', endsOn: '2099-01-31' } });
    const c = newClient(), shown = (await w.ok('GET', '/api/plans?v=2', { as: c })).plans.find(p => p.id === id).prices[0];
    assert.deepEqual([shown.offer.pence, shown.offer.text], [21600, '£216 instead of £240']);
    const quarterly = await add({ name: 'Seasons', prices: [{ every: 'quarter', pence: 15000 }] });
    assert.equal((await w.ok('GET', '/api/plans?v=2', { as: c })).plans.find(p => p.id === quarterly).prices[0].offer.text, '£135 for your first 3 months, then £150 every 3 months');
    await payOnce(c, id);
    assert.equal(one('SELECT amount_pence FROM payments WHERE client_id=?', c.id).amount_pence, 21600);
    assert.equal(one('SELECT amount_pence FROM discount_redemptions WHERE client_id=?', c.id).amount_pence, 2400);
    assert.equal((await w.ok('GET', '/api/plans?v=2', { as: c })).plans.find(p => p.id === quarterly).prices[0].offer, null);
    await plans('DELETE', `/${quarterly}`);
  });
});
