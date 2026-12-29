/*
 * Today: the Command Centre (desk v2, F1). /business redirects to /revenue.
 *
 * Today is made of slabs, every one from registerWidget: WP1's five
 * (needs, today-sessions, inbox, letters, activity, in f-command-widgets.js)
 * and whatever other packages register. The simple desk lays its three out in
 * two stacks; the advanced one is a grid. The header says the date and who
 * needs you, from GET /api/command/summary; Brief me opens the
 * AI morning brief, Customise lets the coach drag, resize and hide tiles
 * (saved in coach prefs desk.today.layout). Tiles refresh themselves on live
 * events, so the screen never redraws as a whole.
 */
import {
  failed, fill, fmtMoney, go, h, icon, isSimple, link, MONTHS_LONG, parseDay, prefs, registered, route, toast,
  todayLondon,
} from './core.js';
import { onRefresh, openBrief, summary } from './f-command-core.js';
import { bento, pageHead, tile } from './ui.js';

const LAYOUT_KEY = 'desk.today.layout';
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// MARK: - Today

/** "Tuesday 24 November". */
const longDate = day => { const d = parseDay(day); return `${DAYS_LONG[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]}`; };

/** The day in two lines beside the title: the date, then who needs you and what is waiting. */
function dayLine(s, day) {
  const n = x => h('b', null, String(x)), parts = [
    s.needs ? [n(s.needs), s.needs === 1 ? ' person needs you' : ' people need you'] : 'Nobody is waiting on you',
    s.urgent ? h('b', { class: 'tone-urgent' }, `${s.urgent} urgent`) : null,
    isSimple() ? null : link('/schedule', null, n(s.sessionsToday), s.sessionsToday === 1 ? ' session' : ' sessions'),
    isSimple() || !s.inbox ? null : link('/inbox', null, n(s.inbox), ' in your inbox'),
    isSimple() || !s.duePence ? null : [h('b', null, fmtMoney(s.duePence)), ' due'],
  ].filter(Boolean);
  return [longDate(day), h('br'), parts.flatMap((p, i) => (i ? [', ', p] : [p]))];
}

route('/today', async (el, _params, view) => {
  const day = todayLondon();
  const line = h('span', { class: 'cmd-day-line' }, longDate(day), h('br'), '\u00a0');
  const briefBtn = h('button', { type: 'button', class: 'btn cmd-brief-btn', onclick: openBrief }, icon('auto_awesome', 18), 'Brief me');
  const customBtn = h('button', { type: 'button', class: 'btn cmd-custom-btn', 'aria-pressed': 'false' }, icon('tune', 18), 'Customise');
  const head = pageHead({ title: 'Today', sub: line, actions: isSimple() ? [] : [briefBtn, customBtn] });
  const editBar = h('div', { class: 'cmd-editbar', hidden: true, role: 'region', 'aria-label': 'Customise Today' });
  const grid = await widgetGrid(view, { editable: !isSimple() });
  el.append(head, editBar, grid);

  const drawLine = async () => {
    try { const s = await summary(); if (view.fresh()) fill(line, dayLine(s, day)); } catch { /* the date is enough */ }
  };
  drawLine();
  onRefresh(view, drawLine);

  let editing = false;
  const setEditing = on => {
    editing = on;
    grid.bento?.setEditing(on);
    customBtn.setAttribute('aria-pressed', String(on));
    customBtn.classList.toggle('on', on);
    fill(customBtn, icon(on ? 'check' : 'tune', 18), on ? 'Done' : 'Customise');
    editBar.hidden = !on;
  };
  fill(editBar, icon('drag_indicator', 18),
    h('span', { class: 'grow' }, 'Drag a tile by its handle (or use the arrow keys on it), pick a size, or hide it. Changes save as you go.'),
    h('button', { type: 'button', class: 'btn small', onclick: async () => {
      await prefs.set(LAYOUT_KEY, null).catch(() => {});
      grid.reset?.();
      grid.bento?.setEditing(true);
      toast('Today is back to its default layout');
    } }, icon('undo', 16), 'Reset'));
  customBtn.addEventListener('click', () => setEditing(!editing));
  view.onLeave(() => { if (editing) setEditing(false); });
  await grid.ready; // so the opening screen lifts off a finished page
});

/**
 * Every registered widget as a tile, in the coach's saved order and sizes.
 * Widgets with defaultOn:false start hidden (Customise shows them). `all`
 * (the kit harness) shows every widget. With `editable`, the returned element
 * carries `.bento` ({setEditing}) and `.reset()`, and layout changes save to
 * prefs desk.today.layout.
 */
export async function widgetGrid(view, { all = false, editable = false } = {}) {
  const widgets = registered.widgets();
  const box = h('section', { class: 'reg-widgets cmd-grid', 'aria-label': 'Today' });
  if (!widgets.length) return box;
  const drawing = [];
  const make = w => {
    const t = tile({ id: w.id, title: w.title, eyebrow: w.eyebrow, icon: w.icon, size: w.size, tall: w.tall, hero: w.hero, action: w.action, loading: true });
    t.classList.add(`cmd-tile-${w.id}`);
    // A widget with its own `skeleton` keeps it up until its data lands; the others start from an empty tile.
    if (w.skeleton) fill(t.body, w.skeleton());
    const draw = () => Promise.resolve().then(() => { if (!w.skeleton) t.body.replaceChildren(); return w.render(t.body, view); })
      .catch(err => { if (view.fresh()) fill(t.body, failed(err, draw)); });
    drawing.push(draw());
    return t;
  };
  if (isSimple() && !all) {
    // The simple desk is two stacks: who needs you, and beside it the day and the money.
    const [first, ...rest] = widgets;
    fill(box, h('div', { class: 'cmd-cols' }, h('div', { class: 'stack' }, make(first)), h('div', { class: 'stack' }, rest.map(make))));
    box.ready = Promise.all(drawing);
    return box;
  }
  const defaults = () => widgets.map(w => ({ id: w.id, size: w.size, hidden: !all && w.defaultOn === false }));
  let b = null;
  const build = layout => {
    const grid = h('div');
    box.replaceChildren(grid);
    b = bento(grid, widgets.map(make), editable ? { editable: true, onLayout: next => prefs.set(LAYOUT_KEY, next).catch(err => toast(err.message, { error: true })) } : {});
    b.apply(layout);
    box.bento = b;
  };
  const saved = all || isSimple() ? null : await prefs.get(LAYOUT_KEY, null).catch(() => null);
  const layout = Array.isArray(saved)
    // Widgets the saved layout does not know yet keep their defaults (shown or hidden), after the saved ones.
    ? [...saved, ...defaults().filter(d => !saved.some(s => s.id === d.id))]
    : defaults();
  build(layout);
  box.ready = Promise.all(drawing);
  box.reset = () => b.apply(defaults());
  return box;
}

// MARK: - Business

/** The MRR line: slate, no fill, no axes. */
// Business moved to /revenue (WP3, F26); old links and bookmarks land there.
route('/business', () => go('/revenue', { replace: true }), { nav: 'today' });
