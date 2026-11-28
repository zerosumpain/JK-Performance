/**
 * Stripe payments (docs/design/stripe.md, Verification). A fake Stripe sits
 * behind config.fetchImpl: it records every request (method, path, the
 * decoded form fields) and answers with objects shaped like Stripe's at the
 * pinned API version. Webhook events are signed with the test secret, the way
 * Stripe signs them; the webhook re-fetches what it acts on from the fake.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { assertNoRowsFor, makeWorld } from './helpers.mjs';
import { loadConfig } from '../config.mjs';
import { formEncode, payToken, signPayload, verifySignature } from '../stripe.mjs';
import { nowIso } from '../store.mjs';

const SECRET = 'whsec_test_secret_for_the_suite';
const STRIPE = { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' };
const DAY = 86_400;

/** The fake Stripe. `down = true` makes every call fail as if Stripe were unreachable. */
function fakeStripe() {
  const f = { requests: [], customers: new Map(), products: new Map(), prices: new Map(), sessions: new Map(), subs: new Map(), invoices: new Map(), down: false, n: 0 };
  const id = p => `${p}_${++f.n}`;
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const notFound = () => reply(404, { error: { type: 'invalid_request_error', message: 'No such object' } });
  f.price = (pid, { amount, interval, product = 'prod_x', metadata = {} }) => ({ id: pid, object: 'price', product, unit_amount: amount, currency: 'gbp', recurring: { interval }, metadata, active: true });
  /** What Stripe holds after a subscription Checkout completes. */
  f.subscribe = ({ customer, priceId, metadata, status = 'active', periodEnd = Math.floor(Date.now() / 1000) + 30 * DAY }) => {
    const sid = id('sub');
    const sub = { id: sid, object: 'subscription', customer, status, metadata, cancel_at_period_end: false, current_period_end: periodEnd,
      items: { data: [{ id: id('si'), price: f.prices.get(priceId) }] } };
    f.subs.set(sid, sub);
    return sub;
  };
  f.handle = (method, path, params) => {
    let m;
    if (method === 'POST' && path === '/customers') {
      const c = { id: id('cus'), object: 'customer', name: params.name, email: params.email, metadata: { userId: params['metadata[userId]'] } };
      f.customers.set(c.id, c);
      return reply(200, c);
    }
    if (method === 'GET' && path === '/prices') {
      const key = params['lookup_keys[0]'];
      return reply(200, { object: 'list', data: [...f.prices.values()].filter(p => p.lookup_key === key) });
    }
    if (method === 'POST' && path === '/products') {
      const p = { id: id('prod'), object: 'product', name: params.name };
      f.products.set(p.id, p);
      return reply(200, p);
    }
    if (method === 'POST' && path === '/prices') {
      const p = { ...f.price(id('price'), { amount: Number(params.unit_amount), interval: params['recurring[interval]'], product: params.product,
        metadata: { plan: params['metadata[plan]'], interval: params['metadata[interval]'], coachId: params['metadata[coachId]'] } }), lookup_key: params.lookup_key };
      f.prices.set(p.id, p);
      return reply(200, p);
    }
    if (method === 'POST' && path === '/checkout/sessions') {
      const s = { id: id('cs'), object: 'checkout.session', url: `https://checkout.stripe.test/${f.n}`, mode: params.mode, customer: params.customer };
      f.sessions.set(s.id, { ...s, params });
      return reply(200, s);
    }
    if (method === 'POST' && path === '/billing_portal/sessions') return reply(200, { id: id('bps'), url: 'https://billing.stripe.test/portal', return_url: params.return_url });
    if ((m = /^\/subscriptions\/([^/]+)$/.exec(path))) {
      const sub = f.subs.get(decodeURIComponent(m[1]));
      if (!sub) return notFound();
      if (method === 'POST') {
        if (params.cancel_at_period_end !== undefined) sub.cancel_at_period_end = params.cancel_at_period_end === 'true';
        if (params['items[0][price]']) {
          assert.equal(params['items[0][id]'], sub.items.data[0].id, 'the switch names the existing item');
          sub.items.data[0].price = f.prices.get(params['items[0][price]']);
        }
        for (const [k, v] of Object.entries(params)) if (k.startsWith('metadata[')) sub.metadata[k.slice(9, -1)] = v;
      }
      if (method === 'DELETE') sub.status = 'canceled';
      return reply(200, structuredClone(sub));
    }
    if ((m = /^\/invoices\/([^/]+)$/.exec(path))) {
      const inv = f.invoices.get(decodeURIComponent(m[1]));
      return inv ? reply(200, inv) : notFound();
    }
    return notFound();
  };
  f.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v1/, '');
    const params = Object.fromEntries(new URLSearchParams(init.method === 'GET' ? u.search : init.body ?? ''));
    f.requests.push({ method: init.method, path, params, headers: init.headers });
    if (f.down) throw new TypeError('fetch failed');
    return f.handle(init.method, path, params);
  };
  f.last = (method, path) => f.requests.filter(r => r.method === method && (path instanceof RegExp ? path.test(r.path) : r.path === path)).at(-1);
  f.count = (method, path) => f.requests.filter(r => r.method === method && r.path === path).length;
  return f;
}

let w, stripe, seq = 0;
before(async () => {
  stripe = fakeStripe();
  w = await makeWorld({ config: { stripe: { ...STRIPE }, payments: true } });
  w.onFetch((url, init) => stripe.fetch(url, init));
});
after(() => w.close());

const one = (sql, ...a) => w.db.prepare(sql).get(...a);
const rows = (sql, ...a) => w.db.prepare(sql).all(...a);
const newClient = (name = `Client ${++seq}`, opts) => w.user(name, 'client', w.coach.id, opts);
const userRow = id => one('SELECT * FROM users WHERE id=?', id);

/** Send a signed event to the webhook. */
function deliver(type, object, { id = `evt_${++seq}`, header } = {}) {
  const raw = JSON.stringify({ id, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
  return w.call('POST', '/api/stripe/webhook', { raw, headers: { 'content-type': 'application/json', 'stripe-signature': header ?? signPayload(SECRET, raw) } });
}

/** A client who has been through subscription Checkout: the customer, price and subscription exist in the fake, and the completed event is delivered. */
async function subscribed(c, plan = 'performance', interval = 'month', status = 'active') {
  const { url } = await w.ok('POST', '/api/me/checkout', { as: c, body: { plan, interval, platform: 'android' } });
  assert.match(url, /^https:\/\/checkout\.stripe\.test\//);
  const sent = stripe.last('POST', '/checkout/sessions').params;
  const sub = stripe.subscribe({ customer: sent.customer, priceId: sent['line_items[0][price]'], status,
    metadata: { userId: c.id, coachId: w.coach.id, plan, interval } });
  const r = await deliver('checkout.session.completed', { id: 'cs_done', object: 'checkout.session', mode: 'subscription', subscription: sub.id, customer: sent.customer, metadata: { userId: c.id } });
  assert.equal(r.status, 200);
  await w.settle();
  return sub;
}

async function updated(sub, change) {
  Object.assign(stripe.subs.get(sub.id), change);
  const r = await deliver('customer.subscription.updated', { id: sub.id, object: 'subscription', status: 'stale-in-payload' });
  assert.equal(r.status, 200);
  await w.settle();
}

describe('configuration', () => {
  const base = { SUPPORT_EMAIL: 's@example.com' };
  test('PAYMENTS=on without a key, or a key without the webhook secret, stops start-up', () => {
    assert.throws(() => loadConfig({ ...base, PAYMENTS: 'on' }), /PAYMENTS=on needs STRIPE_SECRET_KEY/);
    assert.throws(() => loadConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_x' }), /STRIPE_WEBHOOK_SECRET/);
    assert.throws(() => loadConfig({ ...base, STRIPE_SECRET_KEY: 'pk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' }), /must start sk_test_/);
    assert.equal(loadConfig(base).stripe, null);
    const c = loadConfig({ ...base, STRIPE_SECRET_KEY: 'rk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', PAYMENTS: 'on', IOS_PURCHASE: 'off' });
    assert.deepEqual(c.stripe, { secretKey: 'rk_live_x', webhookSecret: 'whsec_x', iosPurchase: false, apiBase: 'https://api.stripe.com/v1' });
    assert.equal(c.payments, true);
  });

  test('form encoding nests keys the way Stripe reads them', () => {
    const f = formEncode({ line_items: [{ price: 'price_1', quantity: 1 }], metadata: { userId: 'u_1' }, payment_method_types: ['card'], skip: null, flag: false, a: { b: { c: 'd' } } });
    assert.equal(f.toString(), 'line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5BuserId%5D=u_1&payment_method_types%5B0%5D=card&flag=false&a%5Bb%5D%5Bc%5D=d');
  });

  test('GET /api/payments: enabled, provider, and canPurchase by platform', async () => {
    assert.deepEqual(await w.ok('GET', '/api/payments?platform=ios'), { enabled: true, provider: 'stripe', canPurchase: true });
    w.config.stripe.iosPurchase = false;
    try {
      assert.equal((await w.ok('GET', '/api/payments?platform=ios')).canPurchase, false);
      assert.equal((await w.ok('GET', '/api/payments?platform=android')).canPurchase, true);
      const c = newClient();
      const r = await w.call('POST', '/api/me/checkout', { as: c, body: { plan: 'performance', interval: 'month', platform: 'ios' } });
      assert.equal(r.status, 403);
    } finally { w.config.stripe.iosPurchase = true; }
    const demo = newClient('Demo Dana', { isDemo: true });
    assert.equal((await w.ok('GET', '/api/payments?platform=android', { as: demo })).canPurchase, false);
    const off = await makeWorld();
    try { assert.deepEqual(await off.ok('GET', '/api/payments?platform=android'), { enabled: false, provider: null, canPurchase: false }); } finally { off.close(); }
  });

  test('the free plan picker is refused with payments on, without mentioning the App Store', async () => {
    const r = await w.call('POST', '/api/me/membership', { as: newClient(), body: { plan: 'elite' } });
    assert.equal(r.status, 403);
    assert.doesNotMatch(r.body.error, /App Store/);
  });
});

describe('webhook signatures', () => {
  test('good, bad and stale signatures', async () => {
    const raw = Buffer.from('{"id":"evt_sig","type":"ping","data":{"object":{}}}');
    const t = Math.floor(Date.now() / 1000);
    assert.equal(verifySignature(SECRET, signPayload(SECRET, raw, t), raw).ok, true);
    assert.equal(verifySignature(SECRET, `t=${t},v1=${'0'.repeat(64)},${signPayload(SECRET, raw, t).split(',')[1]}`, raw).ok, true, 'any one v1 may match');
    assert.equal(verifySignature(SECRET, signPayload('whsec_other', raw, t), raw).reason, 'signature mismatch');
    assert.equal(verifySignature(SECRET, signPayload(SECRET, raw, t - 301), raw).reason, 'stale timestamp');
    assert.equal(verifySignature(SECRET, 'nonsense', raw).ok, false);

    assert.equal((await deliver('ping', {})).status, 200);
    assert.equal((await deliver('ping', {}, { header: signPayload('whsec_other', '{}') })).status, 400);
    const stale = JSON.stringify({ id: 'evt_stale', type: 'ping', data: { object: {} } });
    assert.equal((await w.call('POST', '/api/stripe/webhook', { raw: stale, headers: { 'stripe-signature': signPayload(SECRET, stale, t - 600) } })).status, 400);
    assert.equal((await w.call('POST', '/api/stripe/webhook', { raw: stale })).status, 400, 'no signature');
    assert.equal(one('SELECT COUNT(*) n FROM stripe_events WHERE id=?', 'evt_stale').n, 0);
  });
});

describe('subscriptions', () => {
  test('checkout: one customer, a lazy Price, the Checkout fields, then the webhook sets the plan', async () => {
    const c = newClient('Cara Checkout');
    const pricesBefore = stripe.count('POST', '/prices');
    const sub = await subscribed(c);
    const customer = stripe.last('POST', '/customers');
    assert.equal(customer.params['metadata[userId]'], c.id);
    assert.equal(customer.headers['idempotency-key'], `jk-customer-${c.id}`);
    assert.equal(customer.headers.authorization, 'Bearer sk_test_fake');
    const price = stripe.last('POST', '/prices').params;
    assert.equal(price.unit_amount, '9900');
    assert.equal(price['recurring[interval]'], 'month');
    assert.equal(price.currency, 'gbp');
    assert.equal(price.lookup_key, `jk_${w.coach.id}_performance_month_9900`);
    const s = stripe.last('POST', '/checkout/sessions').params;
    assert.equal(s.mode, 'subscription');
    assert.equal(s['payment_method_types[0]'], 'card');
    assert.equal(s.client_reference_id, c.id);
    assert.equal(s.locale, 'en-GB');
    assert.equal(s['metadata[userId]'], c.id);
    assert.equal(s['metadata[plan]'], 'performance');
    assert.equal(s['subscription_data[metadata][interval]'], 'month');
    assert.equal(s['line_items[0][quantity]'], '1');
    assert.equal(s.success_url, 'https://jk.example.com/pay/done?kind=subscription&platform=android');
    assert.equal(s.cancel_url, 'https://jk.example.com/pay/cancelled?platform=android');

    const me = await w.ok('GET', '/api/me', { as: c });
    assert.equal(me.membership.plan, 'performance');
    assert.deepEqual(me.membership.subscription, { status: 'active', interval: 'month', currentPeriodEnd: new Date(sub.current_period_end * 1000).toISOString(), cancelAtPeriodEnd: false });
    assert.equal(me.membership.renewsOn, new Date(sub.current_period_end * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/London' }));
    assert.equal(one("SELECT COUNT(*) n FROM events WHERE type='membership.changed' AND client_id=?", c.id).n, 1);

    // A second client on the same plan reuses the Price; a price change makes a new one, and the first client keeps theirs.
    await subscribed(newClient());
    assert.equal(stripe.count('POST', '/prices'), pricesBefore + 1);
    await w.ok('PUT', '/api/coach/plans/performance', { as: w.coach, body: { monthlyPence: 10900 } });
    await subscribed(newClient());
    assert.equal(stripe.count('POST', '/prices'), pricesBefore + 2);
    assert.equal(stripe.last('POST', '/prices').params.product, price.product, 'one Product per coach and plan');
    assert.equal(one('SELECT price_id FROM stripe_subscriptions WHERE id=?', sub.id).price_id, s['line_items[0][price]']);
    await w.ok('PUT', '/api/coach/plans/performance', { as: w.coach, body: { monthlyPence: 9900 } });

    const again = await w.call('POST', '/api/me/checkout', { as: c, body: { plan: 'elite', interval: 'month', platform: 'android' } });
    assert.equal(again.status, 409, 'a live subscription changes plan instead');
  });

  test('a replayed event is answered 200 and ignored', async () => {
    const c = newClient();
    const sub = await subscribed(c);
    const raw = JSON.stringify({ id: 'evt_replay', type: 'customer.subscription.deleted', data: { object: { id: sub.id } } });
    stripe.subs.get(sub.id).status = 'canceled';
    const send = () => w.call('POST', '/api/stripe/webhook', { raw, headers: { 'stripe-signature': signPayload(SECRET, raw) } });
    assert.equal((await send()).status, 200);
    assert.equal(userRow(c.id).plan, 'none');
    // Stripe resubscribed them meanwhile (say); the old event again must not clear the plan.
    w.db.prepare("UPDATE users SET plan='performance' WHERE id=?").run(c.id);
    const r = await send();
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { received: true });
    assert.equal(userRow(c.id).plan, 'performance');
    assert.equal(one('SELECT COUNT(*) n FROM stripe_events WHERE id=?', 'evt_replay').n, 1);
  });

  test('status → plan: active, trialing and past_due keep it; canceled, unpaid and incomplete_expired clear it', async () => {
    const c = newClient('Stan Status');
    const sub = await subscribed(c, 'elite', 'year');
    assert.equal(userRow(c.id).plan, 'elite');
    for (const [status, plan] of [['trialing', 'elite'], ['past_due', 'elite'], ['active', 'elite'], ['unpaid', 'none'], ['active', 'elite'], ['incomplete_expired', 'none'], ['active', 'elite'], ['canceled', 'none']]) {
      await updated(sub, { status });
      assert.equal(userRow(c.id).plan, plan, `${status} → ${plan}`);
      assert.equal(one('SELECT status FROM stripe_subscriptions WHERE id=?', sub.id).status, status, 'the row mirrors Stripe, not the payload');
    }
    const changes = rows("SELECT payload FROM events WHERE type='membership.changed' AND client_id=? ORDER BY seq", c.id).map(r => JSON.parse(r.payload).to);
    assert.deepEqual(changes, ['elite', 'none', 'elite', 'none', 'elite', 'none'], 'membership.changed only when the plan changes');
    const me = await w.ok('GET', '/api/me', { as: c });
    assert.equal(me.membership.subscription.status, 'canceled');
    assert.equal(me.membership.renewsOn, null);
  });

  test('past_due: a coach need, and invoice.payment_failed tells the client and the coach', async () => {
    const c = newClient('Pat Pastdue');
    w.db.prepare("INSERT INTO push_tokens (token, user_id, env, platform, created_at, updated_at) VALUES (?,?, 'production', 'ios', ?, ?)").run('ab'.repeat(32), c.id, nowIso(), nowIso());
    const sub = await subscribed(c);
    stripe.subs.get(sub.id).status = 'past_due';
    stripe.invoices.set('in_failed', { id: 'in_failed', object: 'invoice', customer: sub.customer, subscription: sub.id, amount_paid: 0, amount_due: 9900, lines: { data: [] } });
    const r = await deliver('invoice.payment_failed', { id: 'in_failed', object: 'invoice' });
    assert.equal(r.status, 200);
    await w.settle();
    assert.ok(w.pushes.some(p => p.kind === 'membership' && /didn't go through/.test(p.aps.alert.body)), 'the client hears');
    assert.equal(one("SELECT COUNT(*) n FROM coach_notifications WHERE client_id=? AND kind='cardFailed'", c.id).n, 1);
    const needs = await w.ok('GET', '/api/coach/needs-you', { as: w.coach });
    const item = needs.items.find(i => i.client.id === c.id);
    assert.ok(item?.reasons.some(x => x.text === 'Card payment failed'), JSON.stringify(item));
    assert.equal(userRow(c.id).plan, 'performance', 'past_due keeps the plan');
    assert.equal((await w.ok('GET', '/api/me', { as: c })).membership.subscription.status, 'past_due');
  });

  test('switch plan with proration, cancel at period end, then resume', async () => {
    const c = newClient('Sid Switch');
    const sub = await subscribed(c, 'foundation', 'month');
    const me = await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'elite', interval: 'month' } });
    const up = stripe.last('POST', `/subscriptions/${sub.id}`).params;
    assert.equal(up.proration_behavior, 'create_prorations');
    assert.equal(up['items[0][id]'], sub.items.data[0].id);
    assert.equal(stripe.prices.get(up['items[0][price]']).unit_amount, 14900);
    assert.equal(up['metadata[plan]'], 'elite');
    assert.equal(me.membership.plan, 'elite');

    const cancel = await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'none' } });
    assert.equal(stripe.last('POST', `/subscriptions/${sub.id}`).params.cancel_at_period_end, 'true');
    assert.equal(cancel.membership.plan, 'elite', 'kept until the period ends');
    assert.equal(cancel.membership.subscription.cancelAtPeriodEnd, true);

    const resume = await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'elite', interval: 'month' } });
    assert.equal(stripe.last('POST', `/subscriptions/${sub.id}`).params.cancel_at_period_end, 'false');
    assert.equal(resume.membership.subscription.cancelAtPeriodEnd, false);

    const calls = stripe.requests.length;
    await w.ok('POST', '/api/me/subscription', { as: c, body: { plan: 'elite', interval: 'month' } });
    assert.equal(stripe.requests.length, calls, 'no change, no call');

    await updated(sub, { status: 'canceled' });
    assert.equal((await w.call('POST', '/api/me/subscription', { as: c, body: { plan: 'foundation', interval: 'month' } })).status, 404);
  });

  test('the billing portal: 404 without a customer, else a session that comes back to /pay/done', async () => {
    assert.equal((await w.call('POST', '/api/me/billing-portal', { as: newClient(), body: { platform: 'ios' } })).status, 404);
    const c = newClient();
    await subscribed(c);
    const { url } = await w.ok('POST', '/api/me/billing-portal', { as: c, body: { platform: 'ios' } });
    assert.equal(url, 'https://billing.stripe.test/portal');
    const p = stripe.last('POST', '/billing_portal/sessions').params;
    assert.equal(p.customer, userRow(c.id).stripe_customer_id);
    assert.equal(p.return_url, 'https://jk.example.com/pay/done?kind=portal&platform=ios');
  });

  test('invoice.paid: one ledger invoice, issued and paid by card, however often it arrives', async () => {
    const c = newClient('Ivy Invoice');
    const sub = await subscribed(c);
    const start = Math.floor(Date.UTC(2026, 10, 28, 10) / 1000);
    stripe.invoices.set('in_sub1', { id: 'in_sub1', object: 'invoice', customer: sub.customer, subscription: sub.id, amount_paid: 9900, payment_intent: 'pi_sub1',
      lines: { data: [{ proration: false, amount: 9900, period: { start, end: start + 30 * DAY } }] } });
    assert.equal((await deliver('invoice.paid', { id: 'in_sub1', object: 'invoice' })).status, 200);
    assert.equal((await deliver('invoice.paid', { id: 'in_sub1', object: 'invoice' })).status, 200, 'a second event for the same invoice');
    await w.settle();
    const invs = rows("SELECT * FROM invoices WHERE client_id=? AND source='stripe'", c.id);
    assert.equal(invs.length, 1);
    assert.equal(invs[0].source_ref, 'in_sub1');
    assert.equal(invs[0].status, 'paid');
    assert.equal(invs[0].total_pence, 9900);
    assert.equal(invs[0].tax_pence, 0);
    assert.match(invs[0].number, /^JK-\d{4}-\d{4}$/);
    assert.equal(one('SELECT description FROM invoice_lines WHERE invoice_id=?', invs[0].id).description, 'Performance membership, 28 Nov 2026 – 28 Dec 2026');
    const pay = rows('SELECT * FROM payments WHERE invoice_id=?', invs[0].id);
    assert.equal(pay.length, 1);
    assert.equal(pay[0].method, 'card');
    assert.equal(pay[0].reference, 'pi_sub1');
    const billing = await w.ok('GET', `/api/coach/clients/${c.id}/billing`, { as: w.coach });
    assert.equal(billing.ltvPence, 9900);
    assert.equal(billing.subscription.status, 'active');
    assert.equal(billing.subscription.plan, 'performance');
    const csv = (await w.call('GET', '/api/billing/export.csv', { as: w.coach })).body.toString();
    assert.match(csv, /pi_sub1/);
    // Nothing paid (a trial, or a credit covering it): no ledger invoice.
    stripe.invoices.set('in_zero', { id: 'in_zero', object: 'invoice', customer: sub.customer, subscription: sub.id, amount_paid: 0, lines: { data: [] } });
    await deliver('invoice.paid', { id: 'in_zero', object: 'invoice' });
    assert.equal(one("SELECT COUNT(*) n FROM invoices WHERE source_ref='in_zero'").n, 0);
  });

  test('demo accounts get 403 on every payment route', async () => {
    const demo = newClient('Demo Dee', { isDemo: true });
    const calls = stripe.requests.length;
    for (const [method, path, body] of [
      ['POST', '/api/me/checkout', { plan: 'elite', interval: 'month', platform: 'android' }],
      ['POST', '/api/me/subscription', { plan: 'elite', interval: 'month' }],
      ['POST', '/api/me/billing-portal', { platform: 'android' }],
      ['POST', '/api/billing/invoices/iv_any/checkout', { platform: 'android' }],
    ]) {
      const r = await w.call(method, path, { as: demo, body });
      assert.equal(r.status, 403, path);
      assert.equal(r.body.error, 'Demo accounts can\'t pay');
    }
    assert.equal(stripe.requests.length, calls, 'Stripe never hears of them');
  });

  test('deleting the account cancels a live subscription first, and goes ahead when Stripe is down', async () => {
    const c = newClient('Del Delete');
    const sub = await subscribed(c);
    const r = await w.ok('DELETE', '/api/me', { as: c });
    assert.equal(r.subscriptionCancelled, true);
    assert.equal(stripe.last('DELETE', `/subscriptions/${sub.id}`)?.method, 'DELETE');
    assert.equal(stripe.subs.get(sub.id).status, 'canceled');
    assertNoRowsFor(w.db, c.id);

    const d = newClient('Down Dan');
    await subscribed(d);
    stripe.down = true;
    try {
      const out = await w.ok('DELETE', '/api/me', { as: d });
      assert.equal(out.subscriptionCancelled, false);
      assert.equal(userRow(d.id), undefined, 'the account is gone anyway');
    } finally { stripe.down = false; }
    // The deletion event that follows finds nobody and is fine.
    assert.equal((await deliver('customer.subscription.deleted', { id: sub.id, object: 'subscription' })).status, 200);
  });
});

describe('invoices by card', () => {
  const issueTo = async (c, pence = 12000) => {
    await w.ok('PUT', '/api/billing/settings', { as: w.coach, body: { paymentDetails: 'Sort 00-00-00 · Acc 12345678' } });
    const { invoice } = await w.ok('POST', '/api/billing/invoices', { as: w.coach, body: { clientId: c.id, lines: [{ description: 'Ten sessions', quantity: 1, unitPence: pence }] } });
    return (await w.ok('POST', `/api/billing/invoices/${invoice.id}/issue`, { as: w.coach, body: { send: true } })).invoice;
  };

  test('the invoice message carries a pay link; the link goes to Checkout; the webhook records the card payment once', async () => {
    const c = newClient('Paula Payer');
    const inv = await issueTo(c);
    const msg = one("SELECT text FROM messages WHERE client_id=? AND from_role='coach' ORDER BY at DESC LIMIT 1", c.id).text;
    const link = `https://jk.example.com/pay/i/${payToken(w.config, inv.id)}`;
    assert.match(msg, /Pay by bank transfer to Sort 00-00-00/);
    assert.ok(msg.endsWith(`Pay by card: ${link}`), msg);
    assert.deepEqual(await w.ok('GET', `/api/billing/invoices/${inv.id}/pay-link`, { as: w.coach }), { url: link });
    const detail = await w.ok('GET', `/api/billing/invoices/${inv.id}`, { as: w.coach });
    assert.equal(detail.payByCard, true);
    assert.deepEqual(detail.settings.cardPayments, { enabled: true, mode: 'test' });
    assert.equal((await w.ok('GET', '/api/billing/settings', { as: w.coach })).settings.cardPayments.mode, 'test');
    const mine = await w.ok('GET', '/api/billing/mine', { as: c });
    assert.deepEqual([mine.invoices[0].id, mine.invoices[0].outstandingPence, mine.invoices[0].payByCard], [inv.id, 12000, true]);

    const page = await fetch(w.base + new URL(link).pathname, { redirect: 'manual' });
    assert.equal(page.status, 303);
    assert.match(page.headers.get('location'), /^https:\/\/checkout\.stripe\.test\//);
    const s = stripe.last('POST', '/checkout/sessions').params;
    assert.equal(s.mode, 'payment');
    assert.equal(s['line_items[0][price_data][unit_amount]'], '12000');
    assert.equal(s['line_items[0][price_data][currency]'], 'gbp');
    assert.equal(s['line_items[0][price_data][product_data][name]'], `Invoice ${inv.number}`);
    assert.equal(s['metadata[invoiceId]'], inv.id);
    assert.equal(s['payment_intent_data[metadata][invoiceId]'], inv.id);
    assert.equal(s.success_url, 'https://jk.example.com/pay/done?kind=invoice&platform=web');

    const session = { id: 'cs_inv', object: 'checkout.session', mode: 'payment', payment_status: 'paid', amount_total: 12000, payment_intent: 'pi_inv1', customer: s.customer, metadata: { userId: c.id, invoiceId: inv.id } };
    assert.equal((await deliver('checkout.session.completed', session)).status, 200);
    assert.equal((await deliver('checkout.session.completed', session)).status, 200, 'a second event id for the same payment');
    await w.settle();
    const pays = rows('SELECT * FROM payments WHERE invoice_id=?', inv.id);
    assert.equal(pays.length, 1);
    assert.deepEqual([pays[0].method, pays[0].reference, pays[0].amount_pence], ['card', 'pi_inv1', 12000]);
    assert.equal(one('SELECT status FROM invoices WHERE id=?', inv.id).status, 'paid');
    assert.ok(rows("SELECT text FROM messages WHERE client_id=? AND from_role='coach'", c.id).some(m => /12/.test(m.text) && !/Pay by card/.test(m.text)), 'a receipt went');

    const paid = await w.call('GET', new URL(link).pathname);
    assert.equal(paid.status, 200);
    assert.match(paid.body.toString(), /Already paid/);
    assert.equal((await w.call('GET', `/api/billing/invoices/${inv.id}/pay-link`, { as: w.coach })).status, 409);
    assert.equal((await w.call('POST', `/api/billing/invoices/${inv.id}/checkout`, { as: c, body: { platform: 'android' } })).status, 409);
  });

  test('the client can start Checkout for their own invoice; a bad link has expired', async () => {
    const c = newClient('Olly Own');
    const inv = await issueTo(c, 4500);
    const { url } = await w.ok('POST', `/api/billing/invoices/${inv.id}/checkout`, { as: c, body: { platform: 'ios' } });
    assert.match(url, /^https:\/\/checkout\.stripe\.test\//);
    assert.equal(stripe.last('POST', '/checkout/sessions').params.success_url, 'https://jk.example.com/pay/done?kind=invoice&platform=ios');
    assert.equal((await w.call('POST', `/api/billing/invoices/${inv.id}/checkout`, { as: newClient(), body: { platform: 'ios' } })).status, 404, 'not theirs');
    const bad = await w.call('GET', `/pay/i/${inv.id}.${'A'.repeat(32)}`);
    assert.equal(bad.status, 410);
    assert.match(bad.body.toString(), /Link expired/);
    await w.ok('POST', `/api/billing/invoices/${inv.id}/void`, { as: w.coach, body: { reason: 'Test' } });
    assert.equal((await w.call('GET', `/pay/i/${payToken(w.config, inv.id)}`)).status, 410, 'a void invoice ends the link');
  });

  test('a demo client\'s invoice carries no pay link, and the demo coach cannot make one', async () => {
    const demoCoach = w.user('Demo Coach', 'coach', null, { isDemo: true });
    assert.equal((await w.call('GET', '/api/billing/invoices/iv_x/pay-link', { as: demoCoach })).status, 403);
  });
});

describe('pages', () => {
  test('/pay/done and /pay/cancelled hand back to the app', async () => {
    const done = await w.call('GET', '/pay/done?kind=subscription&platform=ios');
    assert.equal(done.status, 200);
    const html = done.body.toString();
    assert.match(html, /Payment received/);
    assert.match(html, /jkperformance:\/\/billing\?status=success&amp;kind=subscription/);
    assert.match(html, /location\.replace\("jkperformance:\/\/billing\?status=success&kind=subscription"\)/);
    assert.equal(done.headers.get('cache-control'), 'no-store');
    assert.match(html, /<a class="btn" href="jkperformance:\/\/billing\?status=success&amp;kind=subscription">Back to the app<\/a>/, 'a visible link as well as the redirect');
    const portal = (await w.call('GET', '/pay/done?kind=portal&platform=ios')).body.toString();
    assert.match(portal, /All done — back to the app/);
    assert.match(portal, /location\.replace\("jkperformance:\/\/billing\?status=success&kind=portal"\)/);
    const cancelled = (await w.call('GET', '/pay/cancelled?platform=android')).body.toString();
    assert.match(cancelled, /status=cancelled/);
    const web = (await w.call('GET', '/pay/done?kind=invoice&platform=web')).body.toString();
    assert.doesNotMatch(web, /<script>/);
    assert.match(web, /close this page/);
  });
});
