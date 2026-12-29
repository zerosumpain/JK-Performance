/*
 * WP3 Billing (docs/design/desk-v2.md F9–F11): /billing with Overview,
 * Invoices, Payments, Packages, Schedules and Settings; the client 360 Billing
 * tab; the Invoice client action and quick-create; the Overdue widget; the
 * Billing settings section; the invoice slide-over panel; and the nav items
 * for Billing and Plans & prices. Billing is a record of money: the copy
 * says "Record payment", never "Charge". Card payments go through Stripe
 * (docs/design/stripe.md) and land here as payments with method Card.
 */
import {
  addDays, addTo, api, avatar, busy, button, clients, confirmBox, failed, field, fill, firstName, fmtDay, fmtRelative, fmtShort,
  go, h, icon, isSimple, link, live, pill, planPlates, plans, registerClientAction, registerClientTab, registerCommand,
  registerNav, registerPanel, registerQuickCreate, registerSettingsSection, registerWidget, route, sheet, state, toast,
  todayLondon, wrong,
} from './core.js';
import { countUp, dataTable, dateField, dateRange, emptyHero, factRow, menu, moneyInput, openPanel, pageHead, popover, progressBar, segmentedNav, skeleton, tabs, timeline } from './ui.js';
import {
  INTERVAL_LABEL, METHODS, SUB_STATUS, bigMoney, clientChip, creditNoteSheet, downloadCsv, enc, invoiceWizard, methodLabel, money, recordPaymentSheet,
  packWords, refundSheet, statusPill, subscriptionLine, typesPick,
} from './f-billing-common.js';
import { summary } from './f-command-core.js';

// MARK: - Registrations

registerNav({ id: 'billing', label: 'Billing', icon: 'receipt_long', group: 'business', order: 10, badge: true, badgeOn: ['invoice.overdue', 'invoice.paid', 'payment.recorded', 'invoice.voided'],
  tabs: [{ id: 'invoices', label: 'Invoices', path: '/billing/invoices' }, { id: 'payments', label: 'Payments', path: '/billing/payments' }, { id: 'packages', label: 'Packs', path: '/billing/packages' },
    { id: 'schedules', label: 'Repeat invoices', path: '/billing/schedules' }, { id: 'settings', label: 'Billing settings', path: '/billing/settings' }] });
registerNav({ id: 'plans', label: 'Plans & prices', icon: 'workspace_premium', group: 'business', order: 60, path: '/business/plans' });
registerCommand({ id: 'go-billing', label: 'Go to Billing', group: 'Jump to', icon: 'receipt_long', keys: 'g b', run: () => go('/billing') });
registerCommand({ id: 'new-invoice', label: 'New invoice…', icon: 'request_quote', run: () => invoiceWizard() });
registerCommand({ id: 'billing-export', label: 'Export billing CSV (last 12 months)', icon: 'download', run: () => downloadCsv(addDays(todayLondon(), -365), todayLondon()).catch(err => toast(err.message, { error: true })) });
registerQuickCreate({ id: 'invoice', label: 'Invoice…', icon: 'request_quote', order: 30, run: () => invoiceWizard() });
registerClientAction({ id: 'invoice', label: 'Invoice', icon: 'request_quote', order: 40, run: c => invoiceWizard({ clientId: c.id }) });
registerPanel('invoice', id => ({ title: 'Invoice', build: (body, close, { setTitle }) => invoicePanel(id, body, close, setTitle) }));

registerWidget({
  id: 'overdue', title: 'Overdue', icon: 'warning', size: 'm', order: 52, action: { label: 'Money', path: '/billing' },
  skeleton: () => skeleton('lines', { rows: 3 }),
  async render(box) {
    const [{ invoices }, sum] = await Promise.all([api('GET', '/api/billing/invoices?status=overdue'), summary().catch(() => null)]);
    const total = invoices.reduce((n, i) => n + i.outstandingPence, 0);
    if (!invoices.length) { fill(box, h('p', { class: 'bl-w-clear' }, 'Nobody owes you late.', sum?.duePence ? ` ${money(sum.duePence)} is due in all.` : '')); return; }
    const n = h('div', { class: 'num bl-w-total tone-urgent' });
    fill(box, n, h('p', { class: 'bl-w-of' }, `${invoices.length} invoice${invoices.length === 1 ? '' : 's'} late.`, sum?.duePence > total ? ` ${money(sum.duePence)} is owed in all.` : ''),
      h('ul', { class: 'bl-w-list' }, [...invoices].sort((a, b) => b.daysOverdue - a.daysOverdue).slice(0, 3).map(i => h('li', null,
        link(`/billing/invoices/${enc(i.id)}`, { class: 'bl-w-who' }, h('span', { class: 'ui-name' }, i.client.name), h('span', null, `${i.daysOverdue} day${i.daysOverdue === 1 ? '' : 's'} late`)),
        h('span', { class: 'ui-amt' }, money(i.outstandingPence)),
        link(`/billing/invoices/${enc(i.id)}?chase=1`, { class: 'btn small', 'aria-label': `Chase ${i.client.name}` }, 'Chase')))),
      invoices.length > 3 ? link('/billing/invoices?status=overdue', { class: 'ui-tile-action' }, `All ${invoices.length}`) : null);
    countUp(n, total, { format: v => money(Math.round(v)) });
  },
});

registerSettingsSection({ id: 'billing', label: 'Billing', icon: 'receipt_long', order: 40, render: billingSettings });

registerClientTab({ key: 'billing', label: 'Billing', order: 60, render: (box, { client, view, ctx }) => clientBillingTab(box, client, view, ctx) });

// Live: refresh what is on screen when money moves.
let redraw = null;
live.on('*', e => { if (redraw && /^(invoice|payment|refund|package|billing)\./.test(e.type ?? '')) redraw(); });
window.addEventListener('bl-changed', () => redraw?.());

// MARK: - /billing

/** The simple desk's Money: prices are a tab, packs are on that page, and the business details are in Settings. */
const SIMPLE_TABS = [['overview', 'Overview'], ['invoices', 'Invoices'], ['payments', 'Payments'], ['schedules', 'Repeat invoices'], ['plans', 'Plans & prices']];
export const moneyTabs = tab => tabs(SIMPLE_TABS.map(([id, label]) => ({ id, label })), tab, id => go(id === 'overview' ? '/billing' : id === 'plans' ? '/business/plans' : `/billing/${id}`), { label: 'Money sections' });
const TABS = [['overview', 'Overview'], ['invoices', 'Invoices'], ['payments', 'Payments'], ['packages', 'Packs'], ['schedules', 'Repeat invoices'], ['settings', 'Settings']];

route('/billing/:tab?', async (el, params, view) => {
  const tab = TABS.some(t => t[0] === params.tab) ? params.tab : 'overview';
  const sub = h('p', { class: 'ui-head-sub' }, ' ');
  const exportBtn = h('button', { type: 'button', class: 'btn', onclick: e => exportPopover(e.currentTarget) }, icon('download', 18), 'Export');
  const head = pageHead({ eyebrow: 'Business', title: isSimple() ? 'Money' : 'Billing', actions: [exportBtn, h('button', { type: 'button', class: 'btn primary', onclick: () => invoiceWizard() }, icon('add', 18), 'New invoice')] });
  head.querySelector('.ui-head-text').append(sub);
  const body = h('div', { class: 'bl-body' }, tab === 'overview' ? overSkeleton() : h('div', { class: 'bl-wait' }, skeleton('table', { rows: 6 })));
  el.append(head, isSimple() ? moneyTabs(tab) : tabs(TABS.map(([id, label]) => ({ id, label })), tab, id => go(id === 'overview' ? '/billing' : `/billing/${id}`), { label: 'Billing sections' }), body);
  const draw = async () => {
    try {
      if (tab === 'overview') await overview(body, sub, view);
      else if (tab === 'invoices') await invoicesTab(body, sub, view);
      else if (tab === 'payments') await paymentsTab(body, sub, view);
      else if (tab === 'packages') await packagesTab(body, sub, view);
      else if (tab === 'schedules') await schedulesTab(body, sub, view);
      else { sub.textContent = 'Your business details, bank details, numbering, VAT and reminders.'; await billingSettings(body); }
    } catch (err) { if (view.fresh()) fill(body, failed(err, draw)); }
  };
  redraw = () => { if (view.fresh()) draw(); };
  view.onLeave(() => { redraw = null; });
  await draw();
}, { nav: 'billing' });

/** The overview's own shape while it loads. */
const overSkeleton = () => h('div', { class: 'bl-over' }, ['chart', 'table', 'chart', 'table'].map(k => h('section', { class: 'slab' }, skeleton(k, { rows: 3 }))));

function exportPopover(anchor) {
  popover(anchor, (box, close) => {
    let from = addDays(todayLondon(), -365), to = todayLondon();
    const status = h('div', { role: 'status' });
    const go2 = button('Download CSV', () => busy(go2, status, async () => { await downloadCsv(from, to); close(); }), { kind: 'primary', small: true });
    box.append(h('div', { class: 'bl-export' },
      h('div', { class: 'strong' }, 'Export for your accountant'),
      h('p', { class: 'small muted m0' }, 'One row per invoice, payment, credit note and refund. Up to two years.'),
      dateRange({ from, to, onChange: v => { from = v.from; to = v.to; } }),
      h('div', { class: 'row' }, button('This tax year', () => { const y = Number(todayLondon().slice(0, 4)); const start = todayLondon() >= `${y}-04-06` ? `${y}-04-06` : `${y - 1}-04-06`; from = start; to = todayLondon(); go2.click(); }, { small: true }), go2),
      status));
  }, { label: 'Export', className: 'bl-pop' });
}

// MARK: - Overview

const late = n => `${n} day${n === 1 ? '' : 's'} late`;
/** "cash · JK-2026-0033" as a phrase. */
const plainly = t => { const x = String(t ?? '').replaceAll(' · ', ', '); return x.charAt(0).toUpperCase() + x.slice(1); };
/** "JK-2026-0025" as people say it: "invoice 0025". */
const shortNo = n => `invoice ${String(n).split('-').at(-1)}`;

async function overview(body, sub, view) {
  const [o, overdue, drafts] = await Promise.all([api('GET', '/api/billing/overview'), api('GET', '/api/billing/invoices?status=overdue'), api('GET', '/api/billing/invoices?status=draft')]);
  if (!view.fresh()) return;
  const monthWord = new Date().toLocaleDateString('en-GB', { month: 'long', timeZone: 'Europe/London' });
  fill(sub, h('b', null, money(o.collectedMonthPence)), ` collected in ${monthWord}`, o.overdueCount ? [h('br'), h('b', { class: 'tone-urgent' }, String(o.overdueCount)), ' overdue'] : null);

  const slab = (cls, title, right, ...rest) => h('section', { class: `slab ${cls}` }, h('div', { class: 'slab-head' }, h('h2', null, title), right), rest);
  // The number is set as large as its slab allows: `--wide` is how many times its own height it is across, measured once it is on the page.
  const owed = money(o.outstandingPence), n = h('div', { class: 'num', style: { '--wide': (owed.length * 0.72).toFixed(2) } });
  const notDue = o.outstandingPence - o.overduePence;
  const part = (cls, label, pence, path) => (pence ? link(path, { class: `bl-plate ${cls}`, style: { flexGrow: String(Math.max(0.42, pence / o.outstandingPence)) } }, h('span', null, label), h('b', null, money(pence))) : null);
  const hero = slab('bl-owed', o.outstandingPence ? 'Owed to you now' : 'Nobody owes you anything', null, n,
    o.outstandingPence ? h('div', { class: 'bl-split' }, part('late', 'Overdue', o.overduePence, '/billing/invoices?status=overdue'), part('due', 'Not due yet', notDue, '/billing/invoices?status=open'))
      : h('p', { class: 'muted m0' }, 'Every invoice you have sent is paid.'));
  countUp(n, o.outstandingPence, { format: v => (v >= o.outstandingPence ? owed : money(Math.round(v / 100) * 100)) });

  const row = (i, detail, tone, action) => h('li', null, link(`/billing/invoices/${enc(i.id)}`, { class: 'bl-w-who' }, h('span', { class: 'ui-name' }, i.client.name), h('span', null, detail)),
    h('span', { class: `ui-amt${tone ? ` tone-${tone}` : ''}` }, money(i.status === 'draft' ? i.totalPence : i.outstandingPence)), action);
  const chase = [...overdue.invoices].sort((a, b) => b.daysOverdue - a.daysOverdue);
  const todo = slab('bl-todo', chase.length ? 'Chase these' : 'Nothing to chase', chase.length > 5 ? link('/billing/invoices?status=overdue', { class: 'ui-tile-action' }, `All ${chase.length}`) : null,
    chase.length ? h('ul', { class: 'bl-w-list' }, chase.slice(0, 5).map(i => row(i, `${late(i.daysOverdue)}, ${shortNo(i.number)}${i.remindersPaused ? ', reminders paused' : ''}`, 'urgent',
      link(`/billing/invoices/${enc(i.id)}?chase=1`, { class: 'btn small primary', 'aria-label': `Chase ${i.client.name}` }, 'Chase'))))
      : h('p', { class: 'muted m0' }, 'Nobody is late.'),
    drafts.invoices.length ? [h('div', { class: 'slab-head bl-more' }, h('h2', null, 'Check and send'), drafts.invoices.length > 4 ? link('/billing/invoices?status=draft', { class: 'ui-tile-action' }, `All ${drafts.invoices.length}`) : null),
      h('ul', { class: 'bl-w-list' }, drafts.invoices.slice(0, 4).map(i => row(i, 'Draft, not sent yet', null, link(`/billing/invoices/${enc(i.id)}`, { class: 'btn small', 'aria-label': `Open the draft for ${i.client.name}` }, 'Open'))))] : null);

  // Six months, each a plate standing on the floor; this one is steel.
  const months = o.collectedSeries.map(m => ({ word: new Date(`${m.month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }), pence: m.pence }));
  const top = Math.max(1, ...months.map(m => m.pence));
  const delta = o.collectedLastMonthToDatePence ? Math.round(((o.collectedMonthPence - o.collectedLastMonthToDatePence) / o.collectedLastMonthToDatePence) * 100) : null;
  const last = new Date(`${o.collectedSeries.at(-2)?.month ?? todayLondon().slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  const collected = slab('bl-collected', 'Collected', delta === null ? null : h('span', { class: 'muted' }, delta === 0 ? `Level with ${last} at this point` : `${Math.abs(delta)}% ${delta > 0 ? 'ahead of' : 'behind'} ${last} at this point`),
    h('ul', { class: 'bl-coll', 'aria-label': 'Collected in each of the last six months' }, months.map((m, k) => h('li', { class: k === months.length - 1 ? 'now' : '' },
      h('b', null, money(Math.round(m.pence / 100) * 100)), h('i', { 'aria-hidden': 'true', style: { '--v': (m.pence / top).toFixed(3) } }), h('span', null, m.word)))));

  const latest = slab('bl-latest', 'Latest', link('/billing/payments', { class: 'ui-tile-action' }, 'All payments'),
    o.recent.length ? h('ul', { class: 'bl-w-list' }, o.recent.slice(0, 5).map(r => h('li', null, link(r.path ?? '/billing/invoices', { class: 'bl-w-who' }, h('span', { class: 'ui-name' }, r.title), h('span', null, plainly(r.detail))), h('time', { class: 'muted', datetime: r.at }, fmtRelative(r.at)))))
      : h('p', { class: 'muted m0' }, 'Payments and invoices will appear here.'));

  fill(body, h('div', { class: 'bl-over' }, hero, todo, collected, latest), isSimple() ? null : agedSlab(o, slab));
  document.fonts.ready.then(() => {
    const probe = h('span', { class: 'num', 'aria-hidden': 'true', style: { position: 'absolute', visibility: 'hidden', fontSize: '100px', textIndent: '0' } }, owed);
    hero.append(probe);
    n.style.setProperty('--wide', (probe.getBoundingClientRect().width / 100).toFixed(3));
    probe.remove();
  });
}

/** Advanced: how old the debt is, and what the next month will bill by itself. */
function agedSlab(o, slab) {
  const total = Object.values(o.aged).reduce((a, b) => a + b, 0);
  const bands = [['d30', 'Up to 30 days', 'data'], ['d60', '31 to 60 days', 'attention'], ['d90', '61 to 90 days', 'attention'], ['older', 'Over 90 days', 'urgent']];
  return h('div', { class: 'bl-over bl-over-more' },
    slab('', 'How long it has been owed', null, h('ul', { class: 'bl-aged' }, bands.map(([k, label, tone]) => h('li', null, h('span', null, label),
      h('span', { class: 'bl-aged-bar', 'aria-hidden': 'true' }, h('span', { class: `bl-aged-fill bg-${tone}`, style: { '--w': `${total ? (o.aged[k] / total) * 100 : 0}%` } })), h('b', { class: `ui-amt${o.aged[k] ? '' : ' zero'}` }, money(o.aged[k])))))),
    slab('', 'Next 30 days', link('/billing/schedules', { class: 'ui-tile-action' }, 'Repeat invoices'), h('div', { class: 'num bl-next' }, money(o.scheduled30Pence)),
      h('p', { class: 'muted m0' }, o.scheduled30Count ? `${o.scheduled30Count} invoice${o.scheduled30Count === 1 ? '' : 's'} will go out by ${o.scheduled30Count === 1 ? 'itself' : 'themselves'}.` : 'Nothing is set to repeat.')));
}

// MARK: - Invoices

const FILTERS = [['all', 'All'], ['draft', 'Drafts'], ['open', 'Open'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['void', 'Void']];

/** The All list, in the order it needs doing. */
const INVOICE_GROUPS = { overdue: ['Overdue', 'Past their due date.'], draft: ['Check and send', 'Not sent yet. The client can’t see these.'], waiting: ['Waiting to be paid', 'Sent, and not due yet.'], paid: ['Paid', null], void: ['Void', 'Kept so the numbers run on.'] };
const invoiceGroup = r => {
  const key = ['overdue', 'draft', 'paid', 'void'].includes(r.displayStatus) ? r.displayStatus : 'waiting', order = Object.keys(INVOICE_GROUPS).indexOf(key);
  return { key, order, title: INVOICE_GROUPS[key][0], line: INVOICE_GROUPS[key][1] };
};

async function invoicesTab(body, sub, view) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  let status = FILTERS.some(f => f[0] === q.get('status')) ? q.get('status') : 'all';
  const tableBox = h('div'), toolBox = h('div', { class: 'bar-find' });
  const load = async () => {
    const { invoices } = await api('GET', `/api/billing/invoices${status === 'all' ? '' : `?status=${status}`}`);
    if (!view.fresh()) return;
    const sum = invoices.reduce((n, i) => n + (status === 'paid' ? i.totalPence : i.outstandingPence), 0);
    fill(sub, h('b', null, `${invoices.length} invoice${invoices.length === 1 ? '' : 's'}`), h('br'), `${money(sum)} ${status === 'paid' ? 'billed' : 'still to come'}`);
    const words = r => (r.displayStatus === 'draft' ? 'Not sent yet' : ['paid', 'void'].includes(r.displayStatus) ? r.number : `Due ${fmtDay(r.dueOn)}`);
    const t = dataTable({
      label: 'Invoices', rows: invoices, selectable: true, initialSort: { key: 'issued', dir: -1 }, find: 'Find an invoice', empty: status === 'all' ? 'No invoices yet' : 'Nothing here',
      onRow: r => go(`/billing/invoices/${enc(r.id)}`), groupOf: status === 'all' ? invoiceGroup : null,
      columns: [
        { key: 'client', label: 'Client', phone: 'main', sort: r => r.client?.name ?? '', render: r => clientChip(r.client) },
        { key: 'number', label: 'Number', sort: r => r.number ?? '', render: r => h('button', { type: 'button', class: 'bl-num-btn', title: 'Quick look', onclick: e => { e.stopPropagation(); openInvoicePanel(r.id); } }, r.number ?? 'Draft') },
        { key: 'words', label: '', phone: 'sub', only: 'phone', render: words },
        { key: 'issued', label: 'Sent', sort: r => r.issueOn ?? r.createdAt, render: r => (r.issueOn ? fmtDay(r.issueOn) : h('span', { class: 'faint' }, 'Not yet')) },
        { key: 'due', label: 'Due', sort: r => r.dueOn ?? '', render: r => (r.dueOn ? h('span', { class: r.displayStatus === 'overdue' ? 'tone-urgent strong' : '' }, fmtDay(r.dueOn)) : '') },
        { key: 'total', label: 'Total', align: 'right', phone: 'end', sort: r => r.totalPence, render: r => h('span', { class: 'ui-amt' }, money(r.totalPence)) },
        { key: 'status', label: 'Status', phone: 'end2', sort: r => r.displayStatus, render: r => statusPill(r.displayStatus, { detail: r.displayStatus === 'overdue' ? `${r.daysOverdue} day${r.daysOverdue === 1 ? '' : 's'}` : r.paidPence && r.outstandingPence ? `${money(r.outstandingPence)} left` : null }) },
      ],
      bulkActions: [
        { label: 'Send reminders', icon: 'schedule_send', run: async rows => { const out = await api('POST', '/api/billing/invoices/bulk', { ids: rows.map(r => r.id), action: 'remind' }); toast(`${out.done} reminder${out.done === 1 ? '' : 's'} sent${out.skipped ? `, ${out.skipped} skipped` : ''}`); load(); } },
        { label: 'Void drafts', icon: 'block', run: async rows => {
          if (!(await confirmBox(`Void ${rows.filter(r => r.status === 'draft').length} draft(s)?`, { ok: 'Void', danger: true, detail: 'Only drafts are voided; anything already sent is left alone.' }))) return;
          const out = await api('POST', '/api/billing/invoices/bulk', { ids: rows.map(r => r.id), action: 'voidDrafts' }); toast(`${out.done} voided`); load();
        } },
      ],
    });
    fill(toolBox, t.tools);
    fill(tableBox, t.el);
  };
  fill(body, h('div', { class: 'bar-row' }, segmentedNav(FILTERS, status, v => { status = v; load(); }, { label: 'Filter invoices' }), toolBox), tableBox);
  await load();
}

/** The invoice slide-over (from lists and the palette): who, what, status and the main actions. */
export const openInvoicePanel = id => openPanel('invoice', id);

async function invoicePanel(id, body, close, setTitle) {
  body.append(skeleton('card', { rows: 5 }));
  try {
    const d = await api('GET', `/api/billing/invoices/${enc(id)}`);
    const i = d.invoice;
    setTitle(i.number ?? 'Draft invoice');
    fill(body,
      h('div', { class: 'bl-panel-head' }, avatar(i.client.initials, 44), h('div', { class: 'grow' }, h('div', { class: 'strong' }, i.client.name), h('div', { class: 'small muted' }, i.issueOn ? `Sent ${fmtDay(i.issueOn)}, due ${fmtDay(i.dueOn)}` : 'Not sent yet')), statusPill(i.displayStatus)),
      bigMoney(i.totalPence, { caption: i.outstandingPence && i.status !== 'draft' ? `${money(i.outstandingPence)} still to pay` : i.status === 'paid' ? 'Paid in full' : null }),
      h('ul', { class: 'bl-panel-lines' }, d.lines.map(l => h('li', null, h('span', { class: 'grow' }, l.description, h('span', { class: 'small muted' }, ` ${l.quantity} × ${money(l.unitPence)}`)), h('b', { class: 't-num' }, money(l.amountPence))))),
      h('div', { class: 'bl-panel-tl' }, timeline(d.events.slice(-5).reverse().map(e => ({ at: e.at, title: e.title, detail: e.detail, icon: { payment: 'payments', paid: 'check_circle', issued: 'receipt_long', sent: 'send', reminder: 'schedule_send', void: 'block', credit: 'undo' }[e.kind] ?? 'edit_note' })))),
      h('div', { class: 'row' },
        link(`/billing/invoices/${enc(id)}`, { class: 'btn primary', onclick: () => close() }, 'Open invoice'),
        ['issued'].includes(i.status) ? h('button', { type: 'button', class: 'btn', onclick: async () => { const out = await recordPaymentSheet({ client: i.client, invoice: i }); if (out) { close(); window.dispatchEvent(new CustomEvent('bl-changed')); } } }, icon('payments', 16), 'Record payment') : null));
  } catch (err) { fill(body, failed(err, () => { body.replaceChildren(); invoicePanel(id, body, close, setTitle); })); }
}

// MARK: - Payments

async function paymentsTab(body, sub, view) {
  const { payments, creditNotes, refunds } = await api('GET', '/api/billing/payments');
  if (!view.fresh()) return;
  const live = payments.filter(p => !p.voidedAt), sum = list => list.reduce((n, p) => n + p.amountPence, 0);
  fill(sub, h('b', null, money(sum(live))), ' in all', h('br'), `${live.length} payment${live.length === 1 ? '' : 's'}`);
  const byMethod = METHODS.map(([m, l]) => ({ m, l, n: sum(live.filter(p => p.method === m)) })).filter(x => x.n);
  const recordBtn = h('button', { type: 'button', class: 'btn', onclick: async () => {
    const list = await clients();
    const c = await pickClient(list);
    if (!c) return;
    const out = await recordPaymentSheet({ client: c });
    if (out) paymentsTab(body, sub, view);
  } }, icon('add', 16), 'Record a payment');
  // One heading a month, with what it came to.
  const monthOf = r => r.receivedOn.slice(0, 7), months = [...new Set(payments.map(monthOf))].sort().reverse(), year = todayLondon().slice(0, 4);
  const monthGroup = r => {
    const key = monthOf(r), took = live.filter(p => monthOf(p) === key);
    return { key, order: months.indexOf(key), title: monthLong(key) + (key.startsWith(year) ? '' : ` ${key.slice(0, 4)}`), line: `${money(sum(took))} from ${took.length} payment${took.length === 1 ? '' : 's'}.` };
  };
  const forWhat = r => r.invoiceNumber ?? 'On account';
  const remove = r => async e => {
    e.stopPropagation();
    if (!(await confirmBox(`Remove the ${money(r.amountPence)} payment?`, { ok: 'Remove', danger: true, detail: 'It stays in the ledger as removed, and the invoice goes back to unpaid.' }))) return;
    await api('DELETE', `/api/billing/payments/${enc(r.id)}`);
    toast('Payment removed', { undo: null });
    paymentsTab(body, sub, view);
  };
  const pays = dataTable({
    label: 'Payments', rows: payments, initialSort: { key: 'received', dir: -1 }, find: 'Find a payment', empty: 'No payments yet', groupOf: monthGroup,
    onRow: r => (r.invoiceId ? go(`/billing/invoices/${enc(r.invoiceId)}`) : go(`/clients/${enc(r.clientId)}/billing`)),
    columns: [
      { key: 'client', label: 'Client', phone: 'main', sort: r => r.client?.name ?? '', render: r => clientChip(r.client) },
      { key: 'received', label: 'Received', sort: r => r.receivedOn, render: r => fmtDay(r.receivedOn) },
      { key: 'words', label: '', phone: 'sub', only: 'phone', render: r => `${methodLabel(r.method)}, ${fmtDay(r.receivedOn)}` },
      { key: 'invoice', label: 'For', sort: forWhat, render: forWhat },
      { key: 'method', label: 'Method', sort: r => methodLabel(r.method), render: r => methodLabel(r.method) },
      { key: 'reference', label: 'Reference', render: r => h('span', { class: 'muted clamp1 bl-ref' }, r.reference || '') },
      { key: 'amount', label: 'Amount', align: 'right', phone: 'end', sort: r => r.amountPence, render: r => (r.voidedAt ? h('s', { class: 'ui-amt zero' }, money(r.amountPence)) : h('span', { class: 'ui-amt' }, money(r.amountPence))) },
      { key: 'x', label: '', align: 'right', phone: 'end2', render: r => (r.voidedAt ? h('span', { class: 'faint' }, 'Removed') : h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `Remove the ${money(r.amountPence)} payment from ${r.client?.name ?? 'this client'}`, onclick: remove(r) }, icon('close', 16))) },
    ],
  });
  const credits = dataTable({
    label: 'Credit notes', rows: creditNotes, filter: false, empty: 'No credit notes',
    columns: [
      { key: 'client', label: 'Client', phone: 'main', render: r => clientChip(r.client) },
      { key: 'createdAt', label: 'Raised', sort: true, render: r => fmtDay(r.createdAt.slice(0, 10)) },
      { key: 'reason', label: 'Reason', phone: 'sub', render: r => h('span', { class: 'clamp1' }, r.reason) },
      { key: 'amount', label: 'Amount', align: 'right', phone: 'end', render: r => h('span', { class: 'ui-amt' }, money(r.amountPence)) },
      { key: 'refund', label: 'Paid back', align: 'right', phone: 'end2', render: r => (r.refundedPence >= r.amountPence ? pill('In full', 'ok') : h('button', { type: 'button', class: 'btn small', onclick: async () => { if (await refundSheet({ creditNote: r })) paymentsTab(body, sub, view); } }, r.refundedPence ? `${money(r.refundedPence)}, add more` : 'Record refund')) },
    ],
  });
  const back = refunds.filter(r => !r.voidedAt).length;
  fill(body,
    byMethod.length ? factRow(byMethod.map(x => ({ label: x.l, value: money(x.n) })), { className: 'bl-methods-sum' }) : null,
    h('div', { class: 'bar-row' }, recordBtn, h('div', { class: 'bar-find' }, pays.tools)),
    pays.el,
    creditNotes.length ? [h('div', { class: 'bl-section' }, h('h2', null, 'Credit notes and refunds'), h('p', { class: 'muted m0' }, back ? `${back} refund${back === 1 ? '' : 's'} recorded.` : 'Nothing paid back yet.')), credits.el] : null);
}

/** A small client picker sheet. Resolves with a client or undefined. */
export function pickClient(list, title = 'Which client?') {
  return sheet(title, (body, close) => {
    const q = h('input', { type: 'search', placeholder: 'Find a client', 'aria-label': 'Find a client', class: 'bl-find' });
    const box = h('div', { class: 'bl-pick' });
    const draw = () => fill(box, list.filter(c => c.name.toLowerCase().includes(q.value.trim().toLowerCase())).map(c => h('button', { type: 'button', class: 'bl-pick-row', onclick: () => close(c) }, avatar(c.initials || c.name, 32), h('span', { class: 'grow strong' }, c.name))));
    q.addEventListener('input', draw);
    body.append(q, box);
    draw();
    requestAnimationFrame(() => q.focus());
  });
}

// MARK: - Packages

async function packagesTab(body, sub, view) {
  const { packages } = await api('GET', '/api/billing/packages');
  if (!view.fresh()) return;
  sub.textContent = `${packages.filter(p => p.active).length} on sale. Sessions come off by themselves when a client books beyond their plan.`;
  const add = h('button', { type: 'button', class: 'add-row bl-add', onclick: async () => { if (await packageSheet()) packagesTab(body, sub, view); } }, icon('add', 18), 'New pack');
  fill(body,
    packages.length ? h('div', { class: 'bl-packs' }, packages.map(p => h('article', { class: `slab bl-pack${p.active ? '' : ' off'}` },
      h('div', { class: 'bl-pack-top' }, h('span', { class: 'num bl-pack-n' }, String(p.sessions)), h('span', { class: 'muted' }, p.sessions === 1 ? 'session' : 'sessions'), p.active ? null : statusPill('ended')),
      h('h2', null, p.name),
      p.description ? h('p', { class: 'muted m0' }, p.description) : null,
      h('p', { class: 'bl-pack-price' }, h('b', { class: 'ui-amt' }, money(p.pricePence)), h('span', { class: 'muted' }, p.sessions > 1 ? `${money(p.unitPence)} a session` : null)),
      h('p', { class: 'muted m0' }, `${packWords(p)} ${p.sold} sold, ${p.activeCount} in use.${p.active && p.listed ? ' On your website and in the app.' : ''}`),
      h('div', { class: 'row bl-pack-do' },
        p.active ? h('button', { type: 'button', class: 'btn small', onclick: async () => { if (await sellSheet(p)) packagesTab(body, sub, view); } }, 'Sell to a client') : null,
        h('button', { type: 'button', class: 'btn small text', onclick: async () => { if (await packageSheet(p)) packagesTab(body, sub, view); } }, 'Edit')))))
      : emptyHero({ title: 'No packs yet', line: 'Make a pack of sessions, say ten to use within three months, and sell it from here or the client’s Billing tab.' }),
    add);
}

/** New or edit a pack; resolves true once saved. Also opened from Plans & prices. */
export async function packageSheet(p = null) {
  const loaded = await busy(null, null, () => api('GET', '/api/session-types'));
  if (!loaded) return undefined;
  const { types } = loaded;
  return sheet(p ? `Edit ${p.name}` : 'New pack', (body, close) => {
    const v = { name: p?.name ?? '', description: p?.description ?? '', sessions: p?.sessions ?? 10, pricePence: p?.pricePence ?? null, validDays: p?.validDays ?? 90, active: p?.active ?? true, listed: p?.listed ?? true };
    // A pack made for a whole kind ("in person") is shown as every type of that kind; left alone, it stays as it was.
    const ofKind = k => types.filter(t => t.kind === k && t.active).map(t => t.id);
    let counts = p?.types ? p.types.map(t => t.id) : p ? (p.bookingKind === 'any' ? null : ofKind(p.bookingKind)) : ofKind('inperson').slice(0, 1), picked = !p;
    if (!counts?.length) counts = null;
    const status = h('div', { role: 'status' });
    const name = h('input', { value: v.name, maxlength: '80', placeholder: 'Ten sessions', oninput: e => { v.name = e.target.value; } }), price = moneyInput({ value: v.pricePence, label: 'Price', onChange: x => { v.pricePence = x; } });
    addTo(body,
      field('Name', name),
      field('In a few words', h('input', { value: v.description, maxlength: '300', oninput: e => { v.description = e.target.value; } }), 'Optional. The number of sessions and how long they last are added for you.'),
      h('div', { class: 'grid3' },
        field('Sessions', h('input', { type: 'number', min: '1', max: '200', value: String(v.sessions), oninput: e => { v.sessions = Number(e.target.value); } })),
        field('Price', price),
        field('Use within (days)', h('input', { type: 'number', min: '1', max: '1000', value: String(v.validDays), oninput: e => { v.validDays = Number(e.target.value); } }))),
      h('div', { class: 'field' }, h('label', null, 'Good for'), typesPick(types, counts, x => { counts = x; picked = true; })),
      p && (!isSimple() || !v.active) ? h('label', { class: 'bl-check' }, h('input', { type: 'checkbox', checked: v.active, onchange: e => { v.active = e.target.checked; } }), h('span', null, 'I still sell this')) : '',
      h('label', { class: 'bl-check' }, h('input', { type: 'checkbox', checked: v.listed, onchange: e => { v.listed = e.target.checked; } }), h('span', null, 'Show it on my website and in the app')),
      status);
    const del = p ? h('button', { type: 'button', class: 'btn text danger', onclick: async () => {
      if (!(await confirmBox(`Remove ${p.name}?`, { ok: 'Remove', danger: true, detail: p.sold ? 'It has been sold, so it is switched off instead; clients keep their credits.' : 'It has never been sold.' }))) return;
      await busy(del, status, async () => { await api('DELETE', `/api/billing/packages/${enc(p.id)}`); toast('Pack removed'); close(true); });
    } }, 'Remove') : null;
    const save = button(p ? 'Save' : 'Create pack', () => busy(save, status, async () => {
      if (!v.name.trim()) throw wrong('Give it a name.', name);
      if (price.pence() === null || Number.isNaN(price.pence())) throw wrong('Put in a price in pounds, like 200 or 59.50.', price);
      const send = { ...v, ...(picked ? { types: counts } : {}) };
      if (p) await api('PUT', `/api/billing/packages/${enc(p.id)}`, send); else await api('POST', '/api/billing/packages', send);
      toast(p ? 'Pack saved' : 'Pack created'); close(true);
    }), { kind: 'primary' });
    const now = () => JSON.stringify([v, counts]), was = now();
    close.changed = () => now() !== was;
    return h('div', { class: 'spread' }, del ?? h('span'), h('div', { class: 'row' }, button('Cancel', () => close.leave()), save));
  });
}

async function sellSheet(p, client = null) {
  const list = client ? [client] : await clients();
  return sheet(`Sell ${p.name}`, (body, close) => {
    let clientId = client?.id ?? null, startsOn = todayLondon(), invoice = true, issue = true;
    const status = h('div', { role: 'status' });
    addTo(body,
      h('div', { class: 'bl-sell-sum' }, h('span', { class: 'bl-pack-n' }, String(p.sessions)), h('div', { class: 'grow' }, h('div', { class: 'strong' }, p.name), h('div', { class: 'small muted' }, `${money(p.pricePence)}. ${packWords(p)}`))),
      client ? null : field('Client', h('select', { onchange: e => { clientId = e.target.value; } }, h('option', { value: '' }, 'Choose…'), list.map(c => h('option', { value: c.id }, c.name)))),
      field('Starts on', dateField({ value: startsOn, label: 'Starts on', onChange: x => { startsOn = x; } })),
      h('label', { class: 'bl-check' }, h('input', { type: 'checkbox', checked: true, onchange: e => { invoice = e.target.checked; } }), h('span', null, 'Raise an invoice for it')),
      h('label', { class: 'bl-check' }, h('input', { type: 'checkbox', checked: true, onchange: e => { issue = e.target.checked; } }), h('span', null, 'Issue and send it now')),
      status);
    const save = button('Sell pack', () => busy(save, status, async () => {
      if (!clientId) throw wrong('Choose a client', body.querySelector('select'));
      await api('POST', `/api/billing/packages/${enc(p.id)}/sell`, { clientId, startsOn, invoice, issue: invoice && issue });
      toast(`${p.name} sold`); close(true);
    }), { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

// MARK: - Schedules

async function schedulesTab(body, sub, view) {
  const [{ schedules }, { discounts }] = await Promise.all([api('GET', '/api/billing/schedules'), api('GET', '/api/offers/discounts').catch(() => ({ discounts: [] }))]);
  if (!view.fresh()) return;
  const active = schedules.filter(s => s.status === 'active');
  const month = active.reduce((n, s) => n + s.monthlyPence, 0);
  fill(sub, h('b', null, `${money(month)} a month`), h('br'), `${active.length} invoice${active.length === 1 ? '' : 's'} sent by ${active.length === 1 ? 'itself' : 'themselves'}`);
  const add = h('button', { type: 'button', class: 'add-row bl-add', onclick: async () => { if (await scheduleSheet({ discounts })) schedulesTab(body, sub, view); } }, icon('add', 18), 'New repeat invoice');
  const patch = async (s, change, word) => { await api('PATCH', `/api/billing/schedules/${enc(s.id)}`, change); toast(word); schedulesTab(body, sub, view); };
  const left = s => (s.discountCycles ? Math.max(0, s.discountCycles - s.discountUsed) : null);
  const row = s => h('li', { class: `bl-sched bl-sched-${s.status}` },
    h('div', { class: 'bl-sched-who' }, clientChip(s.client, { size: 48 })),
    h('div', { class: 'bl-sched-main' }, h('div', { class: 'strong' }, s.label),
      h('div', { class: 'muted' }, [s.endsOn ? `Ends ${fmtDay(s.endsOn)}` : null, s.discount ? `${s.discount.name}${left(s) === null ? '' : `, ${left(s)} of ${s.discountCycles} left`}` : null].filter(Boolean).join('. ') || 'Runs until you stop it')),
    h('div', { class: 'bl-sched-next' }, s.status === 'ended' ? h('span', { class: 'muted' }, 'Finished') : s.status === 'paused' ? statusPill('paused', { detail: s.pausedUntil ? `until ${fmtDay(s.pausedUntil)}` : null })
      : [h('div', { class: 'strong' }, s.preview[0] ? `Next ${fmtDay(s.preview[0])}` : 'Nothing more to send'), s.preview.length > 1 ? h('div', { class: 'muted' }, `then ${s.preview.slice(1).map(fmtShort).join(', ')}`) : null]),
    h('div', { class: 'bl-sched-amt' }, h('span', { class: 'ui-amt' }, money(s.amountPence)), h('span', { class: 'muted' }, s.per)),
    h('div', { class: 'bl-sched-actions' },
      s.status === 'active' ? h('button', { type: 'button', class: 'btn small', 'aria-label': `Pause ${s.client.name}`, onclick: () => patch(s, { status: 'paused' }, 'Paused') }, 'Pause') : null,
      s.status === 'paused' ? h('button', { type: 'button', class: 'btn small', 'aria-label': `Resume ${s.client.name}`, onclick: () => patch(s, { status: 'active' }, 'Back on') }, 'Resume') : null,
      s.status !== 'ended' ? h('button', { type: 'button', class: 'btn small text', 'aria-label': `End ${s.client.name}`, onclick: async () => { if (await confirmBox(`End ${s.label} for ${s.client.name}?`, { ok: 'End it', danger: true, detail: 'No further invoices are raised. You can start a new one later.' })) patch(s, { status: 'ended' }, 'Ended'); } }, 'End') : null));
  fill(body,
    schedules.length ? h('ul', { class: 'bl-scheds' }, ['active', 'paused', 'ended'].flatMap(k => schedules.filter(s => s.status === k)).map(row))
      : emptyHero({ title: 'Nothing repeats yet', line: 'A membership can invoice itself, weekly, monthly or however often you like, with money off the first few.' }),
    add,
    schedules.length ? h('p', { class: 'muted' }, 'Nobody is billed while they are paused. When you resume, the next date moves on and nothing is back-billed.') : null);
}

/** The day after `d` that a repeat invoice goes out, as the server counts it (prices.mjs): `anchor` is the day of the month it began on. */
function nextDay(d, every, anchor) {
  const days = { week: 7, twoWeeks: 14, fourWeeks: 28 }[every];
  if (days) return addDays(d, days);
  const [y, m] = d.split('-').map(Number), total = y * 12 + m - 1 + { month: 1, quarter: 3, halfYear: 6, year: 12 }[every];
  const year = Math.floor(total / 12), month = (total % 12) + 1, last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(anchor, last)).padStart(2, '0')}`;
}

async function scheduleSheet({ discounts = [], client = null } = {}) {
  const list = client ? [client] : await clients();
  return sheet('New repeat invoice', (body, close) => {
    const v = { clientId: client?.id ?? null, label: 'Coaching', amountPence: null, interval: 'month', nextOn: addDays(todayLondon(), 1), endsOn: '', discountId: '', discountCycles: 3 };
    const status = h('div', { role: 'status' });
    const preview = h('p', { class: 'muted' });
    const drawPreview = () => {
      const days = [];
      let d = v.nextOn;
      for (let i = 0; i < 3 && d; i++) {
        days.push(d);
        d = nextDay(d, v.interval, Number(v.nextOn.slice(8, 10)));
      }
      fill(preview, days.length ? [h('b', null, `First on ${fmtDay(days[0])}`), `, then ${days.slice(1).map(fmtDay).join(' and ')}.`] : null);
    };
    addTo(body,
      client ? null : field('Client', h('select', { onchange: e => { v.clientId = e.target.value; } }, h('option', { value: '' }, 'Choose…'), list.map(c => h('option', { value: c.id }, c.name)))),
      field('What it’s for', h('input', { value: v.label, maxlength: '120', oninput: e => { v.label = e.target.value; } })),
      h('div', { class: 'grid2' },
        field('Amount', moneyInput({ label: 'Amount', onChange: x => { v.amountPence = x; } })),
        field('Every', h('select', { onchange: e => { v.interval = e.target.value; drawPreview(); } }, Object.entries(INTERVAL_LABEL).map(([k, l]) => h('option', { value: k, selected: k === v.interval }, l))))),
      h('div', { class: 'grid2' },
        field('First invoice on', dateField({ value: v.nextOn, label: 'First invoice on', onChange: x => { v.nextOn = x; drawPreview(); } })),
        field('Ends on (optional)', dateField({ value: '', label: 'Ends on', onChange: x => { v.endsOn = x; } }))),
      discounts.length ? h('div', { class: 'grid2' },
        field('Introductory discount', h('select', { onchange: e => { v.discountId = e.target.value; } }, h('option', { value: '' }, 'None'), discounts.filter(d => d.active && !d.client).map(d => h('option', { value: d.id }, `${d.name} · ${d.label}`)))),
        field('For the first', h('input', { type: 'number', min: '1', max: '120', value: '3', oninput: e => { v.discountCycles = Number(e.target.value) || null; } }), 'invoices')) : null,
      preview, status);
    drawPreview();
    const save = button('Start', () => busy(save, status, async () => {
      if (!v.clientId) throw wrong('Choose a client', body.querySelector('select'));
      await api('POST', '/api/billing/schedules', { clientId: v.clientId, label: v.label, amountPence: v.amountPence, interval: v.interval, nextOn: v.nextOn, endsOn: v.endsOn || undefined,
        discountId: v.discountId || undefined, discountCycles: v.discountId ? v.discountCycles : undefined });
      toast('Set to repeat'); close(true);
    }), { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

// MARK: - Settings (also Settings › Billing)

async function billingSettings(box) {
  const { settings: s } = await api('GET', '/api/billing/settings');
  const v = structuredClone(s);
  const status = h('div', { role: 'status' });
  const input = (k, attrs = {}) => h('input', { value: v[k] ?? '', oninput: e => { v[k] = e.target.value; }, ...attrs });
  const area = (k, attrs = {}) => h('textarea', { rows: '3', oninput: e => { v[k] = e.target.value; }, ...attrs }, v[k] ?? '');
  const steps = h('div', { class: 'bl-dunning' });
  const tpl = { gentle: 'Send the gentle text', firm: 'Send the firm text', coach: 'Tell me, and send nothing' };
  const drawSteps = () => fill(steps, v.dunning.map((st, i) => h('div', { class: 'bl-dun-step' },
    h('span', { class: 'bl-dun-n' }, String(i + 1)),
    h('input', { type: 'number', min: '0', max: '180', value: String(st.day), class: 'bl-dun-day', 'aria-label': `Step ${i + 1}: days after due`, oninput: e => { st.day = Number(e.target.value); } }),
    h('span', { class: 'muted' }, 'days after it was due'),
    h('select', { 'aria-label': `Step ${i + 1}: what happens`, onchange: e => { st.template = e.target.value; drawSteps(); } }, Object.entries(tpl).map(([k, l]) => h('option', { value: k, selected: k === st.template }, l))),
    h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `Remove step ${i + 1}`, onclick: () => { v.dunning.splice(i, 1); drawSteps(); } }, icon('close', 16)))),
  v.dunning.length < 6 ? h('button', { type: 'button', class: 'add-row bl-add', onclick: () => { v.dunning.push({ day: (v.dunning.at(-1)?.day ?? 0) + 7, template: 'firm' }); drawSteps(); } }, icon('add', 16), 'Add a step') : null);
  drawSteps();
  const text = (k, label, hint) => field(label, h('textarea', { rows: '3', maxlength: '1000', oninput: e => { v.texts[k] = e.target.value; } }, v.texts[k]), hint);
  const save = button('Save', () => busy(save, status, async () => {
    const out = await api('PUT', '/api/billing/settings', { businessName: v.businessName, address: v.address, paymentDetails: v.paymentDetails, invoicePrefix: v.invoicePrefix, dueDays: Number(v.dueDays),
      vatRateBp: Math.round(Number(v.vatPct ?? v.vatRateBp / 100) * 100), vatNumber: v.vatNumber, footer: v.footer, autoIssueRecurring: !!v.autoIssueRecurring, dunning: v.dunning.map(x => ({ day: Number(x.day), template: x.template })), texts: v.texts });
    Object.assign(v, structuredClone(out.settings));
    toast('Billing settings saved');
  }), { kind: 'primary' });
  const card = s.cardPayments ?? { enabled: false, mode: null };
  fill(box, h('div', { class: 'bl-settings' },
    h('section', { class: 'slab', 'aria-label': 'Card payments' }, h('div', { class: 'slab-head' }, h('h2', null, 'Card payments'),
        pill(!card.enabled ? 'Off' : card.mode === 'live' ? 'On, through Stripe' : 'Stripe test mode', !card.enabled ? 'quiet' : card.mode === 'live' ? 'ok' : 'attention')),
      h('p', { class: 'muted m0' }, card.enabled
          ? (card.mode === 'live' ? 'Clients pay plans and invoices by card. Invoice messages carry a Pay by card link.' : 'Test cards only: nothing real is charged. Invoice messages carry a Pay by card link.')
          : 'Clients pay by bank transfer. Card payments start when the server has a Stripe key.', ' This is set on the server, not here.')),
    h('section', { class: 'slab' }, h('h2', null, 'On your invoices'),
      h('div', { class: 'grid2' }, field('Business name', input('businessName', { maxlength: '120', placeholder: 'JK Performance' })), field('VAT number', input('vatNumber', { maxlength: '40', placeholder: 'Leave blank if not registered' }))),
      field('Address', area('address', { maxlength: '400' })),
      field('Payment details', area('paymentDetails', { maxlength: '400', placeholder: 'Bank · sort code · account number' }), 'Shown on every invoice and in the message that sends it.'),
      field('Footer', area('footer', { maxlength: '400', rows: '2' }))),
    h('section', { class: 'slab' }, h('h2', null, 'Numbers, terms and VAT'),
      h('div', { class: 'grid3' },
        field('Invoice prefix', input('invoicePrefix', { maxlength: '12' }), `Next: ${v.invoicePrefix}-${todayLondon().slice(0, 4)}-${String(v.nextNumber).padStart(4, '0')}`),
        field('Due after (days)', h('input', { type: 'number', min: '0', max: '120', value: String(v.dueDays), oninput: e => { v.dueDays = e.target.value; } })),
        field('VAT rate (%)', h('input', { type: 'number', min: '0', max: '25', step: '0.5', value: String(v.vatRateBp / 100), oninput: e => { v.vatPct = e.target.value; } }), '0 until you register.')),
      h('label', { class: 'bl-check' }, h('input', { type: 'checkbox', checked: v.autoIssueRecurring, onchange: e => { v.autoIssueRecurring = e.target.checked; } }),
        h('span', null, h('b', null, 'Send repeat invoices by themselves'), h('span', { class: 'muted bl-check-d' }, 'Otherwise they wait as drafts and you are told.')))),
    h('section', { class: 'slab' }, h('h2', null, 'Reminders when an invoice is late'),
      h('p', { class: 'muted' }, 'Sent between 08:00 and 20:00, outside quiet hours, and they stop the moment it is paid. Each invoice can pause them.'),
      steps,
      text('gentle', 'Gentle text', 'Variables: {first} {invoiceNumber} {invoiceTotal} {invoiceDue} {daysOverdue}'),
      text('firm', 'Firm text'),
      text('receipt', 'Receipt text', 'Sent when you tick Send receipt: {first} {paymentAmount} {paymentDay} {invoiceNumber}')),
    h('div', { class: 'save-bar' }, h('span', { class: 'grow' }, status), save)));
}

// MARK: - Client 360 › Billing

const monthLong = m => new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long' });

async function clientBillingTab(box, client, view, ctx) {
  box.append(h('div', { class: 'stacks' }, h('div', null, skeleton('card', { rows: 5 })), h('div', null, skeleton('card', { rows: 3 }))));
  let d;
  try { d = await api('GET', `/api/coach/clients/${enc(client.id)}/billing`); } catch (err) { fill(box, failed(err, () => { box.replaceChildren(); clientBillingTab(box, client, view, ctx); })); return; }
  if (!view.fresh()) return;
  const who = { id: client.id, name: client.name, initials: client.initials };
  const reload = () => { fill(box); clientBillingTab(box, client, view, ctx); };
  // Their plan is said at the top of the page too, and in every list of clients.
  const planChanged = () => { state.clients = null; ctx?.reloadDetail?.().catch(() => null); window.dispatchEvent(new CustomEvent('crm:changed', { detail: { clientId: client.id } })); reload(); };
  const ahead = d.plan.paidAhead, takeOff = h('button', { type: 'button', class: 'btn small', onclick: async () => {
    if (!(await confirmBox(`Take ${ahead.planName} off?`, { ok: 'Take it off', danger: true, detail: `It won’t start on ${fmtDay(ahead.startsOn)}, and ${firstName(client.name)} is told. Nothing is refunded from here: if it should be, refund it at Stripe.` }))) return;
    if (await busy(takeOff, null, () => api('DELETE', `/api/coach/clients/${enc(client.id)}/paid-ahead`))) { toast(`${ahead.planName} taken off`); planChanged(); }
  } }, 'Take it off');
  const bal = d.balancePence;
  const overdue = d.invoices.some(i => i.displayStatus === 'overdue'), open = d.invoices.filter(i => i.outstandingPence > 0).length;
  const actions = h('div', { class: 'bl-cl-do' },
    h('button', { type: 'button', class: 'btn', onclick: async () => { if (await recordPaymentSheet({ client: who })) reload(); } }, 'Record a payment'),
    h('button', { type: 'button', class: 'btn', onclick: () => invoiceWizard({ clientId: client.id }) }, 'New invoice'),
    h('button', { type: 'button', class: 'btn', 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, [
      { label: 'Sell a pack', icon: 'inventory_2', onclick: async () => { const { packages } = await api('GET', '/api/billing/packages'); const p = packages.find(x => x.active); if (!p) { toast('Make a pack first, in Billing › Packs'); return; } const pick = await choosePackage(packages.filter(x => x.active)); if (pick && await sellSheet(pick, who)) reload(); } },
      { label: 'Start a repeat invoice', icon: 'event_repeat', onclick: async () => { const { discounts } = await api('GET', '/api/offers/discounts').catch(() => ({ discounts: [] })); if (await scheduleSheet({ discounts, client: who })) reload(); } },
      { label: 'Raise a credit note', icon: 'undo', onclick: async () => { if (await creditNoteSheet({ client: who })) reload(); } },
    ], { label: 'More billing actions' }) }, 'More', icon('expand_more', 18)));
  const slab = (title, right, ...body) => h('section', { class: 'slab' }, h('div', { class: 'slab-head' }, h('h2', null, title), right), body);
  const pkgs = d.packages.filter(p => p.status === 'active');
  const monthly = d.schedules.filter(s => s.status === 'active').reduce((n, s) => n + s.monthlyPence, 0), sp = d.sessionPlan;
  fill(box, h('div', { class: 'stacks bl-cl' },
    h('div', null,
      h('section', { class: 'slab bl-owes' }, h('div', { class: 'slab-head' }, h('h2', null, bal > 0 ? 'Owes you' : bal < 0 ? 'In credit' : 'Nothing owed')),
        h('div', { class: `num${bal > 0 && overdue ? ' tone-urgent' : ''}` }, money(Math.abs(bal))),
        h('p', { class: 'muted' }, bal > 0 ? `On ${open} open ${open === 1 ? 'invoice' : 'invoices'}${overdue ? ', with some of it overdue' : ''}.` : bal < 0 ? 'It comes off their next invoice.' : 'All square.'),
        d.ended ? h('p', { class: 'tone-attention strong' }, `Coaching ended ${fmtRelative(d.ended.at)}. ${d.ended.keepChasing ? 'Still chasing what is owed.' : 'Nothing is billed or chased.'}`) : null,
        actions),
      h('section', { class: 'slab bl-cl-inv' }, h('div', { class: 'slab-head' }, h('h2', null, 'Invoices')),
        d.invoices.length ? dataTable({ label: 'Invoices', rows: d.invoices, filter: false, onRow: r => go(`/billing/invoices/${enc(r.id)}`), empty: 'No invoices yet.',
          columns: [
            { key: 'number', label: 'Number', phone: 'main', render: r => h('span', { class: 'strong' }, r.number ?? 'Draft') },
            { key: 'dueOn', label: 'Due', phone: 'sub', render: r => (r.dueOn ? fmtDay(r.dueOn) : 'No date yet') },
            { key: 'status', label: 'Status', phone: 'end2', render: r => statusPill(r.displayStatus) },
            { key: 'total', label: 'Total', align: 'right', phone: 'end', render: r => h('span', { class: 'ui-amt' }, money(r.totalPence)) },
          ] }).el : h('p', { class: 'muted m0' }, 'No invoices yet.'))),
    h('div', null,
      slab('Plan', h('button', { type: 'button', class: 'btn small', onclick: async () => { if (await planSheet(client, d)) planChanged(); } }, d.plan.id && d.plan.id !== 'none' ? 'Change plan' : 'Choose a plan'), h('div', { class: 'bl-cl-plan' }, planPlates(d.plan.id, d.plan.name ?? 'No plan'),
        d.plan.priceText ? h('b', null, d.plan.priceText) : sp ? h('b', null, `${money(sp.sessionPence)} a session`) : null),
      d.subscription ? h('p', { class: SUB_STATUS[d.subscription.status]?.[1] === 'urgent' ? 'tone-urgent' : 'muted' }, `By card: ${subscriptionLine(d.subscription)}`) : null,
      d.plan.endsOn ? h('p', { class: 'muted' }, `Ends by itself ${fmtDay(d.plan.endsOn)}.`) : null,
      ahead ? h('div', { class: 'spread' }, h('p', { class: 'muted m0' }, `Next: ${ahead.planName}, ${ahead.paid ? 'paid for' : 'set by you'}, from ${fmtDay(ahead.startsOn)} to ${fmtDay(ahead.endsOn)}.`), takeOff) : null,
      // Per session: "2 a week · Tue, Thu. December: 10 sessions, £450", and a change waiting for the 1st.
      sp ? h('p', { class: 'muted' }, `${sp.label}. ${monthLong(sp.thisMonth.month)}: ${sp.thisMonth.sessions} sessions, ${money(sp.thisMonth.pence)}.`) : null,
      sp?.pending ? h('p', { class: 'muted' }, `From ${fmtDay(sp.pending.from)}: ${sp.pending.perWeek} a week, ${sp.pending.days.map(x => x[0].toUpperCase() + x.slice(1)).join(', ')}.`) : null,
      factRow([{ label: 'Paid so far', value: money(d.ltvPence) }, monthly ? { label: 'Recurring', value: `${money(monthly)} a month` } : null])),
      slab('Packs', null, pkgs.length ? h('div', { class: 'bl-meters' }, pkgs.map(p => h('div', { class: 'bl-meter' },
        h('div', { class: 'spread' }, h('span', { class: 'strong' }, p.name), h('span', { class: p.left <= 1 ? 'tone-attention strong' : 'strong' }, `${p.left} of ${p.sessionsTotal} left`)),
        progressBar((p.sessionsUsed / p.sessionsTotal) * 100, { tone: p.left <= 1 ? 'attention' : 'accent' }),
        h('div', { class: 'spread' }, h('span', { class: 'muted' }, `Runs out ${fmtDay(p.expiresOn)}${p.moves.length ? `, last used ${fmtDay(p.moves.find(m => m.delta < 0)?.at?.slice(0, 10) ?? p.startsOn)}` : ''}`),
          h('button', { type: 'button', class: 'btn small', onclick: async () => { if (await creditsSheet(p)) reload(); } }, 'Sessions'))))) : h('p', { class: 'muted m0' }, 'No active packs.'),
      d.schedules.length ? [h('h3', { class: 'bl-cl-h3' }, 'Recurring billing'), h('ul', { class: 'bl-mini' }, d.schedules.map(s => h('li', null,
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, s.label), h('div', { class: 'muted' }, `${s.text}${s.status === 'active' ? `, next ${fmtDay(s.nextOn)}` : ''}`)), statusPill(s.status))))] : null),
      slab('Payments', null, d.payments.length ? h('ul', { class: 'bl-mini' }, d.payments.slice(0, 5).map(p => h('li', null,
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, fmtDay(p.receivedOn)), h('div', { class: 'muted' }, `${methodLabel(p.method)}${p.invoiceNumber ? `, ${p.invoiceNumber}` : ', on account'}${p.voidedAt ? ', voided' : ''}`)),
        h('span', { class: `ui-amt${p.voidedAt ? ' zero' : ''}` }, money(p.amountPence))))) : h('p', { class: 'muted m0' }, 'No payments yet.')))));
}

const WEEK = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']];
/** Put a client on a plan by hand, for someone who doesn't pay by card. Resolves true once done. */
async function planSheet(client, d) {
  const first = firstName(client.name);
  if (d.subscription?.live) {
    await confirmBox(`${first} pays by card`, { ok: 'OK', cancel: 'Close', detail: `They change or cancel their plan in the app, under Plans and prices, so the card is always right.` });
    return false;
  }
  const { plans: list } = await plans(true).catch(() => ({ plans: [] }));
  if (!list.length) { toast('Your plans didn’t load. Try again.', { error: true }); return false; }
  return sheet(`${first}’s plan`, (body, close) => {
    const status = h('div', { role: 'status' }), rows = h('div', { class: 'bl-pick', role: 'group', 'aria-label': 'Plans' }), more = h('div', { class: 'mt' });
    let pick = list.find(p => p.id === (d.plan.id || 'none')) ?? list[0], every = d.plan.price?.every ?? null, days = d.sessionPlan?.days ?? [];
    const was = pick.id, now = () => JSON.stringify([pick.id, every, days]);
    let start = null;
    const draw = focus => {
      if (!pick.prices.some(p => p.every === every)) every = (pick.prices.find(p => p.every === 'month') ?? pick.prices[0])?.every ?? null;
      fill(rows, list.filter(p => p.listed || p.id === was || p === pick || p.id === 'none').concat(list.filter(p => !p.listed && p.id !== was && p !== pick && p.id !== 'none')).map(p => h('button', { type: 'button', class: `bl-pick-row${p === pick ? ' sel' : ''}`, 'aria-pressed': String(p === pick), 'data-id': p.id, onclick: () => { pick = p; draw(p.id); } },
        h('span', { class: 'grow' }, h('span', { class: 'strong' }, p.name), p.listed ? null : h('span', { class: 'muted' }, ' · not on sale')), h('span', null, p.priceText))));
      if (focus) [...rows.children].find(x => x.dataset.id === focus)?.focus();
      save.disabled = now() === start && !(every === 'once' && was !== 'none');
      const price = pick.prices.find(p => p.every === every);
      fill(more,
        pick.prices.length > 1 ? field('How they pay', segmentedNav(pick.prices.map(p => [p.every, p.text]), every, x => { every = x; draw(); }, { label: 'How they pay' })) : null,
        pick.pricing === 'perSession' ? h('div', { class: 'field' }, h('label', null, `Which days they train, up to ${pick.maxPerWeek}`), h('div', { class: 'bl-types', role: 'group', 'aria-label': 'Which days they train' }, WEEK.map(([id, l]) => h('button', { type: 'button', class: `opt${days.includes(id) ? ' on' : ''}`, 'aria-pressed': String(days.includes(id)), disabled: !days.includes(id) && days.length >= pick.maxPerWeek,
          onclick: () => { days = days.includes(id) ? days.filter(x => x !== id) : [...days, id]; draw(); [...more.querySelectorAll('.opt')][WEEK.findIndex(w => w[0] === id)]?.focus(); } }, l)))) : null,
        h('p', { class: 'muted m0' }, pick.id === was && every !== 'once' && (was === 'none' || (now() === start && pick.pricing !== 'perSession')) ? (was === 'none' ? `Pick the plan ${first} is on with you.` : `This is what ${first} has now.`)
          : pick.id === 'none' ? `${first} keeps the app, and the plan stops today.`
          : `It starts today${price?.every === 'once' ? ' and ends by itself' : ''}, and ${first} is told. Nothing is charged: send an invoice${price?.every === 'once' || price?.every === 'adhoc' ? '' : ' or start a repeat invoice'} from this page.${price?.every === 'adhoc' ? '' : ' They keep this price if you change the plan’s later.'}`),
        d.plan.endsOn && !(pick.id === was && every === 'once') ? h('p', { class: 'tone-attention strong' }, `What they have now ${d.plan.paid ? 'is paid for' : 'runs'} until ${fmtDay(d.plan.endsOn)}. Changing it ends that today${d.plan.paid ? ', and gives nothing back by itself' : ''}.`) : null);
    };
    const save = button('Save', () => busy(save, status, async () => {
      if (pick.pricing === 'perSession' && !days.length) throw wrong('Choose the days they train.', more.querySelector('.opt'));
      await api('PUT', `/api/coach/clients/${enc(client.id)}/plan`, { plan: pick.id, ...(every ? { interval: every } : {}), ...(pick.pricing === 'perSession' ? { perWeek: days.length, days } : {}) });
      state.clients = null;
      toast(pick.id === 'none' ? `${first} has no plan now` : `${first} is on ${pick.name}`); close(true);
    }), { kind: 'primary' });
    draw(); start = now(); draw();
    body.append(rows, more, status);
    close.changed = () => now() !== start;
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

/** A package's credit history, and a manual adjustment (a session given back, or taken for an off-app booking). */
function creditsSheet(p) {
  const REASON = { booking: 'Booked', refund: 'Cancelled in time: credit back' };
  return sheet(`${p.name} · credits`, (body, close) => {
    let delta = 1;
    const status = h('div', { role: 'status' });
    const reason = h('input', { maxlength: '120', placeholder: 'Session in the park, not booked in the app' });
    body.append(
      h('div', { class: 'bl-sell-sum' }, h('span', { class: 'bl-pack-n' }, String(p.left)), h('div', { class: 'grow' }, h('div', { class: 'strong' }, `${p.left} of ${p.sessionsTotal} left`), h('div', { class: 'small muted' }, `Expires ${fmtDay(p.expiresOn)}`))),
      p.moves.length ? h('ul', { class: 'bl-mini' }, p.moves.map(m => h('li', null,
        h('span', { class: `t-num strong ${m.delta < 0 ? '' : 'tone-ok'}` }, m.delta > 0 ? `+${m.delta}` : String(m.delta)),
        h('span', { class: 'grow' }, REASON[m.reason] ?? (m.reason.startsWith('pause:') ? `Paused: expiry moved ${m.reason.slice(7)}` : m.reason.replace(/^adjust: /, 'Adjusted: '))),
        h('span', { class: 'small muted' }, fmtDay(m.at.slice(0, 10)))))) : h('p', { class: 'small muted' }, 'No credits used yet.'),
      h('div', { class: 'bl-k bl-sub-k' }, 'Adjust'),
      h('div', { class: 'row' }, h('select', { 'aria-label': 'Change', onchange: e => { delta = Number(e.target.value); } }, h('option', { value: '1' }, 'Give one back (+1)'), h('option', { value: '-1' }, 'Use one (−1)')), reason),
      status);
    const save = button('Save adjustment', () => busy(save, status, async () => {
      await api('POST', `/api/billing/client-packages/${enc(p.id)}/adjust`, { delta, reason: reason.value.trim() || (delta > 0 ? 'Given back' : 'Used outside the app') });
      toast('Credits adjusted'); close(true);
    }), { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Close', () => close.leave()), save);
  });
}

function choosePackage(list) {
  return sheet('Which pack?', (body, close) => {
    body.append(h('div', { class: 'bl-pick' }, list.map(p => h('button', { type: 'button', class: 'bl-pick-row', onclick: () => close(p) },
      h('span', { class: 'bl-pack-n small' }, String(p.sessions)), h('span', { class: 'grow' }, h('span', { class: 'strong' }, p.name), h('span', { class: 'small muted' }, ` · ${money(p.pricePence)}`))))));
  });
}

