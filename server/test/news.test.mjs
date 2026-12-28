/** News, free events and offers (server/features/news.mjs): what free members see and join, who is told, and offers coming off the price. */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fakeStripe } from './fakestripe.mjs';
import { assertNoRowsFor, makeWorld } from './helpers.mjs';
import { signPayload } from '../stripe.mjs';
import { addDays, londonDay, londonToUtc } from '../time.mjs';

const SECRET = 'whsec_test_secret_for_the_suite';
let w, stripe, seq = 0;
before(async () => {
  stripe = fakeStripe();
  w = await makeWorld({ config: { stripe: { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' }, payments: true, gateServices: true } });
  w.onFetch((url, init) => stripe.fetch(url, init));
});
after(() => w.close());

const one = (sql, ...a) => w.db.prepare(sql).get(...a);
const newClient = (name = `Client ${++seq}`) => w.user(name, 'client', w.coach.id);
const today = londonDay(), at = (d, t) => londonToUtc(addDays(today, d), t).toISOString();
const post = body => w.ok('POST', '/api/news', { as: w.coach, body });
const event = (extra = {}) => post({ kind: 'event', title: 'Park workout', body: 'All levels', start: at(7, '10:00'), end: at(7, '11:00'), location: 'The park', capacity: 2, ...extra });
const feed = c => w.ok('GET', '/api/news', { as: c });
const seen = async (c, id) => (await feed(c)).news.find(n => n.id === id);

/** Pay whatever was last sent to Checkout. */
async function pay() {
  const p = stripe.last('POST', '/checkout/sessions').params;
  const metadata = Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
  let object = { id: `cs_${++seq}`, object: 'checkout.session', mode: p.mode, payment_status: 'paid', customer: p.customer, metadata };
  if (p.mode === 'subscription') object.subscription = stripe.subscribe({ customer: p.customer, priceId: p['line_items[0][price]'], metadata }).id;
  else object = { ...object, payment_intent: `pi_${seq}`, amount_total: Number(p['line_items[0][price_data][unit_amount]']) };
  const raw = JSON.stringify({ id: `evt_${++seq}`, object: 'event', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object } });
  assert.equal((await w.call('POST', '/api/stripe/webhook', { raw, headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(SECRET, raw) } })).status, 200);
  await w.settle();
}

describe('news and free events', () => {
  test('a free member sees their own coach\'s news and joins a free event, though the rest is closed to them', async () => {
    const c = newClient();
    const { post: n } = await post({ kind: 'news', title: 'New studio hours' }), { post: e } = await event();
    assert.equal((await w.call('GET', '/api/bookings', { as: c })).status, 403);
    assert.equal((await seen(c, n.id)).title, 'New studio hours');
    const mine = await seen(c, e.id);
    assert.deepEqual([mine.event.placesLeft, mine.event.joined, mine.event.going], [2, false, undefined]);
    await w.ok('POST', `/api/classes/${mine.event.bookingId}/join`, { as: c });
    assert.deepEqual([(await seen(c, e.id)).event.placesLeft, (await seen(c, e.id)).event.joined], [1, true]);
    await w.ok('POST', `/api/classes/${mine.event.bookingId}/join`, { as: newClient() });
    assert.equal((await w.call('POST', `/api/classes/${mine.event.bookingId}/join`, { as: newClient() })).status, 409);
    await w.ok('POST', `/api/classes/${mine.event.bookingId}/leave`, { as: c });
    assert.equal((await seen(c, e.id)).event.joined, false);
    const other = w.user('Other coach', 'coach'), theirs = w.user('Their client', 'client', other.id);
    assert.deepEqual((await feed(theirs)).news, []);
    assert.equal((await w.call('POST', `/api/classes/${mine.event.bookingId}/join`, { as: theirs })).status, 404);
    assert.equal((await w.call('PUT', `/api/news/${n.id}`, { as: other, body: { title: 'x' } })).status, 404);
    assert.equal((await w.call('POST', '/api/news', { as: c, body: { kind: 'news', title: 'x' } })).status, 403);
  });

  test('an ordinary class still needs a membership, and a free event never uses a session someone bought', async () => {
    const c = newClient();
    const cls = await w.ok('POST', '/api/classes', { as: w.coach, body: { title: 'Class', start: at(3, '10:00'), end: at(3, '11:00'), capacity: 5 } });
    assert.equal(cls.free, false);
    assert.equal((await w.call('POST', `/api/classes/${cls.id}/join`, { as: c })).status, 403);
    const { package: pk } = await w.ok('POST', '/api/billing/packages', { as: w.coach, body: { name: 'Any', sessions: 2, pricePence: 9000, bookingKind: 'any' } });
    await w.ok('POST', `/api/billing/packages/${pk.id}/sell`, { as: w.coach, body: { clientId: c.id, invoice: false } });
    const { post: e } = await event();
    await w.ok('POST', `/api/classes/${e.event.bookingId}/join`, { as: c });
    await w.settle();
    assert.equal(one('SELECT sessions_used n FROM client_packages WHERE client_id=?', c.id).n, 0);
    await w.ok('POST', `/api/classes/${cls.id}/join`, { as: c });
    await w.settle();
    assert.equal(one('SELECT sessions_used n FROM client_packages WHERE client_id=?', c.id).n, 1);
  });

  test('only people who asked are told about news; everyone coming is told when an event changes or is cancelled', async () => {
    const yes = newClient(), no = newClient();
    for (const [c, token] of [[yes, 'a'], [no, 'b']]) await w.ok('PUT', '/api/push/token', { as: c, body: { token: token.repeat(64) } });
    assert.equal((await feed(yes)).notify, false);
    await w.ok('PUT', '/api/news/notify', { as: yes, body: { on: true } });
    const to = () => { const t = w.pushes.filter(p => p.kind === 'news').map(p => p.token[0]); w.pushes.length = 0; return t; };
    to();
    const quiet = await event({ title: 'Quiet' });
    assert.deepEqual([quiet.told, to()], [0, []]);
    const { post: e, told } = await event({ notify: true });
    assert.deepEqual([told, to()], [1, ['a']]);
    await w.ok('POST', `/api/classes/${e.event.bookingId}/join`, { as: no });
    await w.ok('PUT', `/api/news/${e.id}`, { as: w.coach, body: { title: 'Park workout, all welcome' } });
    assert.deepEqual(to(), []);
    await w.ok('PUT', `/api/news/${e.id}`, { as: w.coach, body: { start: at(8, '10:00'), end: at(8, '11:00') } });
    assert.deepEqual(to(), ['b']);
    await w.ok('DELETE', `/api/news/${e.id}`, { as: w.coach });
    assert.deepEqual(to(), ['b']);
    assert.equal(one('SELECT COUNT(*) n FROM bookings WHERE id=?', e.event.bookingId).n, 0);
    const { post: again } = await event();
    await w.ok('POST', `/api/classes/${again.event.bookingId}/join`, { as: no });
    await w.ok('DELETE', `/api/bookings/${again.event.bookingId}`, { as: w.coach });
    assert.deepEqual([to(), await seen(no, again.id)], [['b'], undefined]);
    await w.ok('PUT', '/api/news/notify', { as: yes, body: { on: false } });
    assert.equal((await event({ notify: true })).told, 0);
    await w.ok('DELETE', '/api/me', { as: yes });
    assertNoRowsFor(w.db, yes.id);
  });
});

describe('offers', () => {
  const pack = () => w.ok('POST', '/api/billing/packages', { as: w.coach, body: { name: '10 × 1:1', sessions: 10, pricePence: 45_000, listed: true } }).then(r => r.package);
  const offer = (extra = {}) => post({ kind: 'offer', title: 'January offer', off: 'percent', value: 2000, appliesTo: 'any', endsOn: addDays(today, 10), ...extra }).then(r => r.post);
  const shop = async (c, id) => (await w.ok('GET', '/api/packages', { as: c })).packages.find(p => p.id === id);
  const plan = async (c, id) => (await w.ok('GET', '/api/plans', { as: c })).plans.find(p => p.id === id);

  test('a pack costs less while the offer is on, once each, and the ledger has what was paid', async () => {
    const c = newClient(), pk = await pack();
    assert.equal((await shop(c, pk.id)).offer, null);
    const o = await offer();
    assert.deepEqual((await shop(c, pk.id)).offer, { name: 'January offer', endsOn: addDays(today, 10), pricePence: 36_000 });
    await w.ok('POST', `/api/packages/${pk.id}/checkout`, { as: c, body: { platform: 'ios' } });
    assert.equal(one('SELECT COUNT(*) n FROM discount_redemptions WHERE client_id=?', c.id).n, 0);
    await pay();
    assert.deepEqual({ ...one('SELECT status, total_pence t FROM invoices WHERE client_id=?', c.id) }, { status: 'paid', t: 36_000 });
    assert.equal((await shop(c, pk.id)).offer, null);
    assert.equal((await seen(c, o.id)).offer.used, true);
    assert.equal((await shop(newClient(), pk.id)).offer.pricePence, 36_000);
    await w.ok('DELETE', `/api/news/${o.id}`, { as: w.coach });
    assert.equal((await shop(newClient(), pk.id)).offer, null);
  });

  test('on a membership it comes off the first payment only, never off a per-session plan or for someone already subscribed', async () => {
    const c = newClient(), pk = await pack();
    const o = await offer({ appliesTo: 'plan', value: 5000 });
    assert.equal((await shop(c, pk.id)).offer, null);
    assert.deepEqual([(await plan(c, 'performance')).offer.monthlyPence, (await plan(c, 'session')).offer, (await plan(c, 'none')).offer], [4950, null, null]);
    await w.ok('POST', '/api/me/checkout', { as: c, body: { plan: 'performance', interval: 'month', platform: 'ios' } });
    const coupon = stripe.last('POST', '/coupons').params;
    assert.deepEqual([coupon.amount_off, coupon.duration, coupon.currency], ['4950', 'once', 'gbp']);
    assert.match(stripe.last('POST', '/checkout/sessions').params['discounts[0][coupon]'], /^coupon_/);
    await pay();
    assert.equal((await w.ok('GET', '/api/me', { as: c })).membership.plan, 'performance');
    assert.equal((await plan(c, 'elite')).offer, null);
    assert.equal((await seen(c, o.id)).offer.newMembersOnly, true);
    assert.equal((await seen(newClient(), o.id)).offer.newMembersOnly, false);
    assert.equal(one('SELECT COUNT(*) n FROM discount_redemptions WHERE client_id=?', c.id).n, 1);
    await w.ok('DELETE', `/api/news/${o.id}`, { as: w.coach });
  });

  test('what an offer may be, and a discount made for invoices never shows up in the app', async () => {
    const c = newClient(), pk = await pack();
    for (const bad of [{ value: 10_000 }, { value: 0 }, { endsOn: addDays(today, -1) }, { endsOn: undefined }, { appliesTo: 'campaign' }]) {
      assert.equal((await w.call('POST', '/api/news', { as: w.coach, body: { kind: 'offer', title: 'x', off: 'percent', value: 1000, appliesTo: 'any', endsOn: addDays(today, 5), ...bad } })).status, 400, JSON.stringify(bad));
    }
    await w.ok('POST', '/api/offers/discounts', { as: w.coach, body: { name: 'Private', kind: 'percent', value: 5000 } });
    assert.equal((await shop(c, pk.id)).offer, null);
    const o = await offer({ off: 'fixed', value: 1_000_000 });
    assert.equal((await shop(c, pk.id)).offer.pricePence, 100);
    await w.ok('DELETE', `/api/news/${o.id}`, { as: w.coach });
  });
});
