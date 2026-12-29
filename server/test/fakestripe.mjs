/**
 * A fake Stripe for the tests (stripe.test.mjs, sessionplan.test.mjs), behind
 * config.fetchImpl: it records every request (method, path, the decoded form
 * fields, the headers) and answers with objects shaped like Stripe's at the
 * pinned API version. Not a test file itself (no .test.mjs).
 */
import assert from 'node:assert/strict';

export const DAY = 86_400;

/** The fake Stripe. `down = true` makes every call fail as if Stripe were unreachable. */
export function fakeStripe() {
  const f = { requests: [], customers: new Map(), products: new Map(), prices: new Map(), sessions: new Map(), subs: new Map(), invoices: new Map(), invoiceItems: [], down: false, n: 0 };
  const id = p => `${p}_${++f.n}`;
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const notFound = () => reply(404, { error: { type: 'invalid_request_error', message: 'No such object' } });
  f.price = (pid, { amount, interval, count = 1, product = 'prod_x', metadata = {} }) => ({ id: pid, object: 'price', product, unit_amount: amount, currency: 'gbp', type: interval ? 'recurring' : 'one_time', recurring: interval ? { interval, interval_count: count } : null, metadata, active: true });
  /** What Stripe holds after a subscription Checkout completes. */
  f.subscribe = ({ customer, priceId, metadata, status = 'active', periodEnd = Math.floor(Date.now() / 1000) + 30 * DAY, quantity = 1, card = 'pm_card_visa' }) => {
    const sid = id('sub');
    const sub = { id: sid, object: 'subscription', customer, status, metadata, cancel_at_period_end: false, cancel_at: null, current_period_end: periodEnd,
      default_payment_method: card, items: { data: [{ id: id('si'), price: f.prices.get(priceId), quantity }] } };
    f.subs.set(sid, sub);
    return sub;
  };
  /** The end of the period a price's time covers from `start` (unix), as Stripe counts it: whole weeks, or calendar months. */
  f.periodEnd = (price, start) => {
    const { interval, interval_count: n } = price.recurring;
    if (interval === 'week') return start + 7 * n * DAY;
    const d = new Date(start * 1000), day = d.getUTCDate(), months = interval === 'year' ? 12 * n : n;
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
    return d.getTime() / 1000;
  };
  f.handle = (method, path, params) => {
    let m;
    if (method === 'POST' && path === '/customers') {
      const c = { id: id('cus'), object: 'customer', name: params.name, email: params.email, metadata: { userId: params['metadata[userId]'] } };
      f.customers.set(c.id, c);
      return reply(200, c);
    }
    if (method === 'POST' && path === '/coupons') return reply(200, { id: id('coupon'), object: 'coupon', amount_off: Number(params.amount_off), duration: params.duration });
    if (method === 'GET' && path === '/prices') {
      const key = params['lookup_keys[0]'];
      return reply(200, { object: 'list', data: [...f.prices.values()].filter(p => p.lookup_key === key) });
    }
    if (method === 'POST' && path === '/products') {
      const p = { id: id('prod'), object: 'product', name: params.name };
      f.products.set(p.id, p);
      return reply(200, p);
    }
    if ((m = /^\/products\/([^/]+)$/.exec(path)) && method === 'POST') {
      const p = f.products.get(decodeURIComponent(m[1]));
      return p ? reply(200, Object.assign(p, { name: params.name })) : notFound();
    }
    if (method === 'POST' && path === '/prices') {
      const p = { ...f.price(id('price'), { amount: Number(params.unit_amount), interval: params['recurring[interval]'], count: Number(params['recurring[interval_count]'] ?? 1), product: params.product,
        metadata: { plan: params['metadata[plan]'], interval: params['metadata[interval]'], coachId: params['metadata[coachId]'] } }), lookup_key: params.lookup_key };
      f.prices.set(p.id, p);
      return reply(200, p);
    }
    if (method === 'POST' && path === '/checkout/sessions') {
      // Stripe refuses a recurring price in a payment, and a subscription without one.
      const priced = Object.entries(params).filter(([k]) => /^line_items\[\d+\]\[price\]$/.test(k)).map(([, v]) => f.prices.get(v));
      if (params.mode === 'payment' && priced.some(p => p?.recurring) || params.mode === 'subscription' && !priced.some(p => p?.recurring)) return reply(400, { error: { type: 'invalid_request_error', message: `The price does not fit mode ${params.mode}` } });
      const s = { id: id('cs'), object: 'checkout.session', url: `https://checkout.stripe.test/${f.n}`, mode: params.mode, status: 'open', customer: params.customer };
      f.sessions.set(s.id, { ...s, params });
      return reply(200, s);
    }
    if ((m = /^\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(path))) {
      const s = f.sessions.get(decodeURIComponent(m[1]));
      if (!s) return notFound();
      if (!m[2]) return reply(200, s);
      // Only a page nobody has paid on can be closed.
      if (method !== 'POST' || s.status !== 'open') return reply(400, { error: { type: 'invalid_request_error', message: 'Only Checkout Sessions with a status in ["open"] can be expired.' } });
      s.status = 'expired';
      return reply(200, s);
    }
    if (method === 'POST' && path === '/subscriptions') {
      const metadata = {};
      for (const [k, v] of Object.entries(params)) if (k.startsWith('metadata[')) metadata[k.slice(9, -1)] = v;
      const sub = f.subscribe({ customer: params.customer, priceId: params['items[0][price]'], metadata, quantity: Number(params['items[0][quantity]'] ?? 1), card: params.default_payment_method });
      return reply(200, structuredClone(sub));
    }
    if ((m = /^\/customers\/([^/]+)$/.exec(path)) && method === 'GET') {
      const c = f.customers.get(decodeURIComponent(m[1]));
      return c ? reply(200, c) : notFound();
    }
    if (method === 'POST' && path === '/invoiceitems') {
      const item = { id: id('ii'), object: 'invoiceitem', ...params };
      f.invoiceItems.push(item);
      return reply(200, item);
    }
    if (method === 'POST' && path === '/billing_portal/sessions') return reply(200, { id: id('bps'), url: 'https://billing.stripe.test/portal', return_url: params.return_url });
    if ((m = /^\/subscriptions\/([^/]+)$/.exec(path))) {
      const sub = f.subs.get(decodeURIComponent(m[1]));
      if (!sub) return notFound();
      if (method === 'POST') {
        if (params.cancel_at_period_end !== undefined) sub.cancel_at_period_end = params.cancel_at_period_end === 'true';
        if (params.cancel_at !== undefined) sub.cancel_at = params.cancel_at === '' ? null : Number(params.cancel_at);
        if (params['items[0][quantity]'] !== undefined) {
          assert.equal(params['items[0][id]'], sub.items.data[0].id, 'the quantity change names the existing item');
          sub.items.data[0].quantity = Number(params['items[0][quantity]']);
        }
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
    const params = Object.fromEntries(new URLSearchParams(['GET', 'DELETE'].includes(init.method) ? u.search : init.body ?? ''));
    f.requests.push({ method: init.method, path, params, headers: init.headers });
    if (f.down) throw new TypeError('fetch failed');
    return f.handle(init.method, path, params);
  };
  f.last = (method, path) => f.requests.filter(r => r.method === method && (path instanceof RegExp ? path.test(r.path) : r.path === path)).at(-1);
  f.count = (method, path) => f.requests.filter(r => r.method === method && r.path === path).length;
  return f;
}

