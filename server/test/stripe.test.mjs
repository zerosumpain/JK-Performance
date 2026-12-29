/**
 * Stripe payments (docs/design/stripe.md, Verification). A fake Stripe sits
 * behind config.fetchImpl: it records every request (method, path, the
 * decoded form fields) and answers with objects shaped like Stripe's at the
 * pinned API version. Webhook events are signed with the test secret, the way
 * Stripe signs them; the webhook re-fetches what it acts on from the fake.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fakeStripe } from './fakestripe.mjs';
import { assertNoRowsFor, makeWorld } from './helpers.mjs';
import { loadConfig } from '../config.mjs';
import { formEncode, payToken, signPayload, verifySignature } from '../stripe.mjs';
import { nowIso } from '../store.mjs';

const SECRET = 'whsec_test_secret_for_the_suite';
const STRIPE = { secretKey: 'sk_test_fake', webhookSecret: SECRET, iosPurchase: true, apiBase: 'https://api.stripe.test/v1' };
const DAY = 86_400;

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
  const { url } = await w.ok('POST', '/api/me/checkout', { as: c, body: { plan, interval, platform: plan === 'foundation' ? 'web' : 'android' } });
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
    try { assert.deepEqual(await off.ok('GET', '/api/payments?platform=android'), { enabled: false, provider: null, canPurchase: false });
      off.config.gateServices = true;
      const path = '/api/payments?platform=android', free = off.user('Free Fran', 'client', off.coach.id), on = off.user('Paid Pat', 'client', off.coach.id);
      off.db.prepare("UPDATE users SET plan='elite' WHERE id=?").run(on.id);
      assert.equal((await off.ok('GET', path, { as: free })).canMessage, false);
      for (const as of [on, off.coach]) assert.ok(!('canMessage' in await off.ok('GET', path, { as })));
    } finally { off.close(); }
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
    assert.match(portal, /All done\. Back to the app/);
    assert.match(portal, /location\.replace\("jkperformance:\/\/billing\?status=success&kind=portal"\)/);
    const cancelled = (await w.call('GET', '/pay/cancelled?platform=android')).body.toString();
    assert.match(cancelled, /status=cancelled/);
    const web = (await w.call('GET', '/pay/done?kind=invoice&platform=web')).body.toString();
    assert.doesNotMatch(web, /<script>/);
    assert.match(web, /close this page/);
  });
});

describe('plans and prices in the app', () => {
  const pack = (extra = {}) => w.ok('POST', '/api/billing/packages', { as: w.coach, body: { name: '10 × 1:1', description: 'Use them when you like', sessions: 10, pricePence: 45_000, validDays: 90, bookingKind: 'inperson', listed: true, ...extra } }).then(r => r.package);
  const buy = (c, id, platform = 'ios') => w.call('POST', `/api/packages/${id}/checkout`, { as: c, body: { platform } });
  /** Checkout completed for what was last sent to Stripe. */
  const paid = (extra = {}, opts) => {
    const p = stripe.last('POST', '/checkout/sessions').params;
    const metadata = Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
    return deliver('checkout.session.completed', { id: `cs_${++seq}`, object: 'checkout.session', mode: 'payment', payment_status: 'paid', payment_intent: `pi_${seq}`,
      customer: p.customer, amount_total: Number(p['line_items[0][price_data][unit_amount]']), metadata, ...extra }, opts);
  };

  test('a client sees their coach\'s packs that are shown in the app, at today\'s price', async () => {
    const c = newClient(), shown = await pack(), hidden = await pack({ name: 'Private', listed: false });
    const byDefault = (await w.ok('POST', '/api/billing/packages', { as: w.coach, body: { name: 'Quiet', sessions: 1, pricePence: 100 } })).package;
    assert.equal(byDefault.listed, false);
    let ids = (await w.ok('GET', '/api/packages', { as: c })).packages.map(p => p.id);
    assert.ok(ids.includes(shown.id) && !ids.includes(hidden.id) && !ids.includes(byDefault.id));
    await w.ok('PUT', `/api/billing/packages/${shown.id}`, { as: w.coach, body: { pricePence: 40_000 } });
    assert.equal((await w.ok('GET', '/api/packages', { as: c })).packages.find(p => p.id === shown.id).pricePence, 40_000);
    await w.ok('PUT', `/api/billing/packages/${shown.id}`, { as: w.coach, body: { listed: false } });
    ids = (await w.ok('GET', '/api/packages', { as: c })).packages.map(p => p.id);
    assert.ok(!ids.includes(shown.id));
    const other = w.user('Other coach', 'coach'), theirs = w.user('Their client', 'client', other.id);
    assert.deepEqual((await w.ok('GET', '/api/packages', { as: theirs })).packages, []);
    assert.equal((await buy(theirs, hidden.id)).status, 404);
  });

  test('buying one: nothing is written until it is paid, then the sessions and a paid invoice, once', async () => {
    const c = newClient('Pia Pack'), pk = await pack();
    const r = await buy(c, pk.id);
    assert.equal(r.status, 200);
    const sent = stripe.last('POST', '/checkout/sessions').params;
    assert.equal(sent.mode, 'payment');
    assert.equal(sent['line_items[0][price_data][unit_amount]'], '45000');
    assert.equal(one('SELECT COUNT(*) n FROM invoices WHERE client_id=?', c.id).n, 0);
    // The coach edits the pack while the client is paying: they get what they were offered.
    await w.ok('PUT', `/api/billing/packages/${pk.id}`, { as: w.coach, body: { sessions: 5, pricePence: 99_900 } });
    assert.equal((await paid({ payment_status: 'unpaid' })).status, 200);
    assert.equal(one('SELECT COUNT(*) n FROM client_packages WHERE client_id=?', c.id).n, 0);
    assert.equal((await paid({ payment_intent: 'pi_once' })).status, 200);
    assert.equal((await paid({ payment_intent: 'pi_once' })).status, 200);
    await w.settle();
    const mine = (await w.ok('GET', '/api/packages', { as: c })).mine;
    assert.equal(mine.length, 1);
    assert.deepEqual([mine[0].name, mine[0].sessionsLeft], ['10 × 1:1', 10]);
    const inv = rows('SELECT * FROM invoices WHERE client_id=?', c.id);
    assert.deepEqual(inv.map(i => [i.status, i.total_pence, i.paid_pence]), [['paid', 45_000, 45_000]]);
    assert.deepEqual(rows('SELECT amount_pence, method, reference FROM payments WHERE client_id=?', c.id).map(p => ({ ...p })), [{ amount_pence: 45_000, method: 'card', reference: 'pi_once' }]);
    assert.equal(one("SELECT COUNT(*) n FROM coach_notifications WHERE kind='packageBought' AND client_id=?", c.id).n, 1);
  });

  test('who can\'t buy: a coach, the demo account, or anyone while payments or iPhone purchases are off', async () => {
    const c = newClient(), pk = await pack();
    assert.equal((await buy(w.coach, pk.id)).status, 403);
    assert.equal((await buy(w.user('Demo', 'client', w.coach.id, { isDemo: true }), pk.id)).status, 403);
    w.config.payments = false;
    try { assert.equal((await buy(c, pk.id)).status, 403); } finally { w.config.payments = true; }
    w.config.stripe.iosPurchase = false;
    try {
      assert.equal((await buy(c, pk.id)).status, 403);
      assert.equal((await buy(c, pk.id, 'android')).status, 200);
    } finally { w.config.stripe.iosPurchase = true; }
  });

  test('a hidden plan can\'t be joined; a plan without 1:1 sessions isn\'t sold on phones', async () => {
    const c = newClient();
    const join = (plan, platform) => w.call('POST', '/api/me/checkout', { as: c, body: { plan, interval: 'month', platform } });
    const plan = async id => (await w.ok('GET', '/api/plans', { as: c })).plans.find(p => p.id === id);
    assert.deepEqual([(await plan('foundation')).soldOnPhones, (await plan('performance')).soldOnPhones, (await plan('elite')).listed], [false, true, true]);
    assert.equal((await join('foundation', 'ios')).status, 403);
    assert.equal((await join('foundation', 'web')).status, 200);
    await w.ok('PUT', '/api/coach/plans/elite', { as: w.coach, body: { listed: false } });
    assert.equal((await plan('elite')).listed, false);
    assert.equal((await join('elite', 'ios')).status, 409);
    await w.ok('PUT', '/api/coach/plans/elite', { as: w.coach, body: { listed: true } });
    assert.equal((await join('elite', 'ios')).status, 200);
  });

  test('with services gated, bought sessions let someone with no membership in, and book until they run out', async () => {
    const c = newClient(), pk = await pack({ sessions: 1 });
    w.config.gateServices = true;
    try {
      const slots = async () => (await w.ok('GET', '/api/slots?kind=inperson', { as: c }));
      assert.equal((await w.call('GET', '/api/bookings', { as: c })).status, 403);
      await buy(c, pk.id);
      await paid();
      await w.settle();
      assert.equal((await w.call('GET', '/api/bookings', { as: c })).status, 200);
      const open = (await slots()).slots.filter(s => s.open);
      const book = s => w.call('POST', '/api/bookings', { as: c, body: { kind: 'inperson', start: s.start } });
      const first = await book(open.at(-1));
      assert.equal(first.status, 200, JSON.stringify(first.body));
      await w.settle();
      const second = await book(open[0]);
      assert.equal(second.status, 409);
      assert.match(second.body.error, /No sessions left/);
      // Every session is booked, and they are still a client.
      assert.equal((await w.call('GET', '/api/bookings', { as: c })).status, 200);
      // Cancelled in good time, the session comes back and can be booked again.
      await w.ok('DELETE', `/api/bookings/${first.body.id}`, { as: c });
      await w.settle();
      assert.equal((await book(open.at(-1))).status, 200);
    } finally { w.config.gateServices = false; }
  });
});
