/*
 * WP3 Billing: shared desk pieces (docs/design/desk-v2.md F9–F12). Status
 * pills (always a word and a glyph), the line editor with drag (and keyboard)
 * reordering, the payment, credit-note and refund sheets, the CSV download
 * and the quick-create invoice wizard. Everything goes through h() with
 * textContent; money is integer pence and shown with fmtMoney.
 */
import {
  addDays, addTo, api, apiBlob, avatar, busy, button, clients, failed, field, fill, firstName, fmtDay, fmtMoney, go,
  h, icon, pill, plans, sheet, toast, todayLondon, wrong,
} from './core.js';
import { dateField, moneyInput, skeleton, slideOver, wizard } from './ui.js';

export const STATUS = {
  draft: { word: 'Draft', tone: 'data' },
  issued: { word: 'Sent', tone: 'data' },
  partial: { word: 'Part-paid', tone: 'attention' },
  overdue: { word: 'Overdue', tone: 'urgent' },
  paid: { word: 'Paid', tone: 'ok' },
  void: { word: 'Void', tone: 'quiet' },
  credited: { word: 'Credited', tone: 'data' },
  active: { word: 'Active', tone: 'ok' },
  paused: { word: 'Paused', tone: 'attention' },
  ended: { word: 'Ended', tone: 'quiet' },
  used: { word: 'Used up', tone: 'quiet' },
  expired: { word: 'Expired', tone: 'quiet' },
  cancelled: { word: 'Cancelled', tone: 'quiet' },
};
/** A status pill: a dot, a word and a tone together (colour never alone). */
export function statusPill(status, { detail = null } = {}) {
  const s = STATUS[status] ?? { word: status, tone: 'data' };
  return pill(detail ? `${s.word}, ${detail}` : s.word, s.tone);
}

export const METHODS = [['bank', 'Bank transfer'], ['card', 'Card'], ['cash', 'Cash'], ['other', 'Other']];
export const methodLabel = m => (METHODS.find(x => x[0] === m) ?? [m, m])[1];
export const KIND_LABEL = { plan: 'Plan', session: 'Session', package: 'Pack', campaign: 'Campaign', kit: 'Kit', custom: 'Custom' };
/** After "every", for everything that repeats (server/prices.mjs has the list). */
export const INTERVAL_LABEL = { week: 'week', twoWeeks: '2 weeks', fourWeeks: '4 weeks', month: 'month', quarter: '3 months', halfYear: '6 months', year: 'year' };
export const money = p => fmtMoney(p ?? 0);

/** What a pack is good for, in a sentence or two: "10 sessions (Sports massage). Use them within 90 days." */
export const packWords = p => `${p.sessions} session${p.sessions === 1 ? '' : 's'}${p.countsFor ? ` ${p.countsFor}` : ''}. Use ${p.sessions === 1 ? 'it' : 'them'} within ${p.validDays} days.`;
/**
 * Which kinds of session something is good for: any, or some of the coach's own. `value` is a list of ids, or null for any; one
 * switched off is offered only where it is already chosen. onPick(value) as it changes.
 */
export function typesPick(types, value, onPick) {
  const el = h('div', { class: 'bl-types', role: 'group', 'aria-label': 'Which sessions' });
  const draw = at => {
    const opt = (key, label, on, next) => h('button', { type: 'button', class: `opt${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: () => { value = next?.length ? next : null; draw(key); onPick(value); el.dispatchEvent(new CustomEvent('ui-change', { bubbles: true })); } }, label);
    fill(el, opt('any', 'Any of them', !value, null), types.filter(t => t.active || value?.includes(t.id)).map(t => {
      const on = !!value?.includes(t.id);
      return opt(t.id, t.name, on, on ? value.filter(x => x !== t.id) : [...(value ?? []), t.id]);
    }));
    if (at) [...el.children][['any', ...types.filter(t => t.active || value?.includes(t.id)).map(t => t.id)].indexOf(at)]?.focus();
  };
  draw();
  return el;
}

/** Copy text, with a fallback for the plain-http preview (no async clipboard there). */
export async function copyText(text, done = 'Copied') {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = h('textarea', { class: 'bl-copybuf', 'aria-hidden': 'true' }, text);
    document.body.append(t); t.select();
    try { document.execCommand('copy'); } finally { t.remove(); }
  }
  toast(done);
}

/** A client's card subscription in one line: "Active · renews Sun 28 Dec", "Card failed · annual · renews …" (Stripe, docs/design/stripe.md). */
export const SUB_STATUS = { active: ['Active', 'ok'], trialing: ['Trial', 'ok'], past_due: ['Card failed', 'urgent'], unpaid: ['Unpaid', 'urgent'], canceled: ['Ended', 'quiet'],
  incomplete: ['Awaiting payment', 'attention'], incomplete_expired: ['Not completed', 'quiet'], paused: ['Paused', 'attention'] };
export function subscriptionLine(s) {
  const day = s.currentPeriodEnd ? fmtDay(new Date(s.currentPeriodEnd).toLocaleDateString('en-CA', { timeZone: 'Europe/London' })) : null;
  const when = !s.live || !day ? null : s.cancelAtPeriodEnd ? `ends ${day}` : `renews ${day}`;
  return [SUB_STATUS[s.status]?.[0] ?? s.status, s.interval === 'month' ? null : `paid ${s.every ?? 'every ' + INTERVAL_LABEL[s.interval]}`, when].filter(Boolean).join(' · ');
}
export const enc = encodeURIComponent;

/** A big money figure with an optional tone and caption. */
export const bigMoney = (pence, { tone = null, caption = null, size = 'l' } = {}) => h('div', { class: `bl-big bl-big-${size}` },
  h('div', { class: `bl-big-n t-num${tone ? ` tone-${tone}` : ''}` }, money(pence)), caption ? h('div', { class: 'bl-big-cap' }, caption) : null);

/** A client chip: avatar and name, linking to the client's billing tab. */
export const clientChip = (c, { link: linkTo = true, size = 40 } = {}) => {
  if (!c) return h('span', { class: 'faint' }, '–');
  const inner = [avatar(c.initials || c.name, size), h('span', { class: 'bl-client-name' }, c.name)];
  return linkTo ? h('a', { class: 'bl-client', href: `#/clients/${enc(c.id)}/billing`, onclick: e => e.stopPropagation() }, inner) : h('span', { class: 'bl-client' }, inner);
};

// MARK: - Line editor

let lineSeq = 0;
/**
 * lineEditor({lines, onChange, editable}) → element with .lines(). Rows can be
 * dragged by their handle or moved with Alt+↑/↓ (and the move buttons).
 * Lines are {description, quantity, unitPence, kind}.
 */
export function lineEditor({ lines = [], onChange = null, editable = true }) {
  let rows = lines.map(l => ({ key: ++lineSeq, description: l.description ?? '', quantity: l.quantity ?? 1, unitPence: l.unitPence ?? 0, kind: l.kind ?? 'custom', ref: l.ref ?? null }));
  const el = h('div', { class: 'bl-lines' });
  const changed = () => { onChange?.(out()); el.dispatchEvent(new CustomEvent('ui-change', { bubbles: true })); };
  const out = () => rows.filter(r => r.description.trim() || r.unitPence).map(({ description, quantity, unitPence, kind, ref }) => ({ description: description.trim(), quantity: Number(quantity) || 1, unitPence: unitPence || 0, kind, ref }));
  let dragKey = null;
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    draw();
    changed();
    el.querySelectorAll('.bl-line')[j]?.querySelector('.bl-line-desc')?.focus();
  };
  function row(r, i) {
    const amount = h('span', { class: 'bl-line-amount t-num' }, money(Math.round((Number(r.quantity) || 0) * (r.unitPence || 0))));
    const refresh = () => { amount.textContent = money(Math.round((Number(r.quantity) || 0) * (r.unitPence || 0))); changed(); };
    if (!editable) {
      return h('div', { class: 'bl-line ro' },
        h('div', { class: 'bl-line-main' }, h('div', { class: 'bl-line-text' }, r.description), h('div', { class: 'bl-line-meta' }, `${KIND_LABEL[r.kind] ?? r.kind}, ${r.quantity} × ${money(r.unitPence)}`)),
        amount);
    }
    const unit = moneyInput({ value: r.unitPence, label: 'Price each', onChange: p => { r.unitPence = p; refresh(); } });
    const named = (word, el) => h('label', { class: 'bl-lf' }, h('span', { class: 'bl-lf-k', 'aria-hidden': 'true' }, word), el);
    const tr = h('div', {
      class: 'bl-line', 'data-key': String(r.key),
      ondragover: e => { if (dragKey !== null) { e.preventDefault(); tr.classList.add('bl-drop'); } },
      ondragleave: () => tr.classList.remove('bl-drop'),
      ondrop: e => {
        e.preventDefault();
        tr.classList.remove('bl-drop');
        const from = rows.findIndex(x => x.key === dragKey);
        if (from < 0 || from === i) return;
        const [moved] = rows.splice(from, 1);
        rows.splice(i, 0, moved);
        dragKey = null;
        draw();
        changed();
      },
      onkeydown: e => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(i, e.key === 'ArrowUp' ? -1 : 1); } },
    },
    h('button', { type: 'button', class: 'bl-line-handle', draggable: 'true', 'aria-label': `Move line ${i + 1}. Alt and the arrow keys move it.`,
      ondragstart: e => { dragKey = r.key; tr.classList.add('bl-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(r.key)); },
      ondragend: () => { tr.classList.remove('bl-dragging'); dragKey = null; },
      onkeydown: e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); move(i, e.key === 'ArrowUp' ? -1 : 1); } },
    }, icon('drag_indicator', 18)),
    named('What for', h('input', { class: 'bl-line-desc', value: r.description, 'aria-label': 'What for', maxlength: '200', oninput: e => { r.description = e.target.value; changed(); } })),
    named('Type', h('select', { class: 'bl-line-kind', 'aria-label': 'Type', onchange: e => { r.kind = e.target.value; changed(); } },
      Object.entries(KIND_LABEL).map(([k, l]) => h('option', { value: k, selected: k === r.kind }, l)))),
    named('How many', h('input', { class: 'bl-line-qty t-num', type: 'number', min: '0.01', step: '0.5', value: String(r.quantity), 'aria-label': 'How many', oninput: e => { r.quantity = e.target.value; refresh(); } })),
    named('Price each', unit),
    amount,
    h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `Remove line ${i + 1}`, onclick: () => { rows.splice(i, 1); draw(); changed(); } }, icon('close', 16)));
    return tr;
  }
  function draw() {
    fill(el,
      editable ? h('div', { class: 'bl-line-headrow', 'aria-hidden': 'true' }, h('span'), h('span', null, 'What for'), h('span', null, 'Type'), h('span', null, 'How many'), h('span', null, 'Price each'), h('span', { class: 'bl-al-r' }, 'Amount'), h('span')) : null,
      rows.map(row),
      !rows.length ? h('div', { class: 'bl-lines-empty' }, 'No lines yet.') : null,
      editable ? h('button', { type: 'button', class: 'btn small text bl-add-line', onclick: () => { rows.push({ key: ++lineSeq, description: '', quantity: 1, unitPence: 0, kind: 'custom' }); draw(); el.querySelector('.bl-line:last-of-type .bl-line-desc')?.focus(); } },
        icon('add', 16), 'Add a line') : null);
  }
  draw();
  el.lines = out;
  el.add = l => { rows.push({ key: ++lineSeq, description: l.description, quantity: l.quantity ?? 1, unitPence: l.unitPence ?? 0, kind: l.kind ?? 'custom', ref: l.ref ?? null }); draw(); changed(); };
  return el;
}

/** Client-side totals for a preview (the server is the source of truth). */
export function previewTotals(lines, discountPence = 0, vatRateBp = 0) {
  const subtotal = lines.reduce((n, l) => n + Math.round((Number(l.quantity) || 0) * (l.unitPence || 0)), 0);
  const discount = Math.min(discountPence || 0, subtotal);
  const tax = Math.round((subtotal - discount) * vatRateBp / 10_000);
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}

/** The totals panel: subtotal, discount, VAT and the total in big letters. */
export function totalsPanel(t, { vatRateBp = 0, paid = null, credited = 0, outstanding = null, discountName = null } = {}) {
  const row = (k, v, cls = '') => h('div', { class: `bl-tot-row ${cls}` }, h('span', null, k), h('span', { class: 't-num' }, v));
  return h('div', { class: 'bl-totals' },
    row('Subtotal', money(t.subtotal)),
    t.discount ? row(discountName ? `Discount · ${discountName}` : 'Discount', `−${money(t.discount)}`, 'bl-tot-discount') : null,
    vatRateBp ? row(`VAT ${(vatRateBp / 100).toLocaleString('en-GB')}%`, money(t.tax)) : null,
    h('div', { class: 'bl-tot-total' }, h('span', null, 'Total'), h('span', { class: 'bl-tot-big t-num' }, money(t.total))),
    paid !== null ? row('Paid', money(paid), 'bl-tot-paid') : null,
    credited ? row('Credited', money(credited)) : null,
    outstanding !== null ? row('Outstanding', money(outstanding), outstanding > 0 ? 'bl-tot-due' : 'bl-tot-settled') : null);
}

// MARK: - Sheets: payment, credit note, refund

/** Record a payment (never "charge": the money moved outside the app). Resolves with the server's answer, or undefined. */
export function recordPaymentSheet({ client, invoice = null }) {
  return sheet(invoice ? `Record payment · ${invoice.number}` : `Record payment · ${client.name}`, (body, close) => {
    let amount = invoice ? Math.max(0, invoice.outstandingPence ?? invoice.totalPence - invoice.paidPence) : null;
    let method = 'bank';
    const status = h('div', { role: 'status' });
    const amountIn = moneyInput({ value: amount, label: 'Amount', onChange: p => { amount = p; } });
    const day = dateField({ value: todayLondon(), label: 'Received on', max: todayLondon() });
    const ref = h('input', { placeholder: invoice?.number ?? 'Reference', maxlength: '120' });
    const receipt = h('input', { type: 'checkbox', id: 'bl-receipt' });
    const methods = h('div', { class: 'bl-methods', role: 'radiogroup', 'aria-label': 'Method' });
    const drawMethods = () => fill(methods, METHODS.map(([v, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === method), class: `bl-method${v === method ? ' sel' : ''}`,
      onclick: () => { method = v; drawMethods(); } }, icon({ bank: 'account_balance_wallet', card: 'payments', cash: 'savings', other: 'more_horiz' }[v], 18), l)));
    drawMethods();
    body.append(
      h('p', { class: 'muted small m0' }, 'A record of money you received outside the app. Nothing is charged.'),
      field('Amount', amountIn),
      h('div', { class: 'field' }, h('label', null, 'Method'), methods),
      h('div', { class: 'grid2' }, field('Received on', day), field('Reference', ref)),
      h('label', { class: 'bl-check', for: 'bl-receipt' }, receipt, h('span', null, h('b', null, 'Send a receipt'), h('span', { class: 'small muted' }, ` · a thank-you in ${firstName(client.name)}’s thread`))),
      status);
    const save = button('Record payment', () => busy(save, status, async () => {
      if (!amount || amount <= 0) throw wrong('Enter the amount received', amountIn);
      const out = await api('POST', '/api/billing/payments', { clientId: client.id, invoiceId: invoice?.id ?? undefined, amountPence: amount, method, receivedOn: day.value, reference: ref.value.trim() || undefined, sendReceipt: receipt.checked });
      toast(`${money(amount)} recorded${receipt.checked ? ' · receipt sent' : ''}`);
      close(out);
    }), { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

export function creditNoteSheet({ client, invoice = null }) {
  return sheet(invoice ? `Credit note · ${invoice.number}` : `Credit note · ${client.name}`, (body, close) => {
    let amount = null;
    const status = h('div', { role: 'status' });
    const reason = h('textarea', { rows: '2', maxlength: '300', placeholder: 'Session cancelled by JK' });
    body.append(h('p', { class: 'muted small m0' }, 'Reduces what the client owes. To pay money back, record a refund against it afterwards.'),
      field('Amount', moneyInput({ label: 'Amount', onChange: p => { amount = p; } })), field('Reason', reason), status);
    const save = button('Raise credit note', () => busy(save, status, async () => {
      const out = await api('POST', '/api/billing/credit-notes', { clientId: client.id, invoiceId: invoice?.id ?? undefined, amountPence: amount, reason: reason.value.trim() });
      toast('Credit note raised');
      close(out);
    }), { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

export function refundSheet({ creditNote }) {
  return sheet(`Refund · ${money(creditNote.amountPence - (creditNote.refundedPence || 0))} available`, (body, close) => {
    let amount = creditNote.amountPence - (creditNote.refundedPence || 0);
    let method = 'bank';
    const status = h('div', { role: 'status' });
    const day = dateField({ value: todayLondon(), label: 'Paid on' });
    const ref = h('input', { maxlength: '120', placeholder: 'Reference' });
    body.append(h('p', { class: 'muted small m0' }, 'Record money you paid back. Nothing moves from here.'),
      field('Amount', moneyInput({ value: amount, label: 'Amount', onChange: p => { amount = p; } })),
      field('Method', h('select', { onchange: e => { method = e.target.value; } }, METHODS.map(([v, l]) => h('option', { value: v }, l)))),
      h('div', { class: 'grid2' }, field('Paid on', day), field('Reference', ref)), status);
    const save = button('Record refund', () => busy(save, status, async () => {
      const out = await api('POST', '/api/billing/refunds', { creditNoteId: creditNote.id, amountPence: amount, method, paidOn: day.value, reference: ref.value.trim() || undefined });
      toast('Refund recorded');
      close(out);
    }), { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

/** Download the accountant's CSV for a range of London days. */
export async function downloadCsv(from, to) {
  const blob = await apiBlob(`/api/billing/export.csv?from=${enc(from)}&to=${enc(to)}`);
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `billing-${from}-to-${to}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// MARK: - The quick-create invoice wizard

const monthName = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/**
 * "Invoice…": a slide-over wizard. Client, then lines (presets: this month's
 * plan at the plan price, a session pack, a campaign fee, custom), then the
 * due date, then Issue and send or Save draft.
 */
export function invoiceWizard({ clientId = null } = {}) {
  slideOver('New invoice', (body, close) => {
    body.append(skeleton('card', { rows: 4 }));
    Promise.all([clients(), plans().catch(() => null), api('GET', '/api/billing/settings'), api('GET', '/api/billing/packages').catch(() => ({ packages: [] }))]).then(([list, planInfo, { settings }, { packages }]) => {
      const data = { clientId, lines: [], dueOn: addDays(todayLondon(), settings.dueDays), note: '', code: '', discount: null };
      const clientOf = () => list.find(c => c.id === data.clientId);
      const priceOf = c => planInfo?.plans?.find(p => p.id === (c?.plan || 'none'));
      let editor = null;
      const steps = [
        { id: 'client', label: 'Client', valid: d => !!d.clientId, render(box, d) {
          const q = h('input', { type: 'search', placeholder: 'Find a client', 'aria-label': 'Find a client', class: 'bl-find' });
          const listEl = h('div', { class: 'bl-pick', role: 'radiogroup', 'aria-label': 'Client' });
          const draw = () => {
            const s = q.value.trim().toLowerCase();
            fill(listEl, list.filter(c => !s || c.name.toLowerCase().includes(s)).map(c => h('button', { type: 'button', role: 'radio', 'aria-checked': String(c.id === d.clientId), class: `bl-pick-row${c.id === d.clientId ? ' sel' : ''}`,
              onclick: () => { d.clientId = c.id; d.lines = []; draw(); box.dispatchEvent(new CustomEvent('ui-change', { bubbles: true })); } },
            avatar(c.initials || c.name, 32), h('span', { class: 'grow' }, h('span', { class: 'strong' }, c.name), h('span', { class: 'small muted' }, ` · ${priceOf(c)?.name ?? 'No plan'}`)),
            c.id === d.clientId ? icon('check_circle', 18, { filled: true }) : null)));
          };
          q.addEventListener('input', draw);
          box.append(q, listEl);
          draw();
          requestAnimationFrame(() => q.focus());
        } },
        { id: 'lines', label: 'Lines', valid: d => d.lines.length > 0 && d.lines.every(l => l.description && l.unitPence >= 0), render(box, d) {
          const c = clientOf();
          // The price this plan leads with, when it is one that can go on an invoice.
          const own = priceOf(c), lead = own?.prices?.find(p => p.every === 'month') ?? own?.prices?.[0];
          const plan = lead?.pence && lead.every !== 'adhoc' ? { name: own.name, text: lead.text, month: lead.every === 'month', when: lead.per.replace(/^for /, ''), pence: lead.pence } : null;
          const today = todayLondon();
          editor = lineEditor({ lines: d.lines, onChange: ls => { d.lines = ls; } });
          const preset = (label, glyph, detail, line, disabled = false) => h('button', { type: 'button', class: 'bl-preset', disabled, onclick: () => { packRow.hidden = true; const l = line(); if (l) editor.add(l); } },
            h('span', { class: 'bl-preset-icon' }, icon(glyph, 20)), h('span', { class: 'bl-preset-text' }, h('b', null, label), h('span', null, detail)));
          const packs = packages.filter(p => p.active);
          const packLine = p => ({ description: `${p.name}${p.description ? ` · ${p.description}` : ''}`, quantity: 1, unitPence: p.pricePence, kind: 'package', ref: p.id });
          const packPick = h('select', { id: 'bl-pack-pick', class: 'bl-pack-pick' }, packs.map(p => h('option', { value: p.id }, `${p.name} · ${money(p.pricePence)}`)));
          const packRow = h('div', { class: 'bl-pack-row', hidden: true }, h('div', { class: 'field' }, h('label', { for: 'bl-pack-pick' }, 'Which pack'), packPick),
            h('button', { type: 'button', class: 'btn', onclick: () => { packRow.hidden = true; editor.add(packLine(packs.find(p => p.id === packPick.value))); } }, 'Add it'));
          addTo(box,
            h('div', { class: 'bl-presets' },
              preset(plan?.month === false ? 'Their plan' : 'This month’s plan', 'workspace_premium', plan ? `${plan.name} · ${plan.text}` : own?.prices?.length ? 'Charged as you go' : 'No set price', () => ({ description: `${plan.name} coaching · ${plan.month ? monthName(today) : plan.when}`, quantity: 1, unitPence: plan.pence, kind: 'plan' }), !plan),
// One pack goes straight on; with a choice, ask which.
              preset('A session pack', 'inventory_2', packs.length ? 'From your catalogue' : 'No packs yet', () => { if (packs.length === 1) return packLine(packs[0]); packRow.hidden = false; packPick.focus(); return null; }, !packs.length),
              preset('A campaign fee', 'rocket_launch', 'Name it and price it', () => ({ description: 'Campaign fee', quantity: 1, unitPence: 0, kind: 'campaign' })),
              preset('Custom', 'edit_note', 'Kit, sessions, anything', () => ({ description: '', quantity: 1, unitPence: 0, kind: 'custom' }))),
            packs.length > 1 ? packRow : null,
            editor);
        } },
        { id: 'due', label: 'Due and offer', valid: () => true, render(box, d) {
          const status = h('div', { class: 'small', role: 'status' });
          const code = h('input', { value: d.code, placeholder: 'NEWYEAR20', maxlength: '40', class: 'bl-code', 'aria-label': 'Discount code',
            oninput: e => { d.code = e.target.value.trim().toUpperCase(); d.discount = null; fill(status); } });
          const check = button('Apply', async () => {
            if (!d.code) return;
            const r = await api('POST', '/api/offers/discounts/check', { code: d.code, clientId: d.clientId, lines: d.lines.map(l => ({ kind: l.kind, amountPence: Math.round(l.quantity * l.unitPence) })) }).catch(err => ({ ok: false, reason: err.message }));
            d.discount = r.ok ? { amountPence: r.amountPence, name: r.discount?.name } : null;
            fill(status, r.ok ? h('span', { class: 'tone-ok row gap4' }, icon('check_circle', 16), `${money(r.amountPence)} off · ${r.discount?.name ?? ''}`) : h('span', { class: 'tone-attention row gap4' }, icon('warning', 16), r.reason));
          }, { small: true });
          box.append(
            h('div', { class: 'grid2' },
              field('Due on', dateField({ value: d.dueOn, min: todayLondon(), label: 'Due on', onChange: v => { d.dueOn = v; } }), `Default: ${settings.dueDays} days after issue`),
              h('div', { class: 'field' }, h('label', null, 'Discount code'), h('div', { class: 'row' }, code, check), status)),
            field('Note on the invoice', h('textarea', { rows: '3', maxlength: '1000', placeholder: 'Thanks for a great month of training.', oninput: e => { d.note = e.target.value; } }, d.note)));
        } },
        { id: 'review', label: 'Review', valid: d => d.lines.length > 0, render(box, d) {
          const c = clientOf();
          const t = previewTotals(d.lines, d.discount?.amountPence ?? 0, settings.vatRateBp);
          const saveDraft = button('Save as draft', () => busy(saveDraft, null, () => submit(false)), { small: false });
          box.append(
            h('div', { class: 'bl-review' },
              h('div', { class: 'bl-review-who' }, avatar(c.initials || c.name, 40), h('div', null, h('div', { class: 'strong' }, c.name), h('div', { class: 'small muted' }, `Due ${fmtDay(d.dueOn)}`))),
              lineEditor({ lines: d.lines, editable: false }),
              totalsPanel(t, { vatRateBp: settings.vatRateBp, discountName: d.discount?.name }),
              h('p', { class: 'small muted' }, settings.paymentDetails ? `Issuing sends “Invoice … · ${money(t.total)} due ${fmtDay(d.dueOn)}. Pay by bank transfer to ${settings.paymentDetails.split('\n').join(' · ')}” into ${firstName(c.name)}’s thread.` : 'Add your bank details in Billing › Settings so the message tells them where to pay.')),
            h('div', { class: 'row end' }, saveDraft));
        } },
      ];
      async function submit(send) {
        const { invoice } = await api('POST', '/api/billing/invoices', { clientId: data.clientId, lines: data.lines, dueOn: data.dueOn, note: data.note || undefined, discountCode: data.discount ? data.code : undefined });
        if (send) await api('POST', `/api/billing/invoices/${invoice.id}/issue`, { send: true, dueOn: data.dueOn });
        toast(send ? 'Invoice issued and sent' : 'Draft saved', { action: { label: 'Open', run: () => go(`/billing/invoices/${invoice.id}`) } });
        close();
        window.dispatchEvent(new CustomEvent('bl-changed'));
      }
      const wiz = wizard(clientId ? steps.slice(1) : steps, { data, finishLabel: 'Issue and send', onFinish: () => submit(true) });
      fill(body, wiz.el);
    }).catch(err => fill(body, failed(err, () => { close(); invoiceWizard({ clientId }); })));
  }, { wide: true, guard: true });
}
