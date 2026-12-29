/*
 * Clients (docs/design/desk-v2.md F5, WP2): the clients list (a sortable
 * table with stage and pinned-segment views, health rings, onboarding
 * progress and bulk actions) and one client's page: their name with plan and
 * status, every registered client action, a row of facts, and in the advanced
 * desk the stage menu, health ring, tags and states; then the client tabs. The
 * Overview is overview.js; Timeline and Notes register from f-crm.js, Sessions
 * from f-diary.js. The studio tabs (Plan, Letters, Progress, Health) live below.
 *
 * Registry hosts: tabs are registerClientTab entries (the built-in ones
 * register here), the head draws registerClientAction buttons (the first few,
 * then More), and the list feeds registerBulkAction items to the table's bulk bar.
 */
import {
  addDays, api, apiBlob, avatar, bone, busy, button, capabilities, card, clientById, clients, confirmBox, DAYS, emptyCard,
  errorLine, eyebrow, failed, fault, field, fill, firstName, fmtMoney, fmtRelative, fmtShort, fmtTime, fmtWeekday, go, h,
  icon, isSimple, link, londonParts, MAIN_TABS, mondayOf, MONTHS, parseDay, pill, planName, planPlates, plans, q, refresh,
  registerClientTab, registered, route, setCrumbs, setHashQuery, sheet, state, svgEl, switchRow, toast, todayLondon,
} from './core.js';
import { dataTable, dayStrip, emptyHero, factRow, menu, pageHead, popover, progressBar, scoreRing, segmentedNav, skeleton, slideOver, tabs, tagChip, tagPicker, timeline } from './ui.js';
import {
  BAND, EXIT, STAGE, allTags, bandOf, changed as crmChanged, crmClients, dropTags, healthRing, openEnd, openPause, resume, stagePill, trendChip, withScorePopover,
} from './f-crm.js';
import { overviewTab, statusPills } from './overview.js';
import { lettersSection } from './letters.js';
import { exerciseLibrary, liftList, loadedBar, whenSeen } from './lift.js';

// MARK: - Formatting (the iPhone app's Fmt)

const enc = encodeURIComponent;
const fmtN = (v, digits = 1) => (v === null || v === undefined ? '–' : Number(v).toLocaleString('en-GB', { maximumFractionDigits: digits }));
const pad2 = n => String(n).padStart(2, '0');
/** "8h 06m" */
const fmtHM = m => { const t = Math.round(m); return `${Math.floor(t / 60)}h ${pad2(t % 60)}m`; };
/** "32 min", or "1h 05m" from an hour. */
const fmtDuration = m => { const t = Math.round(m); return t < 60 ? `${t} min` : `${Math.floor(t / 60)}h ${pad2(t % 60)}m`; };
/** "+1.2", "−0.8" */
const fmtDelta = v => (v < 0 ? `−${fmtN(-v)}` : v > 0 ? `+${fmtN(v)}` : fmtN(v));
/** "Mon" for a YYYY-MM-DD day. */
const weekdayOf = s => DAYS[parseDay(s).getUTCDay()];
/** "Aug 2026" */
const monthYear = s => { const d = parseDay(s); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
// MARK: - Small pieces

/** A wide button that adds one more ("Add an exercise"). */
const addRow = (text, onclick) => h('button', { class: 'add-row', type: 'button', onclick }, icon('plus', 20), text);
/** A slab with its heading, and whatever belongs on the right of the heading. */
const slab = (title, right, ...body) => h('section', { class: 'slab' }, h('div', { class: 'slab-head' }, h('h2', null, title), right), body);

/** The shape of what is coming, then the content, or an error with Try again. */
async function loadInto(box, view, loader, draw, waiting = skeleton('card', { rows: 4 })) {
  fill(box, waiting);
  try {
    const data = await loader();
    if (!view.fresh() || !box.isConnected) return;
    fill(box);
    draw(data);
  } catch (err) {
    if (!view.fresh()) return;
    fill(box, failed(err, () => loadInto(box, view, loader, draw, waiting)));
  }
}

/** A button that opens a menu. items: [[label, fn]]. */
const menuButton = (label, items) => h('button', { class: 'btn small', type: 'button', disabled: !items.length, 'aria-haspopup': 'menu',
  onclick: e => menu(e.currentTarget, items.map(([text, fn]) => ({ label: text, onclick: fn })), { label }) }, label, icon('expand_more', 18));

/** "‹ › 23 to 29 November", with anything else for the row on its right. */
const weekNav = (monday, step, ...right) => h('div', { class: 'cl-weeknav' },
  h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous week', onclick: () => step(-7) }, icon('back', 20)),
  h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next week', onclick: () => step(7) }, icon('chevron', 20)),
  h('h2', { class: 'grow' }, `Week of ${fmtShort(monday)}`), right);

const checkCircle = on => h('span', { class: 'pick-check' + (on ? ' on' : '') }, on ? icon('check', 20) : null);

// MARK: - Clients list (F5): stage and segment views over one sortable table

const STAGE_ORDER = ['onboarding', 'active', 'atRisk', 'paused', 'churned', 'alumni'];
const COACHING = new Set(['onboarding', 'active', 'atRisk']);
const QUIET_DAYS = 4; // as server/needs.mjs, so this list and Today agree on who has gone quiet
/** The simple desk's list is grouped by what to do about people. */
function clientGroup(c) {
  if (c.stage === 'paused') return { key: 'paused', order: 4, title: 'Paused', line: 'Their coaching is on hold.' };
  if (c.stage === 'churned') return { key: 'stopped', order: 5, title: 'Stopped', line: 'They left. You can still write to them.' };
  if (c.stage === 'alumni') return { key: 'finished', order: 6, title: 'Finished', line: 'They got what they came for.' };
  if (!c.lastActiveAt) return { key: 'new', order: 3, title: 'New', line: 'Joined, and nothing from them yet.' };
  if (c.daysQuiet >= QUIET_DAYS) return { key: 'quiet', order: 1, title: 'Gone quiet', line: `Nothing from them for ${QUIET_DAYS} days or more. A short message often helps.` };
  return { key: 'training', order: 2, title: 'Training', line: 'Active in the last few days.' };
}
const ago = c => (!c.lastActiveAt ? 'Not yet' : c.daysQuiet >= QUIET_DAYS ? `${c.daysQuiet} days ago` : fmtRelative(c.lastActiveAt).replace(/^(\d+) h ago$/, (_, n) => `${n} ${n === '1' ? 'hour' : 'hours'} ago`));

route('/clients', async (el, _params, view) => {
  const named = plans().catch(() => null); // the coach's plan names, fetched beside the list
  setCrumbs([{ label: 'Clients', path: '/clients' }]);
  const sub = h('span', null, ' ');
  const kpis = h('div', { class: 'crm-kpis' }, [0, 1, 2, 3].map(() => h('div', { class: 'crm-kpi' }, skeleton('lines', { rows: 2 }))));
  const viewsBar = h('div', { class: 'ui-tabs crm-views', role: 'toolbar', 'aria-label': 'Views' });
  const note = h('div');
  const tableBox = h('div', { class: 'crm-table card flush' }, skeleton('people', { rows: 7 }));
  const bar = h('div', { class: 'crm-bar' }, viewsBar);
  el.append(
    pageHead({ eyebrow: 'Clients', title: 'Clients', sub, actions: isSimple() ? [] : [
      link('/segments', { class: 'btn' }, icon('filter_alt', 18), 'Segments'),
      link('/retention', { class: 'btn' }, icon('monitor_heart', 18), 'Retention'),
    ] }),
    ...(isSimple() ? [] : [kpis]), bar, note, tableBox);

  let all, onboarding = new Map(), segments = [];
  try {
    const [list, onb, segs] = await Promise.all([
      crmClients(true),
      api('GET', '/api/onboarding').then(r => r.clients).catch(() => []),
      api('GET', '/api/segments').then(r => r.segments).catch(() => []),
      named,
    ]);
    all = list;
    onboarding = new Map(onb.map(o => [o.client.id, o]));
    segments = segs;
  } catch (err) {
    if (view.fresh()) fill(tableBox, failed(err, refresh));
    return;
  }
  if (!view.fresh()) return;
  clients(true).catch(() => null); // keep the shell's client cache (palette, panels) in step

  // KPIs
  const coaching = all.filter(c => COACHING.has(c.stage));
  const scored = coaching.filter(c => c.health !== null && c.health !== undefined);
  const avg = scored.length ? Math.round(scored.reduce((n, c) => n + c.health, 0) / scored.length) : null;
  const atRisk = all.filter(c => c.stage === 'atRisk').length;
  const stuck = [...onboarding.values()].filter(o => o.stalled).length;
  fill(sub, h('b', null, String(all.length)), all.length === 1 ? ' person' : ' people', h('br'), h('b', null, String(coaching.length)), ' coaching now');
  const kpi = (label, value, detail, { tone = null, ring = null, path = null } = {}) => {
    const inner = [h('div', { class: 'crm-kpi-k' }, label), h('div', { class: 'crm-kpi-v' }, ring, h('span', { class: `t-num crm-kpi-n${tone ? ` tone-${tone}` : ''}` }, value)), h('div', { class: 'tiny muted' }, detail)];
    return path ? link(path, { class: 'crm-kpi' }, inner) : h('div', { class: 'crm-kpi' }, inner);
  };
  fill(kpis,
    kpi('Coaching now', String(coaching.length), `${all.filter(c => c.stage === 'active').length} active · ${all.filter(c => c.stage === 'onboarding').length} onboarding`),
    kpi('Average health', avg === null ? '–' : String(avg), avg === null ? 'No scores yet' : BAND[bandOf(avg)].word, { ring: avg === null ? null : healthDot(avg) }),
    kpi('At risk', String(atRisk), atRisk ? 'Open the radar' : 'Nobody slipping', { tone: atRisk ? 'urgent' : null, path: '/retention' }),
    kpi('Onboarding', String(onboarding.size), stuck ? `${stuck} stuck` : onboarding.size ? 'All moving' : 'Everyone onboarded', { tone: stuck ? 'attention' : null, path: '/clients?stage=onboarding' }));

  // Views: All, by stage, by pinned segment.
  const q0 = view.query;
  let current = q0.get('segment') ? { type: 'segment', id: q0.get('segment') } : q0.get('stage') && STAGE_ORDER.includes(q0.get('stage')) ? { type: 'stage', id: q0.get('stage') } : { type: 'all' };
  const pinned = segments.filter(s => s.pinned || s.id === current.id);
  const counts = Object.fromEntries(STAGE_ORDER.map(s => [s, all.filter(c => c.stage === s).length]));
  const drawViews = () => {
    const chipBtn = (on, label, n, onclick, extra = null) => h('button', { type: 'button', class: 'ui-tab' + (on ? ' sel' : ''), 'aria-pressed': String(on), onclick }, extra, label, n === null ? null : h('span', { class: 'ui-count' }, String(n)));
    fill(viewsBar,
      chipBtn(current.type === 'all', 'All', all.length, () => pick({ type: 'all' })),
      STAGE_ORDER.filter(s => (counts[s] && (!isSimple() || !COACHING.has(s))) || current.id === s).map(s => chipBtn(current.type === 'stage' && current.id === s, (isSimple() && { churned: 'Stopped', alumni: 'Finished' }[s]) || STAGE[s].word, counts[s], () => pick({ type: 'stage', id: s }))),
      (isSimple() ? [] : pinned).map(s => chipBtn(current.type === 'segment' && current.id === s.id, s.name, s.count, () => pick({ type: 'segment', id: s.id }), icon('star', 14, { filled: true }))),
      isSimple() ? null : link('/segments', { class: 'ui-tab' }, icon('add', 18), 'Segment'));
    viewsBar.hidden = isSimple() && viewsBar.childElementCount < 2;
  };
  const pick = async v => {
    current = v;
    setHashQuery({ stage: v.type === 'stage' ? v.id : null, segment: v.type === 'segment' ? v.id : null });
    drawViews();
    await applyView();
  };

  const bulk = registered.bulkActions('clients');
  const book = registered.clientActions().find(a => a.id === 'book');
  const nextAt = iso => { const { day, time } = londonParts(iso), today = todayLondon(); return `${day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : `${weekdayOf(day)} ${fmtShort(day)}`}, ${time}`; };
  const hasBalance = all.some(c => c.balancePence !== undefined);
  const columns = [
    { key: 'name', label: 'Client', sort: true, phone: 'main', render: c => h('span', { class: 'crm-cell-who' }, avatar(c.initials || c.name, isSimple() ? 48 : 40),
      h('span', { class: 'crm-cell-name' }, h('span', { class: 'ui-name' }, c.name, c.unread ? h('span', { class: 'crm-unread', title: `${c.unread} unread` }, h('span', { class: 'ui-sr' }, `, ${c.unread} unread`)) : null),
        h('span', { class: 'crm-since' }, c.since ? `Since ${MONTHS[Number(c.since.slice(5, 7)) - 1]} ${c.since.slice(0, 4)}` : ''))) },
    { key: 'stage', label: 'Stage', phone: 'end', sort: c => STAGE_ORDER.indexOf(c.stage), render: c => stagePill(c.stage, { manual: c.manual, small: true }) },
    { key: 'health', label: 'Health', sort: c => c.health ?? 1000, render: c => h('span', { class: 'crm-cell-health' }, healthRingSmall(c.health, c.band), trendChip(c.trend)) },
    { key: 'onboarding', label: 'Onboarding', sort: c => onboarding.get(c.id)?.pct ?? 101, render: c => {
      const o = onboarding.get(c.id);
      if (!o) return null;
      return h('span', { class: 'crm-onb' + (o.stalled ? ' stuck' : '') }, h('span', { class: 'crm-onb-bar' }, h('span', { style: { '--pct': `${o.pct}%` } })), h('span', { class: 't-num tiny' }, `${o.done}/${o.total}`));
    } },
    { key: 'planName', label: 'Plan', phone: 'sub', sort: c => state.plans?.plans.findIndex(p => p.id === c.plan) ?? 0, render: c => planPlates(c.plan, c.planName) },
    { key: 'lastActiveAt', label: 'Last active', phone: 'end2', sort: c => c.lastActiveAt ?? '', render: c => h('span', { class: c.daysQuiet >= QUIET_DAYS ? 'tone-attention strong' : 'muted' }, ago(c)) },
    { key: 'nextSessionAt', label: 'Next session', sort: c => c.nextSessionAt ?? '9', render: c => (c.nextSessionAt ? h('span', { class: 'strong' }, nextAt(c.nextSessionAt))
      : book && COACHING.has(c.stage) ? h('button', { type: 'button', class: 'link crm-book', 'aria-label': `Book a session with ${c.name}`, onclick: () => book.run(c) }, 'Book') : h('span', { class: 'faint' }, 'None')) },
    hasBalance ? { key: 'balancePence', label: 'Balance', align: 'right', phone: isSimple() ? 'end' : null, sort: c => c.balancePence ?? 0,
      render: c => (c.balancePence ? h('span', { class: `ui-amt tone-${c.balancePence > 0 ? 'attention' : 'ok'}` }, c.balancePence > 0 ? fmtMoney(c.balancePence) : `${fmtMoney(-c.balancePence)} credit`) : h('span', { class: 'ui-amt zero' }, 'Nothing due')) } : null,
    { key: 'tags', label: 'Tags', render: c => h('span', { class: 'crm-cell-tags', title: c.tags.map(t => t.name).join(', ') || null },
      c.tags.slice(0, 1).map(t => tagChip({ ...t, name: t.name.length > 14 ? `${t.name.slice(0, 13)}…` : t.name })), c.tags.length > 1 ? h('span', { class: 'tiny muted' }, `+${c.tags.length - 1}`) : null) },
  ].filter(c => c && !(isSimple() && ['stage', 'health', 'onboarding', 'tags'].includes(c.key)));
  const table = dataTable({
    columns, rows: [], selectable: bulk.length > 0, label: 'Clients', initialSort: isSimple() ? null : { key: 'health', dir: 1 },
    groupOf: isSimple() ? clientGroup : null, find: 'Find a client',
    bulkActions: bulk.map(a => ({ label: a.label, icon: a.icon, run: rows => a.run(rows.map(r => r.id)) })),
    onRow: c => go(`/clients/${enc(c.id)}`),
    empty: 'Nobody here yet',
  });
  table.el.classList.add('crm-dt');
  bar.append(table.tools);
  tableBox.className = 'crm-table';
  fill(tableBox, table.el);
  // Quietest first, then soonest session, then by name.
  if (isSimple()) all = [...all].sort((a, b) => (b.daysQuiet >= QUIET_DAYS ? b.daysQuiet : 0) - (a.daysQuiet >= QUIET_DAYS ? a.daysQuiet : 0) || (a.nextSessionAt ?? '9').localeCompare(b.nextSessionAt ?? '9') || a.name.localeCompare(b.name));

  async function applyView() {
    fill(note);
    if (current.type === 'all') return table.setRows(all.filter(c => c.stage !== 'churned' && c.stage !== 'alumni').concat(all.filter(c => c.stage === 'churned' || c.stage === 'alumni')));
    if (current.type === 'stage') return table.setRows(all.filter(c => c.stage === current.id));
    try {
      const r = await api('POST', '/api/segments/preview', { audience: { segmentId: current.id } });
      const ids = new Set(r.clients.map(c => c.id));
      table.setRows(all.filter(c => ids.has(c.id)));
      if (r.count > r.clients.length) fill(note, h('p', { class: 'small muted' }, `Showing the first ${r.clients.length} of ${r.count}.`));
    } catch (err) { fill(note, failed(err, applyView)); table.setRows([]); }
  }
  drawViews();
  await applyView();
});

/** A small ring for table rows (no band word). */
function healthRingSmall(health, band) {
  if (health === null || health === undefined) return h('span', { class: 'muted small' }, '–');
  const r = scoreRing(health, { size: 40, label: 'Health', band: { word: BAND[band]?.word ?? '', tone: BAND[band]?.tone ?? 'data' } });
  r.classList.add('crm-ring-s');
  return r;
}
const healthDot = v => healthRingSmall(v, bandOf(v));

// MARK: - One client (F5: Client 360)

// The built-in tabs; packages add theirs with registerClientTab({key, label, order, render}).
// render(box, {client, detail, view}) also gets {ctx, anchor} here, which the built-in tabs use.
for (const [key, label, order, draw] of [
  ['overview', 'Overview', 10, (box, { ctx, openLetter }) => overviewTab(box, ctx, { openLetter })],
  ['plan', 'Plan', 30, (box, { ctx, anchor }) => planTab(box, ctx, { anchor })],
  ['letters', 'Letters', 40, (box, { ctx, anchor }) => lettersTab(box, ctx, { anchor })],
  ['progress', 'Progress', 60, (box, { ctx, anchor }) => progressTab(box, ctx, { anchor })],
  ['health', 'Health', 70, (box, { ctx, anchor }) => healthTab(box, ctx, { anchor })],
]) registerClientTab({ key, label, order, render: draw }, { fallback: true });
/** Old and deep-link names: Feedback became Letters, Habits moved into the Overview. */
const ALIASES = { feedback: 'letters', habits: 'overview', letter: 'overview', checkins: 'letters', forms: 'letters', autoflows: 'letters' };
/** Sections of the Letters tab other screens may link to: #/clients/<id>/forms scrolls there. */
const LETTERS_SECTIONS = ['checkins', 'forms', 'autoflows'];
const details = new Map(); // client id → last GET /api/coach/clients/:id, so switching tabs doesn't flash

route('/clients/:id/:tab?', async (el, params, view) => {
  plans().catch(() => null);
  const id = params.id;
  const anchor = LETTERS_SECTIONS.includes(params.tab) ? params.tab : null;
  const tabList = registered.clientTabs();
  const tab = tabList.some(t => t.key === params.tab) ? params.tab : ALIASES[params.tab] ?? 'overview';
  const summary = clientById(id);
  const head = h('div', { class: `crm-top tab-${tab}` });
  const body = h('div', { class: 'cl-tab' });
  const ctx = { id, view, name: summary?.name || details.get(id)?.client.name || '', planName: planName(summary?.plan) };
  ctx.first = () => firstName(ctx.name);
  ctx.exercisePicker = exercisePicker;
  ctx.assignProgram = () => giveProgramSheet({ id, name: ctx.name });
  ctx.sendForm = () => sendFormSheet(ctx);

  const extra = { loaded: false, crm: null, life: null, facts: null, outreach: null, consent: null };
  const drawHead = (detail, error) => {
    const c = detail?.client;
    if (c) { ctx.name = c.name; ctx.planName = planName(c.plan); }
    const who = { id, name: ctx.name, ...(summary || {}), ...(c || {}), ...(extra.crm || {}) };
    setCrumbs([{ label: 'Clients', path: '/clients' }, ...(ctx.name ? [{ label: ctx.name, path: `/clients/${enc(id)}` }, ...(tab === 'overview' ? [] : [{ label: tabList.find(t => t.key === tab)?.label || tab }])] : [])]);
    // Nothing is known about them: the one true thing to say is that it did not load.
    if (error && !detail) { fill(head, failed(error, refresh)); body.hidden = true; return; }
    fill(head,
      clientHead({ id, who, detail, extra, reload: reloadExtra }),
      error ? failed(error, () => ctx.reloadDetail()) : null,
      h('nav', { class: 'ui-tabs crm-tabs', 'aria-label': 'Client' }, tabList.filter(t => !isSimple() || MAIN_TABS.includes(t.key) || t.key === tab).map(t =>
        link(`/clients/${enc(id)}/${t.key}`, { class: 'ui-tab' + (t.key === tab ? ' sel' : ''), 'aria-current': t.key === tab ? 'page' : null }, t.label)),
      isSimple() ? h('button', { type: 'button', class: 'ui-tab', 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, tabList.filter(t => !MAIN_TABS.includes(t.key) && t.key !== tab)
        .map(t => ({ label: t.label, onclick: () => go(`/clients/${enc(id)}/${t.key}`) })), { label: 'More about them' }) }, 'More', icon('expand_more', 16)) : null));
    const nav = head.lastElementChild, on = nav.querySelector('.sel');
    if (on && on.offsetLeft + on.offsetWidth > nav.offsetLeft + nav.clientWidth) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - 60; // a phone's row of tabs is longer than its screen
  };
  drawHead(details.get(id) || null);
  el.append(head, body);

  // The header loads beside the tab; the Overview shares the same request.
  let pending = null;
  ctx.reloadDetail = () => {
    pending = api('GET', `/api/coach/clients/${enc(id)}`).then(d => {
      details.set(id, d);
      if (view.fresh()) drawHead(d);
      return d;
    });
    pending.catch(err => { if (view.fresh()) drawHead(details.get(id) || null, err); });
    return pending;
  };
  ctx.detail = () => pending;
  ctx.reloadDetail();
  // The CRM side of the header (stage, score, tags, money, consent, outreach), each part optional.
  async function reloadExtra() {
    const caps = await capabilities();
    const has = name => caps.features.includes(name);
    const [list, life, facts, outreach, consent] = await Promise.all([
      crmClients(true).catch(() => []),
      api('GET', `/api/coach/clients/${enc(id)}/lifecycle`).catch(() => null),
      api('GET', `/api/facts/clients/${enc(id)}`).then(r => r.facts).catch(() => null),
      api('GET', `/api/coach/clients/${enc(id)}/outreach`).then(r => r.outreach).catch(() => null),
      has('voice') ? api('GET', `/api/coach/clients/${enc(id)}/ai-consent`).catch(() => null) : null,
    ]);
    Object.assign(extra, { loaded: true, crm: list.find(x => x.id === id) ?? null, life, facts, outreach, consent });
    if (view.fresh() && !body.hidden) drawHead(details.get(id) || null);
  }
  reloadExtra();
  const onChanged = e => { if ((!e.detail?.clientId || e.detail.clientId === id) && view.fresh()) { reloadExtra(); if (tab === 'overview') ctx.reloadDetail(); } };
  window.addEventListener('crm:changed', onChanged);
  view.onLeave(() => window.removeEventListener('crm:changed', onChanged));

  const entry = tabList.find(t => t.key === tab);
  const client = { id, ...(summary || {}) };
  // Built-in tabs load their own data beside the header; a package's tab gets the detail once it is in.
  const builtIn = ['overview', 'plan', 'letters', 'progress', 'health'].includes(tab);
  const detail = details.get(id) || (builtIn && ctx.name ? null : await ctx.detail()?.catch(() => null));
  if (!view.fresh() || body.hidden) return;
  await entry.render(body, { client: { ...client, name: ctx.name, ...(detail?.client || {}) }, detail, view, ctx, anchor, openLetter: params.tab === 'letter' });
});

/** The page's head: the name as the title, plan and status beside it, the actions, then the facts (and in the advanced desk the CRM row). */
function clientHead({ id, who, detail, extra, reload }) {
  const crm = extra.crm, life = extra.life, facts = extra.facts || {}, simple = isSimple();
  const base = `/clients/${enc(id)}`;
  const day = iso => `${weekdayOf(londonParts(iso).day)} ${fmtShort(londonParts(iso).day)}, ${fmtTime(iso)}`;
  const has = k => k in facts && facts[k] !== null;
  const next = detail?.nextBooking?.start ?? crm?.nextSessionAt, owes = facts['billing.balance'];
  const known = !!detail && extra.loaded;

  // The first few actions as buttons (a phone keeps two), the rest under More.
  const acts = registered.clientActions();
  const main = simple ? 3 : 4;
  const more = e => menu(e.currentTarget, acts.slice(matchMedia('(max-width:820px)').matches ? 2 : main)
    .map(a => ({ label: a.label, icon: a.icon, onclick: () => a.run(who) })), { label: `More for ${firstName(who.name)}` });
  const actions = [
    ...acts.slice(0, main).map((a, i) => h('button', { type: 'button', class: `btn${i === 0 ? ' primary' : ''}${i > 1 ? ' hide-phone' : ''}`, 'data-action': a.id, disabled: !who.name, onclick: () => a.run(who) }, a.label)),
    acts.length > 2 ? h('button', { type: 'button', class: 'btn', 'aria-haspopup': 'menu', disabled: !who.name, onclick: more }, 'More', icon('expand_more', 18)) : null];

  const states = [
    life?.stage === 'paused' && life.pausedUntil ? pillState('pause_circle', `Back ${fmtShort(life.pausedUntil)}`, 'warn') : null,
    life?.endedAt && ['churned', 'alumni'].includes(life.stage) ? pillState('logout', [`Ended ${fmtShort(londonParts(life.endedAt).day)}`, EXIT[life.exitReason]].filter(Boolean).join(', ')) : null];
  return [
    pageHead({ title: who.name || bone('4em'), sub: h('span', { class: 'crm-who', 'aria-busy': detail ? null : 'true' }, who.plan ? planPlates(who.plan, planName(who.plan)) : bone('8em'), detail ? statusPills(detail) : bone('6em'), simple ? states : null), actions }),
    factRow([
      { label: 'Next session', value: next ? day(next) : detail ? 'None booked' : bone('7em'), to: `${base}/sessions` },
      has('billing.balance') ? { label: owes < 0 ? 'In credit' : 'Owes', value: owes ? fmtMoney(Math.abs(owes)) : 'Nothing', tone: owes > 0 ? 'attention' : null, to: `${base}/billing` } : null,
      has('billing.credits') ? { label: 'Sessions left', value: String(facts['billing.credits']), to: `${base}/billing` } : null,
      !simple && has('billing.ltv') ? { label: 'Paid so far', value: fmtMoney(facts['billing.ltv']) } : null,
      !simple && facts['campaign.name'] ? { label: 'Campaign', value: String(facts['campaign.name']) } : null,
      crm || !known ? { label: 'Last active', value: crm ? (crm.lastActiveAt ? ago(crm) : 'Not yet') : bone('5em'), tone: crm?.daysQuiet >= 7 ? 'attention' : null } : null,
      who.since || !known ? { label: 'With you since', value: who.since ? monthYear(String(who.since).slice(0, 10)) : bone('4em') } : null,
    ], { className: 'crm-facts' }),
    simple ? null : crmRow({ id, who, extra, reload, states }),
  ];
}

const pillState = (glyph, text, tone = '', attrs = null) => h(attrs ? 'button' : 'span', { ...(attrs ? { type: 'button', ...attrs } : {}), class: `crm-state ${tone}` }, icon(glyph, 18), text);

/** The advanced desk's row: health, stage, tags, and what they have agreed to. */
function crmRow({ id, who, extra, reload, states }) {
  const crm = extra.crm, life = extra.life, o = extra.outreach, consent = extra.consent;
  const stage = life?.stage ?? crm?.stage ?? null;
  const tagsBox = h('div', { class: 'crm-tags' });
  if (crm) {
    allTags().then(all => fill(tagsBox, tagPicker({ selected: crm.tags.map(t => t.id), all, allowCreate: true, onChange: async ids => {
      try { await api('PUT', `/api/coach/clients/${enc(id)}/tags`, { tagIds: ids }); dropTags(); crmChanged(id); } catch (err) { toast(err.message, { error: true }); }
    } }))).catch(() => fill(tagsBox, crm.tags.map(t => tagChip(t))));
  }
  return h('div', { class: 'crm-row' },
    crm && crm.health !== null ? withScorePopover(h('div', { class: 'crm-health', role: 'button', 'aria-label': `Health ${crm.health}, ${BAND[crm.band]?.word}. Show why` },
      healthRing(crm.health, crm.band, { size: 60 }), trendChip(crm.trend)), () => api('GET', `/api/coach/clients/${enc(id)}/score`)) : null,
    stage ? h('button', { type: 'button', class: 'crm-stage-btn', 'aria-haspopup': 'menu', 'aria-label': `Stage: ${STAGE[stage].word}. Change`,
      onclick: e => stageMenu(e.currentTarget, who, life, reload) }, stagePill(stage, { manual: life?.manual }), icon('expand_more', 18)) : null,
    tagsBox,
    h('div', { class: 'crm-states' },
      consent ? pillState('graphic_eq', `Voice AI: ${consent.voice === 'on' ? 'allowed' : consent.voice === 'off' ? 'declined' : 'not asked'}`, consent.voice === 'on' ? 'ok' : '') : null,
      o ? pillState(o.paused ? 'block' : 'campaign', o.paused ? 'Outreach paused' : o.noBroadcasts ? 'No broadcasts' : 'Outreach on', o.paused || o.noBroadcasts ? 'warn' : '',
        { 'aria-haspopup': 'dialog', onclick: e => outreachPopover(e.currentTarget, id, o, reload) }) : null,
      states,
      life ? pillState('cake', life.birthday ? `Birthday ${Number(life.birthday.slice(3))} ${MONTHS[Number(life.birthday.slice(0, 2)) - 1]}` : 'Add birthday', '',
        { 'aria-haspopup': 'dialog', onclick: e => birthdayPopover(e.currentTarget, id, life.birthday, reload) }) : null));
}

/** The stage pill's menu: set a stage, clear the override, pause or resume, end, history. */
function stageMenu(anchor, who, life, reload) {
  const set = async stage => {
    try { await api('PUT', `/api/coach/clients/${enc(who.id)}/lifecycle`, { stage }); toast(`${firstName(who.name)} is now ${STAGE[stage].word}.`); crmChanged(who.id); } catch (err) { toast(err.message, { error: true }); }
  };
  const ended = ['churned', 'alumni'].includes(life?.stage);
  menu(anchor, [
    ...(ended ? [{ label: 'Restart coaching', icon: 'play_arrow', onclick: () => set('active') }] : ['active', 'onboarding', 'atRisk'].filter(s => s !== life?.stage).map(s => ({ label: `Set ${STAGE[s].word}`, icon: STAGE[s].icon, onclick: () => set(s) }))),
    life?.stage !== 'alumni' ? { label: 'Set Alumni', icon: 'workspace_premium', onclick: () => set('alumni') } : null,
    life?.manual ? { label: 'Clear my override', detail: 'Let the rules decide', icon: 'undo', onclick: async () => { await api('PUT', `/api/coach/clients/${enc(who.id)}/lifecycle`, { manual: false }); crmChanged(who.id); } } : null,
    'sep',
    life?.stage === 'paused' ? { label: 'Resume now', icon: 'play_arrow', onclick: () => resume(who) } : !ended ? { label: 'Pause…', icon: 'pause_circle', onclick: () => openPause(who) } : null,
    !ended ? { label: 'End coaching…', icon: 'logout', danger: true, onclick: () => openEnd(who) } : null,
    { label: 'History', icon: 'timeline', onclick: () => slideOver(`${firstName(who.name)} · lifecycle`, body => {
      body.append(timeline((life?.history ?? []).map(x => ({ at: x.at, icon: STAGE[x.stage]?.icon, tone: STAGE[x.stage]?.tone === 'accent' ? 'ok' : STAGE[x.stage]?.tone, title: STAGE[x.stage]?.word ?? x.stage, detail: x.reason }))));
    }) },
  ], { label: 'Stage' });
}

function outreachPopover(anchor, id, o, reload) {
  popover(anchor, box => {
    const put = async patch => {
      try { await api('PUT', `/api/coach/clients/${enc(id)}/outreach`, patch); reload(); } catch (err) { toast(err.message, { error: true }); }
    };
    box.append(h('div', { class: 'ui-eyebrow' }, 'Outreach'),
      switchRow('Pause automated messages', o.paused, v => put({ paused: v }), { detail: 'Automations, campaigns and nudges skip them. You can still message.' }),
      switchRow('No broadcasts', o.noBroadcasts, v => put({ noBroadcasts: v }), { detail: 'Left out of segment broadcasts.' }),
      h('p', { class: 'tiny muted m0' }, `${o.sentToday} of ${o.cap} automated messages sent today.`));
  }, { className: 'crm-pop', label: 'Outreach' });
}

function birthdayPopover(anchor, id, current, reload) {
  popover(anchor, (box, close) => {
    const month = h('select', { 'aria-label': 'Month' }, MONTHS.map((m, i) => h('option', { value: String(i + 1).padStart(2, '0'), selected: current?.slice(0, 2) === String(i + 1).padStart(2, '0') }, m)));
    const day = h('input', { type: 'number', min: '1', max: '31', value: current ? String(Number(current.slice(3))) : '', 'aria-label': 'Day', class: 'crm-bday-day' });
    const save = async value => {
      try { await api('PUT', `/api/coach/clients/${enc(id)}/lifecycle`, { birthday: value }); close(); reload(); } catch (err) { toast(err.message, { error: true }); }
    };
    box.append(h('div', { class: 'ui-eyebrow' }, 'Birthday (day and month only)'), h('div', { class: 'row gap4' }, day, month),
      h('div', { class: 'row end gap4 mt-s' }, current ? button('Remove', () => save(null), { small: true, kind: 'text' }) : null,
        button('Save', () => { const d = Number(day.value); if (!(d >= 1 && d <= 31)) { toast('Pick a day.', { error: true }); return; } save(`${month.value}-${String(d).padStart(2, '0')}`); }, { small: true, kind: 'primary' })));
  }, { className: 'crm-pop', label: 'Birthday' });
}

/** Send one of the coach's forms to this client. */
function sendFormSheet(ctx) {
  return sheet(`Send a form to ${ctx.first()}`, (body, close) => {
    const list = h('div', null, skeleton('people', { rows: 3 }));
    const status = h('div');
    body.append(list, status);
    const load = () => api('GET', '/api/forms').then(f => {
      fill(list, f.forms.length ? card({ class: 'flush' }, f.forms.map(form => h('button', {
        class: 'pick', type: 'button',
        onclick: e => busy(e.currentTarget, status, async () => {
          await api('POST', `/api/forms/${enc(form.id)}/send`, { clientId: ctx.id });
          toast(`Sent ${form.name} to ${ctx.first()}.`);
          close(true);
        }),
      }, h('div', { class: 'grow' }, h('div', { class: 'strong' }, form.name), form.questions ? h('div', { class: 'small' }, `${form.questions.length} questions`) : null), icon('send', 20)))) : emptyCard('form', 'No forms yet.', 'Write one under Workouts, Forms.'));
    }, err => fill(list, failed(err, load)));
    load();
    return h('div', { class: 'row end' }, button('Close', () => close.leave()));
  });
}

// MARK: - Plan tab

function workoutDraft(w) {
  return {
    id: w.id, date: w.date, title: w.title, startsAt: w.startsAt || '', location: w.location || '', notes: w.notes || '',
    items: w.items.slice().sort((a, b) => a.order - b.order).map(i => ({
      id: i.id, exerciseId: i.exercise.id, exerciseName: i.exercise.name, sets: i.sets, reps: i.reps, load: i.load || '', rpe: i.rpe || '', note: i.note || '', tempo: i.tempo || '',
    })),
    published: w.published, editedBy: w.editedBy, editedAt: w.editedAt, completedAt: w.completedAt,
    loggedSets: w.items.reduce((n, i) => n + i.logged.length, 0),
  };
}
const newDraft = date => ({ id: null, date, title: '', startsAt: '', location: '', notes: '', items: [], published: false, editedBy: null, editedAt: null, completedAt: null, loggedSets: 0 });
/** The fields that are saved, to tell a changed draft from the saved one. */
const draftShape = d => JSON.stringify([d.date, d.title, d.startsAt, d.location, d.notes, d.items.map(i => [i.id, i.exerciseId, Number(i.sets), i.reps, i.load, i.rpe, i.note, i.tempo])]);
function workoutInput(d, clientId) {
  return {
    date: d.date, title: d.title.trim(), startsAt: d.startsAt.trim() || null, location: d.location.trim() || null, notes: d.notes,
    items: d.items.map(i => ({
      ...(i.id ? { id: i.id } : {}), exerciseId: i.exerciseId, sets: Number(i.sets), reps: String(i.reps).trim(), load: String(i.load).trim(),
      rpe: String(i.rpe).trim() || null, note: String(i.note).trim() || null, tempo: String(i.tempo ?? '').trim() || null,
    })),
    clientId: d.id ? undefined : clientId,
  };
}

/**
 * Workouts changed but not saved, kept while the desk is open: looking at another day, another tab or another client
 * and coming back finds them as they were left. client|workout (or client|day, for a new one) → {clientId, draft, saved}.
 */
const unsaved = new Map();
const draftKey = (clientId, d) => `${clientId}|${d.id ?? d.date}`;
addEventListener('beforeunload', e => { if (unsaved.size) e.preventDefault(); });

async function planTab(box, ctx) {
  const { id: clientId, view } = ctx;
  let day = todayLondon();
  let week = null; // workouts of the shown week
  let draft = null, saved = null; // the open workout, and its last saved shape
  let notice = null, error = null, working = false;

  const nav = h('div', { class: 'cl-planner' });
  const content = h('div');
  fill(box, nav, content);
  const give = async () => {
    await giveProgramSheet({ id: clientId, name: ctx.name });
    if (view.fresh()) await loadWeek(); // closed with × after giving still shows the new workouts
  };

  const dayWorkouts = () => (week || []).filter(w => w.date === day);
  const kept = d => unsaved.get(draftKey(clientId, d));
  const differs = () => !!draft && draftShape(draft) !== (saved ?? draftShape(newDraft(draft.date)));
  /** Remember the open workout while it differs from what is saved, and forget it once it does not. */
  function keep() {
    if (!draft) return;
    if (differs()) unsaved.set(draftKey(clientId, draft), { clientId, draft, saved }); else unsaved.delete(draftKey(clientId, draft));
  }

  /** The week's drafts, to publish at once; and work left unsaved on another day, one press away. */
  function drawAlso() {
    const drafts = (week || []).filter(w => !w.published);
    const left = [...unsaved.values()].filter(u => u.clientId === clientId && u.draft !== draft);
    return [
      drafts.length ? h('div', { class: 'cl-also' }, h('span', null, `${drafts.length === 1 ? 'One workout' : `${drafts.length} workouts`} this week ${ctx.first()} can’t see yet`),
        button('Publish this week', e => publishWeek(e.currentTarget, drafts), { small: true })) : null,
      left.length ? h('div', { class: 'cl-also' }, h('span', null, 'Not saved yet'), left.map(u => button(`${u.draft.title.trim() || 'New workout'}, ${fmtWeekday(u.draft.date)} ${fmtShort(u.draft.date)}`, () => {
        const other = mondayOf(u.draft.date) !== mondayOf(day);
        day = u.draft.date; draft = u.draft; saved = u.saved; notice = null; error = null;
        if (other) { week = null; loadWeek(); }
        drawNav(); draw();
      }, { small: true }))) : null];
  }

  const drawNav = () => fill(nav,
    weekNav(mondayOf(day), n => { day = addDays(day, n); afterDayChange(true); },
      day === todayLondon() ? null : button('Today', () => { const other = mondayOf(day) !== mondayOf(todayLondon()); day = todayLondon(); afterDayChange(other); }, { small: true }),
      button('Give a programme', give, { small: true })),
    dayStrip(mondayOf(day), day, new Map((week || []).map(w => [w.date, 1])), d => { day = d; afterDayChange(false); }),
    drawAlso());

  async function publishWeek(btn, drafts) {
    if (!await confirmBox(drafts.length === 1 ? 'Publish this week’s workout?' : `Publish ${drafts.length} workouts?`, { ok: 'Publish',
      detail: `${ctx.first()} sees ${drafts.length === 1 ? 'it' : 'them'} straight away.${differs() && drafts.some(w => w.id === draft.id) ? ' What you have changed since the last save stays with you.' : ''}` })) return;
    const done = await busy(btn, null, async () => { for (const w of drafts) await api('POST', `/api/workouts/${enc(w.id)}/publish`); return true; });
    if (done) toast(`Published. ${ctx.first()} can see the week.`);
    if (!view.fresh()) return;
    await refreshWeekQuietly();
    if (draft?.id) { const w = week?.find(x => x.id === draft.id); if (w) draft.published = w.published; }
    drawNav(); draw();
  }

  /** The day's workout: one left unsaved first, then the first on the calendar. */
  async function openDay() {
    const mine = [...unsaved.values()].find(u => u.clientId === clientId && u.draft.date === day);
    if (mine) { draft = mine.draft; saved = mine.saved; notice = null; error = null; drawNav(); draw(); return; }
    const first = dayWorkouts()[0];
    if (first) await open(first.id); else { draft = null; saved = null; notice = null; draw(); }
  }

  async function afterDayChange(weekMayChange) {
    draft = null; saved = null; // kept in `unsaved` if it had changes
    if (weekMayChange) { week = null; drawNav(); draw(); await loadWeek(); return; }
    drawNav();
    await openDay();
  }

  async function loadWeek() {
    const from = mondayOf(day);
    try {
      week = (await api('GET', `/api/workouts?${q({ clientId, from, to: addDays(from, 6) })}`)).workouts;
      error = null;
    } catch (err) {
      error = err;
    }
    if (!view.fresh() || mondayOf(day) !== from) return;
    drawNav();
    if (week && (!draft || draft.date !== day)) await openDay(); else draw();
  }

  async function refreshWeekQuietly() {
    const from = mondayOf(day);
    try { week = (await api('GET', `/api/workouts?${q({ clientId, from, to: addDays(from, 6) })}`)).workouts; } catch { /* keep the old list */ }
  }

  async function open(id) {
    const wanted = day;
    const mine = kept({ id });
    if (mine) { draft = mine.draft; saved = mine.saved; notice = null; error = null; drawNav(); draw(); return; }
    try {
      const w = await api('GET', `/api/workouts/${enc(id)}`);
      if (day !== wanted) return; // moved on while it was coming
      draft = workoutDraft(w);
      saved = draftShape(draft);
      notice = null; error = null;
    } catch (err) {
      if (day !== wanted) return;
      error = err;
    }
    if (view.fresh()) { drawNav(); draw(); }
  }

  /** What still has to be there before a workout can be saved. */
  const missing = d => [d.title.trim() ? null : 'a title', d.items.length ? null : 'an exercise'].filter(Boolean);

  async function save(publish) {
    if (!draft) return;
    if (missing(draft).length) {
      // Say what is missing and go there, rather than a button that does nothing.
      const title = draft.title.trim() ? null : content.querySelector('.cl-f-title input');
      fault(lineEl, title ? 'Add a title first.' : 'Add an exercise first.', title);
      if (!title) content.querySelector('.add-row')?.focus();
      return;
    }
    const at = publish ? publishBtn : saveBtn;
    working = true; syncButtons();
    at.disabled = false; at.setAttribute('aria-busy', 'true');
    const from = draft, key = draftKey(clientId, from);
    try {
      let w;
      if (differs() || !from.id) {
        const body = workoutInput(from, clientId);
        w = from.id ? await api('PUT', `/api/workouts/${enc(from.id)}`, body) : await api('POST', '/api/workouts', body);
      } else {
        w = await api('GET', `/api/workouts/${enc(from.id)}`);
      }
      unsaved.delete(key);
      if (publish && !w.published) w = await api('POST', `/api/workouts/${enc(w.id)}/publish`);
      if (draft === from) {
        draft = workoutDraft(w);
        saved = draftShape(draft);
        notice = publish ? `Published. ${ctx.name} can see it now.` : w.published ? 'Saved. The client sees the change.' : 'Saved as a draft.';
        error = null;
      }
      await refreshWeekQuietly();
    } catch (err) {
      if (draft === from) error = err; else toast(err.message, { error: true });
    }
    working = false;
    if (view.fresh()) { drawNav(); draw(); }
  }

  async function remove() {
    if (!draft?.id) return;
    const ok = await confirmBox('Delete this workout?', { ok: 'Delete workout', danger: true, detail: draft.loggedSets ? `${draft.loggedSets} logged sets go with it.` : null });
    if (!ok) return;
    try {
      await api('DELETE', `/api/workouts/${enc(draft.id)}`);
      unsaved.delete(draftKey(clientId, draft));
      draft = null; saved = null; notice = null;
      await refreshWeekQuietly();
    } catch (err) {
      error = err;
    }
    if (view.fresh()) { drawNav(); draw(); }
  }

  /** Throw away what was not saved: back to the saved workout, or to an empty day. */
  async function dropChanges() {
    if (!await confirmBox(draft.id ? 'Go back to the saved one?' : 'Discard this workout?', { ok: 'Discard', cancel: 'Keep editing', danger: true, detail: draft.id ? 'What you have changed since the last save goes.' : null })) return;
    unsaved.delete(draftKey(clientId, draft));
    draft = null; saved = null;
    await openDay();
    drawNav();
  }

  // Save / Publish follow the draft as it's typed, without redrawing the form.
  let saveBtn = null, publishBtn = null, headTitle = null, lineEl = null;
  function syncButtons() {
    if (!draft || !saveBtn) return;
    keep();
    const same = !differs();
    saveBtn.disabled = working || (!!draft.id && same);
    publishBtn.disabled = working || (draft.published && same);
    publishBtn.textContent = draft.published && same ? 'Published' : `Publish to ${ctx.first()}`;
    // Nothing to save: the bar goes back to the foot of the page.
    saveBtn.parentElement?.classList.toggle('clean', !!draft.id && draft.published && same && !error);
    if (headTitle) headTitle.textContent = draft.title.trim() || 'New workout';
    // After the field has cleared its own complaint, if it had one.
    setTimeout(() => { if (lineEl && !lineEl.querySelector('.error')) fill(lineEl, notice && !differs() ? h('span', { class: 'tone-ok' }, notice) : draft ? statusLine(draft) : null); }, 0);
  }

  /** What the client can see, and who touched it last. */
  function statusLine(d) {
    const needs = missing(d);
    if (needs.length) return `It needs ${needs.join(' and ')} before ${ctx.first()} can see it.`;
    if (!d.id) return `Not saved yet. ${ctx.first()} can’t see it until you publish.`;
    if (differs()) return d.published ? `Changes not saved yet. ${ctx.first()} sees the last saved one.` : `Changes not saved yet. ${ctx.first()} can’t see it until you publish.`;
    return [d.published ? null : `${ctx.first()} can’t see it yet`, d.editedAt ? `Last changed by ${d.editedBy === 'coach' ? 'you' : ctx.first()} ${fmtRelative(d.editedAt)}` : null,
      d.loggedSets > 0 ? `${d.loggedSets} sets logged` : null, d.completedAt ? 'Finished' : null].filter(Boolean).join('. ');
  }

  function textField(label, key, placeholder, attrs = {}, tag = 'input') {
    const el = field(label, h(tag, { ...attrs, value: draft[key], placeholder, rows: tag === 'textarea' ? '2' : null, oninput: e => { draft[key] = e.target.value; syncButtons(); } }));
    el.classList.add(`cl-f-${key}`);
    return el;
  }

  function draw() {
    saveBtn = publishBtn = headTitle = lineEl = null;
    if (error && week === null) {
      fill(content, failed(error, () => { error = null; draw(); loadWeek(); }));
      return;
    }
    if (week === null) { fill(content, skeleton('card', { rows: 5 })); return; }
    const list = dayWorkouts();
    const blank = kept({ id: null, date: day });
    const write = () => {
      if (blank) { draft = blank.draft; saved = null; } else { draft = newDraft(day); saved = null; }
      notice = null; error = null; draw(); drawNav();
    };
    if (!draft && error) { fill(content, failed(error, () => { error = null; openDay(); })); return; }
    if (!draft) {
      fill(content, h('div', { class: 'slab cl-plan-none' }, emptyHero({ title: `${fmtWeekday(day)} is clear`, line: `Nothing is planned for ${ctx.first()} on ${fmtShort(day)}.`, action: { label: 'Write a workout', onclick: write } })));
      return;
    }
    // Which of the day's workouts this is, only when there is more than one thing to choose.
    const fresh = !draft.id || !!blank;
    const which = list.length + (fresh ? 1 : 0) > 1 ? tabs([...list.map(w => ({ id: w.id, label: w.published ? w.title : `${w.title}, draft` })), ...(fresh ? [{ id: '', label: 'New workout' }] : [])],
      draft.id ?? '', id => { if (id) open(id); else write(); }, { label: 'Workouts this day' }) : null;
    const d = draft;
    headTitle = h('h2', { class: 'cl-plan-title' });
    const rows = liftList(d.items, { onChange: () => syncButtons(), markNew: true });
    saveBtn = button(d.published ? 'Save' : 'Save draft', () => save(false));
    publishBtn = button('Publish', () => save(true), { kind: 'primary' });
    lineEl = h('div', { class: 'cl-save-line', role: 'status' }, error ? errorLine(error) : notice ? h('span', { class: 'tone-ok' }, notice) : statusLine(d));
    const moreItems = () => [
      ...(d.id ? [{ label: 'Write another for this day', icon: 'add', onclick: write }] : []),
      ...(differs() || !d.id ? [{ label: d.id ? 'Go back to the saved one' : 'Discard this workout', icon: 'undo', onclick: dropChanges }] : []),
      ...(d.id ? ['sep', { label: 'Delete this workout', icon: 'delete', danger: true, onclick: remove }] : [])];
    fill(content,
      which ? h('div', { class: 'cl-which' }, which) : null,
      h('div', { class: 'slab cl-editor' },
        h('div', { class: 'cl-editor-head' }, h('div', { class: 'grow' }, headTitle, h('p', { class: 'cl-plan-when' }, `${fmtWeekday(d.date)} ${fmtShort(d.date)}`)),
          d.published ? pill('Published', 'ok') : pill(d.id ? 'Draft' : 'Not saved yet', 'attention'),
          h('button', { type: 'button', class: 'ui-icon-btn', 'aria-haspopup': 'menu', 'aria-label': 'More for this workout', onclick: e => menu(e.currentTarget, moreItems()) }, icon('more_horiz', 22))),
        h('div', { class: 'cl-fields' },
          textField('Title', 'title', 'e.g. Lower Body Strength', { maxlength: '80' }),
          textField('Starts', 'startsAt', 'e.g. 11:00', { maxlength: '5', inputmode: 'numeric' }),
          textField('Where', 'location', 'The gym, or at home', { maxlength: '80' }),
          textField('Notes for the client', 'notes', 'Optional', { maxlength: '1000' }, 'textarea'))),
      h('div', { class: 'slab cl-lifts' },
        h('div', { class: 'slab-head' }, h('h2', null, 'Exercises'), h('span', { class: 'cl-lift-count' }, d.items.length ? String(d.items.length) : '')),
        rows,
        addRow('Add an exercise', async () => {
          const ex = await exercisePicker();
          if (!ex || draft !== d) return;
          d.items.push({ id: null, exerciseId: ex.id, exerciseName: ex.name, sets: 3, reps: '10', load: '', rpe: '', note: '', tempo: '' });
          if (lineEl?.querySelector('.error')) fill(lineEl);
          rows.redraw();
          syncButtons();
          rows.lastElementChild?.querySelector('.lf-sets input')?.select();
        })),
      h('div', { class: 'cl-save' }, lineEl, saveBtn, publishBtn));
    syncButtons();
  }

  drawNav();
  draw();
  await loadWeek();
}

/** Pick an exercise from the library. Resolves with it, or undefined. */
const exercisePicker = () => sheet('Add an exercise', exerciseLibrary);

// MARK: - Give a programme

/** Lay a programme onto a client's calendar, as drafts or published (the iPhone's AssignProgramSheet). */
function giveProgramSheet(client) {
  const first = firstName(client.name);
  return sheet(`Give ${first} a programme`, (body, close) => {
    let chosen = null, given = false, rows = null;
    close.changed = () => false; // two taps to do again
    const start = h('input', { type: 'date', value: addDays(todayLondon(), 1) });
    const listBox = h('div'), status = h('div'), seen = whenSeen();
    const go = button('Give the programme', async () => {
      if (given) { close(true); return; }
      if (!start.value) { fault(status, 'Pick the day it starts.', start); return; }
      await busy(go, status, async () => {
        const out = await api('POST', `/api/programs/${enc(chosen)}/assign`, { clientId: client.id, startDate: start.value, publish: seen.publish() });
        given = true;
        fill(body, h('p', { class: 'strong m0' }, seen.said(out.created, first)));
        go.textContent = 'Done';
        cancel.hidden = true;
      });
    }, { kind: 'primary', disabled: true });
    const cancel = button('Cancel', () => close.leave());
    const draw = () => fill(listBox, rows.length ? card({ class: 'flush' }, rows.map(p => h('button', { class: 'pick', type: 'button', 'aria-pressed': String(chosen === p.id), onclick: () => { chosen = p.id; go.disabled = false; draw(); } },
      h('div', { class: 'grow' }, h('div', { class: 'strong' }, p.name), h('div', { class: 'small' }, `${p.weeks} ${p.weeks === 1 ? 'week' : 'weeks'}, ${p.daysPerWeek} ${p.daysPerWeek === 1 ? 'day' : 'days'} a week, ${p.workouts.length} ${p.workouts.length === 1 ? 'workout' : 'workouts'}`)), checkCircle(chosen === p.id))))
      : emptyCard('programs', 'No programmes yet', 'Write one under Workouts.'));
    body.append(field('Starts on', start), seen, eyebrow('Programme'), listBox, status);
    const load = () => {
      fill(listBox, skeleton('people', { rows: 4 }));
      return api('GET', '/api/programs').then(r => { rows = r.programs; draw(); }, err => fill(listBox, failed(err, load)));
    };
    load();
    return h('div', { class: 'row end' }, cancel, go);
  });
}

// MARK: - Feedback tab

async function lettersTab(box, ctx, { anchor }) {
  const letters = h('section', { id: 'cl-letters' });
  const checkins = h('section', { id: 'cl-checkins' });
  const automation = h('section', { id: 'cl-automation' });
  // Letters and forms on the left; check-ins (read only: the letter is the reply) beside them.
  fill(box, h('div', { class: 'stacks even cl-fb' },
    h('div', null, h('section', { class: 'slab cl-fb-reports' }, h('div', { class: 'slab-head' }, h('h2', null, 'Letters')), letters), automation),
    h('div', null, h('section', { class: 'slab cl-fb-checkins' }, h('div', { class: 'slab-head' }, h('h2', null, 'Check-ins')), checkins))));
  await Promise.allSettled([lettersSection(letters, ctx), checkinsSection(checkins, ctx), automationSection(automation, ctx)]);
  if (anchor && ctx.view.fresh()) {
    box.querySelector(anchor === 'checkins' ? '.cl-fb-checkins' : anchor === 'forms' ? '#cl-forms' : '#cl-autoflows')?.scrollIntoView({ block: 'start' });
  }
}

/** Weekly check-ins, read only. The reply is the week's letter (the per-check-in reply box is gone). */
async function checkinsSection(box, ctx) {
  await loadInto(box, ctx.view, () => api('GET', `/api/checkins?${q({ clientId: ctx.id })}`), d => {
    const list = d.checkins.slice().sort((a, b) => b.week.localeCompare(a.week));
    if (!list.length) { fill(box, h('p', { class: 'muted' }, 'No check-ins yet.')); return; }
    fill(box, h('div', { class: 'cl-rowlist' }, list.map(c => h('div', { class: 'cl-checkin' },
      h('div', { class: 'spread' }, h('h3', null, `Week of ${fmtShort(c.week)}`),
        pill(c.reviewedAt ? 'Letter written' : 'Waiting for the letter', c.reviewedAt ? 'ok' : 'attention')),
      h('div', { class: 'cl-scores' }, [['Energy', c.energy], ['Sleep', c.sleep], ['Stress', c.stress]].map(([k, v]) => (v ? h('span', null, `${k} `, h('b', null, String(v)), ' of 5') : null))),
      c.pain.length ? h('div', { class: 'strong tone-urgent' }, `Sore: ${c.pain.join(', ')}`) : null,
      c.win ? h('div', null, h('span', { class: 'muted' }, 'Win: '), c.win) : null,
      c.struggle ? h('div', null, h('span', { class: 'muted' }, 'Struggle: '), c.struggle) : null,
      c.note ? h('div', null, h('span', { class: 'muted' }, 'Note: '), c.note) : null,
      c.reply ? h('div', { class: 'muted' }, `You replied: ${c.reply}`) : null))));
  });
}

/** Forms sent to this client and the autoflows they're in (the iPhone's ClientAutomationSection). */
async function automationSection(box, ctx) {
  const load = () => Promise.all([
    api('GET', `/api/form-requests?${q({ clientId: ctx.id })}`),
    api('GET', `/api/coach/clients/${enc(ctx.id)}/autoflows`),
    api('GET', '/api/forms'),
    api('GET', '/api/autoflows'),
  ]);
  const again = () => automationSection(box, ctx);
  await loadInto(box, ctx.view, load, ([r, a, f, flows]) => {
    const status = h('div');
    const sendForm = form => busy(null, status, async () => {
      await api('POST', `/api/forms/${enc(form.id)}/send`, { clientId: ctx.id });
      toast(`Sent ${form.name} to ${ctx.first()}.`);
      again();
    });
    const enrol = flow => busy(null, status, async () => {
      await api('POST', `/api/autoflows/${enc(flow.id)}/enrol`, { clientId: ctx.id });
      toast(`${ctx.first()} started ${flow.name}.`);
      again();
    });
    const running = new Set(a.runs.filter(x => !x.stoppedAt).map(x => x.autoflowId));
    fill(box,
      h('section', { class: 'slab', id: 'cl-forms' }, h('div', { class: 'slab-head' }, h('h2', null, 'Forms'),
        menuButton('Send a form', f.forms.map(form => [form.name, () => sendForm(form)]))),
      status,
      r.requests.length
        ? h('div', { class: 'cl-rowlist' }, r.requests.map(req => formRequestRow(req, () => formResponse(req, ctx).then(changed => { if (changed && ctx.view.fresh()) again(); }))))
        : h('p', { class: 'muted' }, 'No forms sent yet.')),
      h('section', { class: 'slab', id: 'cl-autoflows' }, h('div', { class: 'slab-head' }, h('h2', null, 'Automatic steps'),
        menuButton('Start one', flows.autoflows.filter(fl => !running.has(fl.id)).map(fl => [fl.name, () => enrol(fl)]))),
      a.runs.length ? h('div', { class: 'cl-rowlist' }, a.runs.map(run => autoflowRunRow(run, ctx, again))) : h('p', { class: 'muted' }, 'Nothing running for them.')));
  });
}

function formRequestRow(r, onclick) {
  const flagged = (r.flagged ?? []).length > 0;
  let line;
  if (r.submittedAt) {
    const yes = flagged ? `Said yes to ${r.flagged.length === 1 ? 'a health question' : 'health questions'} · ` : '';
    line = `${yes}Answered ${fmtRelative(r.submittedAt)}${r.reviewedAt ? ' · read' : ''}`;
  } else {
    line = `Sent ${fmtRelative(r.sentAt)} · not answered yet`;
  }
  return h('button', { class: 'pick', type: 'button', onclick },
    h('div', { class: 'grow' }, h('div', { class: 'strong clamp1' }, r.name),
      h('div', { class: `small${flagged && !r.reviewedAt ? ' tone-urgent' : ''}` }, line)),
    r.submittedAt && !r.reviewedAt ? pill(flagged ? 'Read this' : 'To read', flagged ? 'urgent' : 'attention') : null,
    icon('chevron', 20));
}

const answerText = v => (v === undefined || v === null ? '–' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'number' ? `${v} / 5` : String(v));

/** A client's answers, for the coach; opening marks them read (the iPhone's FormResponseView). Resolves true if anything changed. */
function formResponse(start, ctx) {
  return sheet(start.name, (body, close) => {
    let changed = false;
    const draw = r => {
      const flagged = (r.flagged ?? []).length > 0;
      const status = h('div');
      fill(body,
        h('p', { class: 'muted m0' }, `${r.client?.name ?? 'Client'}, sent ${fmtShort(londonParts(r.sentAt).day)}${r.fromAutoflow ? ' automatically' : ''}`),
        flagged ? card({ class: 'cl-flagged' },
          h('h3', { class: 'tone-urgent' }, 'Answered yes to'),
          h('ul', null, r.flagged.map(f => h('li', null, f))),
          h('div', { class: 'muted' }, 'Talk to them before the next hard session.')) : null,
        status,
        !r.submittedAt ? [
          emptyCard('clock', 'Not answered yet', `Sent ${fmtRelative(r.sentAt)}.`),
          h('button', {
            class: 'btn danger', type: 'button', onclick: async () => {
              if (!await confirmBox('Withdraw this form?', { ok: 'Withdraw', danger: true })) return;
              await busy(null, status, async () => { await api('DELETE', `/api/form-requests/${enc(r.id)}`); close(true); });
            },
          }, 'Withdraw form'),
        ] : [
          r.questions.map(qn => {
            const v = r.answers?.[qn.id];
            return card({ class: 'cl-answer' }, h('div', { class: 'muted' }, qn.label),
              h('div', { class: `cl-answer-v${qn.flag && v === true ? ' tone-urgent' : ''}` }, answerText(v)));
          }),
          r.client ? link(`/messages/${enc(r.client.id)}`, { class: 'btn', onclick: () => close(changed) }, icon('bubble', 18), `Message ${firstName(r.client.name)}`) : null,
        ]);
    };
    draw(start);
    if (start.submittedAt && !start.reviewedAt) {
      api('POST', `/api/form-requests/${enc(start.id)}/review`).then(r => { changed = true; draw(r); }, () => { /* stays unread */ });
    }
    return h('div', { class: 'row end' }, button('Done', () => close(changed)));
  }).then(v => !!v);
}

function autoflowRunRow(run, ctx, onChanged) {
  const status = h('div');
  let detail;
  if (run.stoppedAt) detail = 'Stopped';
  else if (!run.next) detail = 'Finished';
  else detail = `Next ${run.next.date === todayLondon() ? 'today' : fmtShort(run.next.date)}: ${run.next.label}`;
  const fraction = run.steps ? run.stepsDone / run.steps : 0;
  return h('div', { class: 'cl-run' },
    h('div', { class: 'cl-run-top' },
      h('div', { class: 'grow' }, h('div', { class: 'strong' }, run.autoflowName ?? 'Automatic steps'), h('div', { class: 'small muted clamp2' }, detail)),
      h('span', { class: 'cl-run-n' }, `${run.stepsDone} of ${run.steps}`),
      !run.stoppedAt && run.next ? h('button', {
        class: 'ui-icon-btn', type: 'button', 'aria-label': 'Stop', title: 'Stop',
        onclick: async () => {
          const ok = await confirmBox(`Stop these steps for ${ctx.name}?`, { ok: 'Stop', danger: true, detail: 'What already happened stays; nothing more is sent.' });
          if (!ok) return;
          await busy(null, status, async () => { await api('DELETE', `/api/autoflows/${enc(run.autoflowId)}/runs/${enc(run.id)}`); onChanged(); });
        },
      }, icon('stop', 18)) : null),
    progressBar(fraction * 100),
    status);
}

// MARK: - Health tab

function activityDetail(a) {
  const parts = [fmtDuration(a.minutes)];
  if (a.distanceKm > 0) parts.push(`${fmtN(a.distanceKm)} km`);
  if (a.kcal > 0) parts.push(`${fmtN(a.kcal, 0)} kcal`);
  if (a.avgHr > 0) parts.push(`${fmtN(a.avgHr, 0)} bpm`);
  return parts.join(', ');
}

async function healthTab(box, ctx) {
  await loadInto(box, ctx.view, () => api('GET', `/api/health/week?${q({ clientId: ctx.id })}`), w => {
    if (!w.shared) {
      fill(box, h('div', { class: 'slab cl-plan-none' }, emptyHero({ title: 'Not shared with you', line: `${ctx.first()} hasn’t shared their health data. They can turn it on in the app, under Account, Apple Health.` })));
      return;
    }
    const cell = (v, show) => h('td', null, v === null ? h('span', { class: 'faint' }, '–') : show(v));
    fill(box, h('div', { class: 'stacks even' },
      h('div', null, slab('Last 7 days', w.sharedSince ? h('span', { class: 'muted' }, `Shared since ${fmtShort(londonParts(w.sharedSince).day)}`) : null,
        h('div', { class: 'scroll' }, h('table', { class: 'cl-table' },
          h('thead', null, h('tr', null, ['Day', 'Steps', 'Sleep', 'Resting', 'Active kcal'].map(t => h('th', { scope: 'col' }, t)))),
          h('tbody', null, w.days.slice().reverse().map(d => h('tr', null, h('th', { scope: 'row' }, weekdayOf(d.date)),
            cell(d.steps, v => fmtN(v, 0)), cell(d.sleepMinutes, fmtHM), cell(d.restingHr, v => `${fmtN(v, 0)} bpm`), cell(d.activeKcal, v => fmtN(v, 0))))))))),
      h('div', null, slab('Workouts', w.activities.length ? h('span', { class: 'muted' }, `${w.activities.length} this week`) : null,
        w.activities.length ? h('div', { class: 'cl-rowlist' }, w.activities.map(a => h('div', { class: 'pick' },
          h('div', { class: 'grow' }, h('div', { class: 'strong' }, a.type), h('div', { class: 'small' }, `${weekdayOf(londonParts(a.start).day)} ${fmtShort(londonParts(a.start).day)}, ${fmtTime(a.start)}`)),
          h('span', { class: 'cl-right muted' }, activityDetail(a)))))
          : h('p', { class: 'muted' }, 'No workouts recorded this week.')))));
  });
}

// MARK: - Progress tab (the client's own Progress screen, read-only for the coach)

const STAT_LABEL = { bodyFat: 'Body fat', waist: 'Waist', restingHr: 'Resting HR', weight: 'Weight' };
const STAT_UNIT = { bodyFat: '%', waist: ' cm', weight: ' kg', restingHr: '' };
let progressRange = '3m';

function weightChart(series) {
  const W = 600, H = 110;
  const values = series.map(p => p.value);
  const low = Math.min(...values) - 1, high = Math.max(...values) + 1;
  const t0 = parseDay(series[0].date).getTime(), t1 = parseDay(series.at(-1).date).getTime();
  const x = d => (t1 === t0 ? 0 : ((parseDay(d).getTime() - t0) / (t1 - t0)) * W);
  const y = v => H - ((v - low) / (high - low)) * H;
  const pts = series.map(p => `${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`);
  return svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'cl-chart', role: 'img', 'aria-label': `Body weight from ${fmtN(values[0])} to ${fmtN(values.at(-1))} kg` },
    svgEl('polyline', { points: pts.join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }));
}

async function progressTab(box, ctx) {
  const urls = [];
  ctx.view.onLeave(() => urls.forEach(u => URL.revokeObjectURL(u)));
  const since = h('span', { class: 'muted' });
  const content = h('div');
  fill(box, h('div', { class: 'cl-range' }, segmentedNav([['3m', '3 months'], ['6m', '6 months'], ['all', 'Everything']], progressRange, v => { progressRange = v; progressTab(box, ctx); }, { label: 'How far back' }), since), content);
  await loadInto(content, ctx.view, () => Promise.all([
    api('GET', `/api/progress?${q({ clientId: ctx.id, range: progressRange })}`),
    api('GET', `/api/photos?${q({ clientId: ctx.id })}`),
  ]), ([p, ph]) => {
    since.textContent = p.since ? `Since ${fmtShort(p.since)}` : '';
    const series = p.weight?.series ?? [], w = p.weight?.latest, delta = p.weight?.delta;
    const photos = h('div', { class: 'cl-photos' });
    fill(content, h('div', { class: 'stacks' },
      h('div', null,
        slab('Body weight', delta === null || delta === undefined ? null : h('span', { class: 'muted' }, `${fmtDelta(delta)} kg in this time`),
          h('div', { class: 'cl-weight' }, h('span', { class: 'num' }, w === null || w === undefined ? '–' : fmtN(w)), h('span', { class: 'muted' }, 'kg')),
          series.length >= 2 ? weightChart(series) : h('p', { class: 'muted m0' }, 'Two weigh-ins, or Apple Health, show the line.')),
        p.stats.length ? factRow(p.stats.map(s => ({ label: STAT_LABEL[s.kind] ?? s.kind, value: s.latest === null ? '–' : fmtN(s.latest) + (STAT_UNIT[s.kind] ?? ''),
          detail: s.delta === null || s.delta === undefined ? null : `${fmtDelta(s.delta)} in this time` }))) : null,
        slab('Photos', h('span', { class: 'muted' }, 'Private to the client and you'), photos)),
      h('div', null, slab('Best lifts', null,
        p.records.length
          ? h('div', { class: 'cl-rowlist' }, p.records.map(r => h('div', { class: 'pick cl-record' }, loadedBar(`${r.kg} kg`),
            h('div', { class: 'grow' }, h('div', { class: 'strong' }, r.exercise), h('div', { class: 'small' }, [fmtShort(r.date), r.gain ? `${fmtDelta(r.gain)} kg` : null].filter(Boolean).join(', '))),
            h('span', { class: 'cl-kg' }, `${fmtN(r.kg)} kg`))))
          : h('p', { class: 'muted' }, 'They appear once sets are logged.')))));
    if (!ph.photos.length) { fill(photos, h('p', { class: 'muted m0' }, 'No photos yet.')); return; }
    // Photos need the session header, so they load as blobs.
    fill(photos, ph.photos.slice().reverse().map(photo => {
      const img = h('img', { alt: `Progress photo, ${fmtShort(photo.date)}`, loading: 'lazy' });
      const btn = h('button', { class: 'cl-photo', type: 'button', onclick: () => { if (img.src) sheet(`Photo · ${fmtShort(photo.date)}`, b => { b.append(h('img', { src: img.src, alt: img.alt, class: 'cl-photo-big' })); }, { wide: true }); } },
        img, h('span', null, fmtShort(photo.date)));
      apiBlob(photo.url).then(blob => {
        const u = URL.createObjectURL(blob);
        urls.push(u);
        if (ctx.view.fresh()) img.src = u; else URL.revokeObjectURL(u);
      }, () => fill(btn, h('span', null, 'Could not load')));
      return btn;
    }));
  });
}
