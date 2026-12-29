/**
 * The Per session plan (docs/design/stripe.md, "Per-session plan",
 * Verification additions): session counting on London dates, the quote,
 * Checkout's body, pending schedules and the month-end quantity clock, the
 * invoice.created backstop, credits from the schedule, flat ↔ Per session
 * switches (incl. checkout_required), the ledger line and MRR. Stripe is the
 * fake in fakestripe.mjs; the clock gets an injected `now`.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fakeStripe } from './fakestripe.mjs';
import { makeWorld } from './helpers.mjs';
import { perSessionCheckout } from '../payments.mjs';
import { WEEKDAYS, monthKey, nextMonthFirst, quote, sessionsBetween, sessionsInMonth } from '../sessionplan.mjs';
import { signPayload } from '../stripe.mjs';
import { addDays, londonDay, londonToUtc } from '../time.mjs';

const SECRET = 'whsec_test_secret_for_sessions';
const today = londonDay();
const next = nextMonthFirst(today);
const lastDay = addDays(next, -1);
const unix = d => Math.floor(londonToUtc(d).getTime() / 1000);

describe('counting sessions (London dates)', () => {
  test('a weekday in a month, against an independent count, for every month 2026–2028', () => {
    for (let y = 2026; y <= 2028; y++) {
      for (let m = 1; m <= 12; m++) {
        const month = `${y}-${String(m).padStart(2, '0')}`;
        const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
        for (const [i, code] of WEEKDAYS.entries()) {
          let n = 0;
          for (let d = 1; d <= len; d++) if ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 === i) n++;
          assert.equal(sessionsInMonth(month, [code]), n, `${code} in ${month}`);
        }
      }
    }
  });

  test('months starting on each weekday, and 28, 29, 30 and 31 days', () => {
    // 2026: Feb starts Sun (28 days), Jun Mon (30), Sep Tue (30), Apr Wed (30), Jan Thu (31), May Fri (31), Aug Sat (31).
    assert.equal(sessionsInMonth('2026-02', ['sun']), 4);
    assert.equal(sessionsInMonth('2026-02', ['mon', 'tue', 'wed', 'thu', 'fri']), 20, 'four whole weeks');
    assert.equal(sessionsInMonth('2026-06', ['mon', 'tue']), 10);
    assert.equal(sessionsInMonth('2026-09', ['tue', 'wed']), 10);
    assert.equal(sessionsInMonth('2026-04', ['wed', 'thu']), 10);
    assert.equal(sessionsInMonth('2026-01', ['thu', 'fri', 'sat']), 15);
    assert.equal(sessionsInMonth('2026-05', ['fri', 'sat', 'sun']), 15);
    assert.equal(sessionsInMonth('2026-08', ['sat', 'sun', 'mon']), 15);
    assert.equal(sessionsInMonth('2028-02', ['tue']), 5, 'a leap February starting on a Tuesday');
    assert.equal(sessionsInMonth('2027-02', ['tue']), 4);
    assert.equal(sessionsInMonth('2026-12', ['tue', 'thu']), 10, 'the spec example');
    // The clocks change on Sun 28 Mar 2027 and Sun 31 Oct 2027; London days still count once each.
    assert.equal(sessionsInMonth('2027-03', ['sun']), 4);
    assert.equal(sessionsInMonth('2027-10', ['sun']), 5);
    assert.equal(sessionsInMonth('2026-11', ['mon'], '2026-11-16'), 3, 'from a start day, which counts');
    assert.equal(sessionsBetween('2026-11-28', '2026-12-01', ['sat']), 1);
  });

  test('the quote matches the spec example', () => {
    assert.deepEqual(quote({ perWeek: 2, days: ['tue', 'thu'] }, 4500, '2026-11-28'), {
      perWeek: 2, days: ['tue', 'thu'], sessionPence: 4500,
      first: { from: '2026-11-28', to: '2026-11-30', sessions: 0, pence: 0 },
      months: [{ month: '2026-12', sessions: 10, pence: 45000 }, { month: '2027-01', sessions: 8, pence: 36000 }, { month: '2027-02', sessions: 8, pence: 36000 }],
    });
  });
});

describe('Per session with Stripe', () => {
  let w, stripe, seq = 0;
  before(async () => {
    stripe = fakeStripe();
    w = await makeWorld({ config: { stripe: { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' }, payments: true } });
    w.onFetch((url, init) => stripe.fetch(url, init));
  });
  after(() => w.close());

  const one = (sql, ...a) => w.db.prepare(sql).get(...a);
  const newClient = () => w.user(`Per Session ${++seq}`, 'client', w.coach.id);
  const deliver = (type, object) => {
    const raw = JSON.stringify({ id: `evt_ps_${++seq}`, object: 'event', type, data: { object } });
    return w.call('POST', '/api/stripe/webhook', { raw, headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(SECRET, raw) } });
  };
  const me = c => w.ok('GET', '/api/me', { as: c }).then(m => m.membership);

  /** Through Checkout and the completed event: Stripe holds the subscription Checkout would make. */
  async function subscribe(c, body) {
    const { url } = await w.ok('POST', '/api/me/checkout', { as: c, body: { interval: 'month', platform: body.plan === 'foundation' ? 'web' : 'android', ...body } });
    assert.ok(url);
    const p = stripe.last('POST', '/checkout/sessions').params;
    const metadata = Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('subscription_data[metadata]')).map(([k, v]) => [k.slice(28, -1), v]));
    const sub = stripe.subscribe({ customer: p.customer, priceId: p['line_items[0][price]'], metadata, quantity: Number(p['line_items[0][quantity]']), periodEnd: unix(next) });
    assert.equal((await deliver('checkout.session.completed', { id: `cs_${seq}`, object: 'checkout.session', mode: 'subscription', subscription: sub.id, customer: p.customer, metadata: { userId: c.id } })).status, 200);
    await w.settle();
    return { sub, params: p };
  }

  test('the quote: validation and the coach\'s price', async () => {
    for (const q of ['perWeek=2&days=tue,tue', 'perWeek=2&days=tue,xyz', 'perWeek=2&days=tue', 'perWeek=4&days=mon,tue,wed,thu', 'perWeek=0&days=', 'days=tue'] ) {
      assert.equal((await w.call('GET', `/api/plans/session-quote?${q}`)).status, 400, q);
    }
    const out = await w.ok('GET', '/api/plans/session-quote?perWeek=2&days=thu,tue&start=2026-11-28');
    assert.deepEqual(out.days, ['tue', 'thu']);
    assert.equal(out.months[0].pence, 45000);
    await w.ok('PUT', '/api/coach/plans/session', { as: w.coach, body: { sessionPence: 5000, maxPerWeek: 4 } });
    const c = newClient();
    const four = await w.ok('GET', '/api/plans/session-quote?perWeek=4&days=mon,tue,wed,thu&start=2026-11-28', { as: c });
    assert.equal(four.sessionPence, 5000);
    await w.ok('PUT', '/api/coach/plans/session', { as: w.coach, body: { sessionPence: 4500, maxPerWeek: 3 } });
    const events = w.db.prepare("SELECT session_pence FROM plan_price_events WHERE plan='session' ORDER BY id").all().map(r => r.session_pence);
    assert.deepEqual(events.slice(-2), [5000, 4500], 'price changes are kept');
    assert.equal((await w.call('PUT', '/api/coach/plans/session', { as: w.coach, body: { features: ['messaging'] } })).status, 400, 'it must include sessions');
    assert.equal((await w.call('PUT', '/api/coach/plans/session', { as: w.coach, body: { sessionPence: 50 } })).status, 400);
  });

  test('the Checkout body: quantity, anchor, no proration, the part-month line (left out at 0)', () => {
    const price = { priceId: 'price_s', amountPence: 4500 };
    const plan = { name: 'Per session' };
    const none = perSessionCheckout({ mode: 'x', metadata: {} }, { plan: 'session' }, price, { perWeek: 2, days: ['tue', 'thu'] }, plan, '2026-11-28');
    assert.deepEqual(none.line_items, [{ price: 'price_s', quantity: 10 }]);
    assert.equal(none.subscription_data.billing_cycle_anchor, unix('2026-12-01'));
    assert.equal(none.subscription_data.billing_cycle_anchor, Date.UTC(2026, 11, 1) / 1000, 'midnight London is midnight UTC in December');
    assert.equal(none.subscription_data.proration_behavior, 'none');
    assert.deepEqual(none.metadata, { plan: 'session', perWeek: '2', days: 'tue,thu', startedOn: '2026-11-28' });
    const some = perSessionCheckout({ metadata: {} }, {}, price, { perWeek: 1, days: ['sat'] }, plan, '2026-11-28');
    assert.deepEqual(some.line_items[1], { quantity: 1, price_data: { currency: 'gbp', unit_amount: 4500, product_data: { name: 'Per session: 1 session, rest of November 2026' } } });
    assert.equal(some.line_items[0].quantity, 4, 'Saturdays in December 2026');
    const summer = perSessionCheckout({ metadata: {} }, {}, price, { perWeek: 1, days: ['mon'] }, plan, '2027-06-15');
    assert.equal(summer.subscription_data.billing_cycle_anchor, Date.UTC(2027, 6, 1) / 1000 - 3600, 'midnight London in BST');
  });

  test('checkout and the webhook: the plan, the schedule, credits and Me', async () => {
    const c = newClient();
    const { params } = await subscribe(c, { plan: 'session', perWeek: 2, days: ['thu', 'tue'] });
    assert.equal(params['line_items[0][quantity]'], String(sessionsInMonth(monthKey(next), ['tue', 'thu'])));
    assert.equal(params['subscription_data[billing_cycle_anchor]'], String(unix(next)));
    assert.equal(params['subscription_data[proration_behavior]'], 'none');
    assert.equal(params['subscription_data[metadata][days]'], 'tue,thu');
    const nowCount = sessionsBetween(today, next, ['tue', 'thu']);
    assert.equal(params['line_items[1][quantity]'], nowCount ? String(nowCount) : undefined);
    assert.equal(stripe.prices.get(params['line_items[0][price]']).unit_amount, 4500, 'one Price of one session');
    const m = await me(c);
    assert.equal(m.plan, 'session');
    assert.equal(m.planName, 'Per session');
    assert.equal(m.renewsOn, next);
    assert.equal(m.creditsTotal, nowCount, 'credits this month: the sessions left from sign-up');
    assert.deepEqual(m.sessionPlan, {
      perWeek: 2, days: ['tue', 'thu'], sessionPence: 4500,
      thisMonth: { month: monthKey(today), sessions: nowCount, pence: nowCount * 4500 },
      nextMonth: { month: monthKey(next), sessions: sessionsInMonth(monthKey(next), ['tue', 'thu']), pence: sessionsInMonth(monthKey(next), ['tue', 'thu']) * 4500 },
      pending: null,
    });
    assert.equal(m.switch, null);
    assert.equal((await w.call('POST', '/api/me/checkout', { as: newClient(), body: { plan: 'session', interval: 'year', perWeek: 1, days: ['mon'], platform: 'android' } })).status, 400, 'monthly only');
    assert.equal((await w.call('POST', '/api/me/checkout', { as: newClient(), body: { plan: 'session', interval: 'month', perWeek: 2, days: ['mon'], platform: 'android' } })).status, 400);
  });

  test('a schedule change is pending from the 1st; the month-end clock sets the quantity; the 1st promotes it', async () => {
    const c = newClient();
    const { sub } = await subscribe(c, { plan: 'session', perWeek: 1, days: ['mon'] });
    const out = await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'session', perWeek: 3, days: ['fri', 'mon', 'wed'] } });
    assert.equal(out.membership.plan, 'session', 'a bare Me');
    assert.deepEqual(out.membership.sessionPlan.pending, { perWeek: 3, days: ['mon', 'wed', 'fri'], from: next });
    assert.deepEqual(out.membership.sessionPlan.days, ['mon']);
    const want = sessionsInMonth(monthKey(next), ['mon', 'wed', 'fri']);
    assert.equal(out.membership.sessionPlan.nextMonth.sessions, want, 'nextMonth reflects pending');

    await w.tick('core.sessionPlans', londonToUtc(addDays(lastDay, -1), '18:00'));
    assert.equal(stripe.subs.get(sub.id).items.data[0].quantity, sessionsInMonth(monthKey(next), ['mon']), 'not before the last day');
    await w.tick('core.sessionPlans', londonToUtc(lastDay, '18:00'));
    const set = stripe.last('POST', `/subscriptions/${sub.id}`).params;
    assert.equal(set['items[0][quantity]'], String(want));
    assert.equal(set.proration_behavior, 'none');
    assert.equal(stripe.subs.get(sub.id).items.data[0].quantity, want);
    const calls = stripe.requests.length;
    await w.tick('core.sessionPlans', londonToUtc(lastDay, '18:10'));
    assert.equal(stripe.requests.length, calls, 'already right: no call');

    await w.tick('core.sessionPlans', londonToUtc(next, '00:30'));
    const row = one('SELECT * FROM session_plans WHERE user_id=?', c.id);
    assert.deepEqual([row.days, row.pending_days], ['mon,wed,fri', null]);
  });

  test('the invoice.created backstop fixes a draft whose quantity is wrong, once', async () => {
    const c = newClient();
    const { sub } = await subscribe(c, { plan: 'session', perWeek: 2, days: ['tue', 'thu'] });
    const price = sub.items.data[0].price;
    const month = monthKey(next);
    const want = sessionsInMonth(month, ['tue', 'thu']);
    const draft = (extra = []) => ({ id: 'in_cycle', object: 'invoice', status: 'draft', billing_reason: 'subscription_cycle', customer: sub.customer, subscription: sub.id,
      lines: { data: [{ id: 'il_1', price, quantity: want - 2, amount: (want - 2) * 4500, period: { start: unix(next), end: unix(nextMonthFirst(next)) } }, ...extra] } });
    stripe.invoices.set('in_cycle', draft());
    assert.equal((await deliver('invoice.created', { id: 'in_cycle' })).status, 200);
    const item = stripe.invoiceItems.at(-1);
    assert.deepEqual([item.invoice, item.amount, item.currency, item['metadata[jkSessionAdjust]']], ['in_cycle', '9000', 'gbp', '2']);
    // Replayed (another event id) with our adjustment already on the draft: nothing more.
    stripe.invoices.set('in_cycle', draft([{ id: 'il_2', amount: 9000, quantity: 1, metadata: { jkSessionAdjust: '2' } }]));
    await deliver('invoice.created', { id: 'in_cycle' });
    assert.equal(stripe.invoiceItems.length, 1);
    // A finalised invoice, or one not for a renewal, is left alone.
    stripe.invoices.set('in_other', { ...draft(), id: 'in_other', billing_reason: 'subscription_create' });
    await deliver('invoice.created', { id: 'in_other' });
    assert.equal(stripe.invoiceItems.length, 1);
  });

  test('the ledger line reads "Per session: 10 sessions, December 2026"', async () => {
    const c = newClient();
    const { sub } = await subscribe(c, { plan: 'session', perWeek: 2, days: ['tue', 'thu'] });
    const price = sub.items.data[0].price;
    const start = Date.UTC(2026, 11, 1) / 1000;
    stripe.invoices.set('in_dec', { id: 'in_dec', object: 'invoice', customer: sub.customer, subscription: sub.id, amount_paid: 45000, subtotal: 45000, payment_intent: 'pi_dec',
      lines: { data: [{ price, quantity: 10, amount: 45000, proration: false, period: { start, end: start + 31 * 86_400 } }] } });
    assert.equal((await deliver('invoice.paid', { id: 'in_dec' })).status, 200);
    const inv = one("SELECT * FROM invoices WHERE source='stripe' AND source_ref='in_dec'");
    assert.equal(inv.total_pence, 45000);
    assert.equal(one('SELECT description FROM invoice_lines WHERE invoice_id=?', inv.id).description, 'Per session: 10 sessions, December 2026');
  });

  test('flat → Per session waits for the 1st: cancel_at, the switch in Me, then the clock starts it on the saved card', async () => {
    const c = newClient();
    const { sub } = await subscribe(c, { plan: 'performance' });
    const out = await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'session', perWeek: 2, days: ['tue', 'thu'] } });
    const p = stripe.last('POST', `/subscriptions/${sub.id}`).params;
    assert.deepEqual([p.cancel_at, p.proration_behavior], [String(unix(next)), 'create_prorations']);
    assert.equal(out.membership.plan, 'performance', 'until the 1st');
    assert.deepEqual(out.membership.switch, { plan: 'session', planName: 'Per session', interval: 'month', from: next, perWeek: 2, days: ['tue', 'thu'], pence: 4500, priceText: '£45 a session' });

    // The old one ends at midnight; the plan holds while the switch is due.
    stripe.subs.get(sub.id).status = 'canceled';
    await deliver('customer.subscription.deleted', { id: sub.id });
    assert.equal(one('SELECT plan FROM users WHERE id=?', c.id).plan, 'performance');

    await w.tick('core.sessionPlans', londonToUtc(next, '00:10'));
    const made = stripe.last('POST', '/subscriptions').params;
    assert.equal(made.default_payment_method, 'pm_card_visa');
    assert.equal(made['items[0][quantity]'], String(sessionsInMonth(monthKey(next), ['tue', 'thu'])), 'the whole first month');
    assert.equal(made['metadata[startedOn]'], next);
    assert.equal(made.proration_behavior, 'none');
    const m = await me(c);
    assert.equal(m.plan, 'session');
    assert.equal(m.switch, null);
    assert.deepEqual(m.sessionPlan.days, ['tue', 'thu']);
    const changes = w.db.prepare("SELECT payload FROM events WHERE type='membership.changed' AND client_id=? ORDER BY seq").all(c.id).map(r => JSON.parse(r.payload).to);
    assert.deepEqual(changes, ['performance', 'session'], 'never through none');
  });

  test('Per session → flat, calling a switch off, and checkout_required without a saved card', async () => {
    const c = newClient();
    const { sub } = await subscribe(c, { plan: 'session', perWeek: 1, days: ['wed'] });
    await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'elite', interval: 'month' } });
    assert.equal(stripe.subs.get(sub.id).cancel_at, unix(next));
    assert.equal((await me(c)).switch.plan, 'elite');
    // Back to the plan they are on: the switch is called off and the subscription carries on.
    await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'session', perWeek: 1, days: ['wed'] } });
    assert.equal(stripe.subs.get(sub.id).cancel_at, null);
    assert.equal((await me(c)).switch, null);

    // "Keep current plan" with no schedule calls a switch off and leaves a pending schedule change alone.
    await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'session', perWeek: 2, days: ['mon', 'fri'] } });
    await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'elite', interval: 'month' } });
    assert.equal((await me(c)).switch.plan, 'elite');
    await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'session' } });
    const kept = await me(c);
    assert.equal(kept.switch, null);
    assert.equal(stripe.subs.get(sub.id).cancel_at, null);
    assert.deepEqual(kept.sessionPlan.days, ['wed'], 'still this month');
    assert.deepEqual(kept.sessionPlan.pending, { perWeek: 2, days: ['mon', 'fri'], from: next });

    const d = newClient();
    const { sub: bare } = await subscribe(d, { plan: 'foundation' });
    stripe.subs.get(bare.id).default_payment_method = null;
    const r = await w.call('POST', '/api/me/subscription', { as: d, body: { plan: 'session', perWeek: 1, days: ['mon'] } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'checkout_required');
    assert.equal(stripe.subs.get(bare.id).cancel_at, null, 'nothing scheduled');
  });

  test('existing subscribers keep the per-session price they joined on', async () => {
    const c = newClient();
    await subscribe(c, { plan: 'session', perWeek: 1, days: ['mon'] });
    await w.ok('PUT', '/api/coach/plans/session', { as: w.coach, body: { sessionPence: 6000 } });
    try {
      assert.equal((await me(c)).sessionPlan.sessionPence, 4500);
      const b = await w.ok('GET', `/api/coach/clients/${c.id}/billing`, { as: w.coach });
      assert.match(b.sessionPlan.label, /^1 a week · Mon$/);
    } finally {
      await w.ok('PUT', '/api/coach/plans/session', { as: w.coach, body: { sessionPence: 4500 } });
    }
  });
});

describe('Per session with payments off', () => {
  let w;
  before(async () => { w = await makeWorld(); });
  after(() => w.close());

  test('the picker takes perWeek and days; a change is pending; credits and MRR follow the schedule', async () => {
    const c = w.user('Pia Picker', 'client', w.coach.id);
    const before = (await w.ok('GET', '/api/coach/business', { as: w.coach })).mrrPence;
    assert.equal((await w.call('POST', '/api/me/membership', { as: c, body: { plan: 'session' } })).status, 400, 'needs a schedule');
    const m = await w.ok('POST', '/api/me/membership', { as: c, body: { plan: 'session', perWeek: 2, days: ['mon', 'wed'] } });
    assert.equal(m.membership.plan, 'session');
    assert.equal(m.membership.creditsTotal, sessionsInMonth(monthKey(today), ['mon', 'wed'], today));
    const full = sessionsInMonth(monthKey(today), ['mon', 'wed']);
    const after = (await w.ok('GET', '/api/coach/business', { as: w.coach })).mrrPence;
    assert.equal(after - before, full * 4500, 'MRR: the month\'s sessions × the price');
    const rev = await w.ok('GET', '/api/revenue/summary?months=1', { as: w.coach });
    assert.ok(rev.totals.planMrrPence >= full * 4500);
    const again = await w.ok('POST', '/api/me/membership', { as: c, body: { plan: 'session', perWeek: 1, days: ['fri'] } });
    assert.deepEqual(again.membership.sessionPlan.pending, { perWeek: 1, days: ['fri'], from: next });
    assert.equal(again.membership.sessionPlan.sessionPence, 4500, 'the coach\'s price while payments are off');
    const plans = (await w.ok('GET', '/api/coach/business', { as: w.coach })).plans;
    assert.equal(plans.find(p => p.id === 'session').members, 1);
  });
});
