/*
 * Calendar (WP7, F20 and F21): the coach's week and day, with everything that
 * shapes them. Sessions in their lanes (buffers as faint tails), busy time
 * from connected calendars as hatched bands in the source's colour, holds as
 * muted bands, time off as a full-height band, and a warning badge on every
 * clash. Drag a session to move it (a live check runs while dragging; the
 * server re-checks on drop), click empty space to book or hold, and the
 * Waitlist tab lists who wants a slot.
 *
 *   #/schedule[?day=YYYY-MM-DD]
 *   #/schedule/waitlist
 *   #/schedule/types (f-types.js)
 *   #/schedule/class/<bookingId>[/<YYYY-MM-DD>]
 */
import {
  addDays, api, avatar, busy, button, clients, confirmBox, DAYS, failed, field, fill, firstName, fmtShort, go, h,
  hashQuery, icon, initials, link, live, londonParts, mondayOf, parseDay, pill, registerPanel, route, setCrumbs,
  sheet, toast, todayLondon, wrong,
} from './core.js';
import { dayStrip, emptyHero, menu, pageHead, segmentedNav, skeleton, slideOver, tabs } from './ui.js';
import {
  attendanceOf, clockOf, conflictsOf, HOLD_WORD, loadPicture, localClash, londonIso, longDay, minutesOf, shortDay, spanOf, typeWord, whenOf, whoOf,
} from './f-calendar-lib.js';
import { confirmMove, findBookingNear, moveSheet, openAvailability, openBook, openConflicts, openFinder, openHold, viewPref } from './f-calendar.js';
import { openNotes } from './f-diary.js';
import { bookable, sessionTypes, typePick, typeShort, typesPage, typeTone } from './f-types.js';

const ROW = 60; // px per hour
const SNAP = 15; // minutes
const ui = { monday: null, day: null, view: null, filter: 'all' };
const enc = encodeURIComponent;
const isGroup = b => b.kind === 'group';
/** What it is, under who it is: a group called by its type's name says how full it is instead of saying it twice. */
const what = b => (isGroup(b) && b.title === b.typeName ? `${b.attendeeCount ?? 0} of ${b.capacity ?? '–'} places taken` : typeWord(b));
const typeOf = b => b.typeId ?? b.kind;
const keeps = b => ui.filter === 'all' || typeOf(b) === ui.filter;
/** "28 Dec to 3 Jan", or one day in full. */
const span = days => (days.length === 1 ? longDay(days[0]) : `${fmtShort(days[0])} to ${fmtShort(days.at(-1))}`);
const isNow = (a, b) => Date.parse(a) <= Date.now() && Date.parse(b) > Date.now();

/** Where a session opens: its panel (notes, move, cancel). */
export function openSession(b, { onChange = null } = {}) {
  slideOver(whoOf(b), (body, close) => drawSession(body, close, b, onChange), { className: 'cal-panel', deepLink: `session:${b.id}` });
}
registerPanel('session', id => {
  queueMicrotask(async () => {
    const b = await findBookingNear(id, null).catch(() => null);
    if (b) openSession(b); else toast('That session has gone.', { error: true });
  });
  return null;
});

function drawSession(body, close, b, onChange) {
  const p = londonParts(b.start);
  const status = h('div');
  const future = Date.parse(b.start) > Date.now();
  const people = b.attendees?.length ? b.attendees : b.client ? [b.client] : [];
  const actions = [
    h('button', { type: 'button', class: 'btn primary', onclick: () => { close(); openNotes(b); } }, future ? 'Plan notes' : 'Notes and attendance'),
    future ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); moveSheet(b); } }, 'Move it') : null,
    future && b.client && !isGroup(b) ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); openFinder({ client: b.client, from: p.day }); } }, 'Find another time') : null,
    isGroup(b) ? link(`/schedule/class/${enc(b.id)}/${p.day}`, { class: 'btn', onclick: () => close() }, 'Open the class') : null,
  ];
  const cancel = async (series) => {
    const ok = await confirmBox(series ? 'Cancel this and every later session?' : 'Cancel this session?', { ok: 'Cancel', danger: true, detail: isGroup(b) ? 'Everyone booked on it loses their place.' : `${b.client?.name || 'The client'} is told, and the credit comes back.` });
    if (!ok) return;
    await busy(null, status, async () => {
      if (series) {
        const out = await api('POST', `/api/bookings/series/${enc(b.seriesId)}/cancel`, { from: b.start });
        toast(`Cancelled ${out.cancelled} sessions`);
      } else {
        await api('DELETE', `/api/bookings/${enc(b.id)}`);
        toast('Session cancelled');
      }
      window.dispatchEvent(new CustomEvent('jk:calendar-changed'));
      onChange?.(); close();
    });
  };
  fill(body,
    h('div', { class: `cal-sess-head ${typeTone(b)}` },
      h('div', { class: 'cal-sess-when' }, longDay(p.day)),
      h('div', { class: 'cal-sess-time' }, `${p.time} to ${londonParts(b.end).time}`),
      h('div', { class: 'muted' }, [what(b), b.location && b.location !== 'Video call' ? b.location : null, b.purpose === 'planning' ? 'Planning session' : b.purpose === 'review' ? 'Accountability session' : null, b.seriesId ? 'Every week' : null].filter(Boolean).join(', '))),
    people.length ? h('div', { class: 'cal-sess-people' }, people.map(x => link(`/clients/${enc(x.id)}`, { class: 'cal-person', onclick: () => close() }, avatar(initials(x.name), 44), h('span', { class: 'grow' }, x.name), icon('chevron_right', 20)))) : null,
    h('div', { class: 'cal-sess-actions' }, actions),
    future ? h('div', { class: 'cal-sess-cancel' },
      button('Cancel this session', () => cancel(false), { kind: 'danger' }),
      b.seriesId ? button('Cancel this and every later one', () => cancel(true), { kind: 'danger' }) : null) : null,
    status);
}

// MARK: - The calendar screen

route('/schedule/class/:id/:day?', classPage);

route('/schedule/:tab?', async (el, { tab }, view) => {
  const today = todayLondon();
  const wanted = hashQuery().get('day');
  if (wanted && /^\d{4}-\d\d-\d\d$/.test(wanted)) { ui.monday = mondayOf(wanted); ui.day = wanted; }
  if (!ui.monday) ui.monday = mondayOf(today);
  if (!ui.view) ui.view = viewPref.get() === 'day' ? 'day' : 'week';
  const onWaitlist = tab === 'waitlist', onTypes = tab === 'types', onGrid = !onWaitlist && !onTypes;
  setCrumbs([{ label: 'Calendar', path: '/schedule' }, ...(onWaitlist ? [{ label: 'Waitlist' }] : onTypes ? [{ label: 'Session types' }] : [])]);

  const head = h('div');
  const bar = h('div', { class: 'cal-tabs' });
  const tools = h('div', { class: 'cal-tools' });
  const body = h('div', { class: 'cal-stage' }, calSkeleton());
  el.append(head, bar, tools, body);
  let pic = null, types = [], waitCount = 0, error = null;

  let reloadTypes = null;

  const days = () => (ui.view === 'day' ? [ui.day] : Array.from({ length: 7 }, (_, i) => addDays(ui.monday, i)));
  const setWeek = monday => { ui.monday = monday; if (!days().includes(ui.day)) ui.day = monday; load(); };

  /** After booking: go to the day it is on, so the new session is there to see. */
  const showDay = day => { ui.day = day; ui.monday = mondayOf(day); load(); };

  /** What the week can be narrowed to: everything on offer, and anything else that is on this week. */
  const filters = () => {
    const seen = new Map(types.filter(t => t.active).map(t => [t.id, typeShort(t)]));
    for (const b of pic?.bookings ?? []) if (!seen.has(typeOf(b))) seen.set(typeOf(b), typeWord(b));
    return [['all', 'All'], ...seen];
  };

  function drawHead() {
    const shown = pic ? pic.bookings.filter(keeps) : [];
    const clashes = pic?.conflicts.length ?? 0;
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const sub = pic ? [count(shown.length, 'session'), pic.holds.length ? count(pic.holds.length, 'hold') : null,
      pic.blocks.length ? `${count(pic.blocks.length, 'busy time')} from your other calendars` : null].filter(Boolean).join(', ') : error ? null : 'Getting the week';
    fill(head, pageHead({
      title: onWaitlist ? 'Waitlist' : onTypes ? 'Session types' : 'Calendar',
      sub: onWaitlist ? 'People waiting for a time. When a session frees up, whoever it suits comes first here.' : onTypes ? 'What people can book with you. Name them, set how long they are, and put them in your order.' : sub,
      actions: onTypes ? [] : [
        onWaitlist || !pic ? null : h('button', { type: 'button', class: `btn cal-clashes${clashes ? ' on' : ''}`, onclick: () => openConflicts() }, clashes ? `${count(clashes, 'clash').replace('clashs', 'clashes')} to fix` : 'No clashes'),
        h('button', { type: 'button', class: 'btn hide-phone', onclick: () => openAvailability() }, 'Your hours'),
        h('button', { type: 'button', class: 'btn hide-phone', onclick: () => openHold({ onDone: load }) }, 'Hold time'),
        h('button', { type: 'button', class: 'btn only-phone', 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, [
          { label: 'Hold time', onclick: () => openHold({ onDone: load }) }, { label: 'Your hours', onclick: () => openAvailability() }], { label: 'More' }) }, 'More', icon('expand_more', 18)),
        h('button', { type: 'button', class: 'btn primary', onclick: () => openBook({ day: ui.day >= today ? ui.day : today, onDone: showDay }) }, 'Book'),
      ],
    }));
    fill(bar, tabs([{ id: 'calendar', label: 'Calendar' }, { id: 'waitlist', label: 'Waitlist', badge: waitCount || null }, { id: 'types', label: 'Session types' }], onWaitlist ? 'waitlist' : onTypes ? 'types' : 'calendar',
      id => go(id === 'calendar' ? '/schedule' : `/schedule/${id}`), { label: 'Calendar sections' }));
  }

  function drawTools() {
    if (!onGrid) { tools.replaceChildren(); return; }
    const oneDay = ui.view === 'day';
    const step = n => { if (oneDay) { ui.day = addDays(ui.day, n); ui.monday = mondayOf(ui.day); } else ui.monday = addDays(ui.monday, n * 7); load(); };
    fill(tools,
      h('div', { class: 'cal-nav' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': oneDay ? 'Previous day' : 'Previous week', onclick: () => step(-1) }, icon('chevron_left', 20)),
        button('Today', () => { ui.day = today; setWeek(mondayOf(today)); }),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': oneDay ? 'Next day' : 'Next week', onclick: () => step(1) }, icon('chevron_right', 20)),
        h('h2', { class: 'cal-span', 'aria-live': 'polite' }, span(days()))),
      h('div', { class: 'cal-hide-m' }, segmentedNav([['week', 'Week'], ['day', 'Day']], ui.view, v => { ui.view = v; viewPref.set(v); if (v === 'day' && !days().includes(ui.day)) ui.day = ui.monday; load(); }, { label: 'View' })),
      types.length ? filterBar() : null);
  }

  /** Buttons while there are a few short names, a list once there are more. */
  function filterBar() {
    const list = filters(), count = v => (pic ? pic.bookings.filter(b => v === 'all' || typeOf(b) === v).length : 0);
    if (list.length > 4 || list.some(([, label]) => label.length > 8)) {
      return h('select', { class: 'cal-filter-pick', 'aria-label': 'Show', onchange: e => { ui.filter = e.target.value; draw(); tools.querySelector('.cal-filter-pick')?.focus(); } },
        list.map(([v, label]) => h('option', { value: v, selected: ui.filter === v }, `${v === 'all' ? 'All sessions' : label} (${count(v)})`)));
    }
    return h('div', { class: 'ui-seg cal-filters', role: 'group', 'aria-label': 'Show', style: { '--n': String(list.length) } }, list.map(([v, label]) => h('button', { type: 'button', class: ui.filter === v ? 'sel' : '', 'aria-pressed': String(ui.filter === v), onclick: () => { ui.filter = v; draw(); } },
      label, pic ? h('span', { class: 'cal-n' }, String(count(v))) : null)));
  }

  function draw() {
    drawHead(); drawTools();
    if (!onGrid) return;
    if (!pic) { fill(body, error ? h('div', { class: 'card' }, failed(error, load)) : calSkeleton()); return; }
    fill(body, grid(days(), pic, today, { onChange: load }), legend(days(), pic), dayList(pic, today, d => { ui.day = d; draw(); }, load));
  }

  async function load() {
    if (onWaitlist) { await loadWaitlist(); return; }
    // The waitlist badge is cheap; the picture is the week (or the day).
    api('GET', '/api/waitlist').then(w => { waitCount = w.items.length; if (view.fresh()) drawHead(); }).catch(() => {});
    if (onTypes) { drawHead(); if (reloadTypes) await reloadTypes(); else reloadTypes = await typesPage(body, view, { onHours: () => openAvailability() }); return; }
    const range = days();
    try {
      const [out, list] = await Promise.all([loadPicture(addDays(range[0], 0), range.at(-1)), sessionTypes()]);
      if (!view.fresh()) return;
      pic = out; types = list; error = null;
      if (!filters().some(([v]) => v === ui.filter)) ui.filter = 'all';
      if (!range.includes(ui.day)) ui.day = range.includes(today) ? today : range[0];
    } catch (err) { if (!view.fresh()) return; error = err; pic = null; } // never last week's sessions under this week's dates
    draw();
  }

  async function loadWaitlist() {
    drawHead(); drawTools();
    fill(body, h('div', { class: 'cal-wait-grid' }, skeleton('card', { rows: 3 }), skeleton('card', { rows: 3 }), skeleton('card', { rows: 3 })));
    try {
      const { items } = await api('GET', '/api/waitlist');
      if (!view.fresh()) return;
      waitCount = items.length;
      drawHead();
      fill(body, waitlist(items, loadWaitlist));
    } catch (err) { if (view.fresh()) fill(body, failed(err, loadWaitlist)); }
  }

  const reload = () => { if (view.fresh()) load(); };
  window.addEventListener('jk:calendar-changed', reload);
  const offs = ['booking.created', 'booking.cancelled', 'booking.rescheduled', 'hold.created', 'calendar.conflict', 'waitlist.matched'].map(t => live.on(t, reload));
  view.onLeave(() => { window.removeEventListener('jk:calendar-changed', reload); offs.forEach(off => off()); });
  draw();
  await load();
});

// MARK: - The grid (week or day)

/** Overlapping items share the width in lanes. Items need {top, bottom}. */
function lanes(items) {
  const sorted = [...items].sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  let cluster = [], end = -1;
  const finish = () => { const n = Math.max(...cluster.map(c => c.lane)) + 1; cluster.forEach(c => { c.lanes = n; }); };
  for (const it of sorted) {
    if (cluster.length && it.top >= end) { finish(); cluster = []; end = -1; }
    const used = new Set(cluster.filter(c => c.bottom > it.top).map(c => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    it.lane = lane;
    cluster.push(it);
    end = Math.max(end, it.bottom);
  }
  if (cluster.length) finish();
  return sorted;
}

/** An interval's minutes inside one London day, or null when it misses the day. */
function onDay(day, startIso, endIso) {
  const lo = Date.parse(londonIso(day)), hi = Date.parse(londonIso(addDays(day, 1)));
  const s = Math.max(Date.parse(startIso), lo), e = Math.min(Date.parse(endIso), hi);
  if (e <= s) return null;
  const top = londonParts(new Date(s).toISOString()).day === day ? minutesOf(londonParts(new Date(s).toISOString()).time) : 0;
  const bottom = e >= hi ? 24 * 60 : minutesOf(londonParts(new Date(e).toISOString()).time);
  return { top, bottom: Math.max(bottom, top + 15), full: s <= lo && e >= hi };
}

/** The week's shape while it loads: seven columns, a day strip on a phone. */
const calSkeleton = () => h('div', { class: 'cal-sk', role: 'status', 'aria-label': 'Loading' }, Array.from({ length: 7 }, () => h('span', { class: 'ui-sk' })));

/** What the marks mean, for the ones on this week only. */
function legend(days, pic) {
  const on = list => list.some(x => days.some(d => onDay(d, x.start, x.end)));
  const shown = pic.bookings.filter(keeps);
  const keys = [
    ...new Map(shown.filter(b => on([b])).map(b => [typeOf(b), [`ev ${typeTone(b)}`, typeWord(b)]])).values(),
    on(pic.blocks) && ['busy', 'Busy in another calendar'], on(pic.holds) && ['hold', 'Held by you'], on(pic.timeOff) && ['off', 'Time off'],
    shown.length && (pic.prefs?.bufferBefore || pic.prefs?.bufferAfter) && ['buf', 'Kept free around a session'],
  ].filter(Boolean);
  return keys.length ? h('div', { class: 'cal-legend' }, keys.map(([c, word]) => h('span', null, h('span', { class: `cal-key ${c}`, 'aria-hidden': 'true' }), word))) : null;
}

function grid(days, pic, today, { onChange }) {
  const shown = pic.bookings.filter(keeps);
  const prefs = pic.prefs ?? { bufferBefore: 0, bufferAfter: 0 };
  // Hours: 06:00 to 21:00, stretched to fit whatever is on the grid.
  let first = 6, last = 21;
  for (const d of days) for (const x of [...shown, ...pic.holds]) {
    const m = onDay(d, x.start, x.end);
    if (m) { first = Math.min(first, Math.floor(m.top / 60)); last = Math.max(last, Math.ceil(m.bottom / 60)); }
  }
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const px = mins => ((mins - first * 60) / 60) * ROW;
  const nowP = londonParts(new Date().toISOString());
  const pxH = hours.length * ROW;

  const gutter = h('div', { class: 'cal-gutter', 'aria-hidden': 'true' }, h('div', { class: 'cal-colhead' }),
    h('div', { class: 'cal-hours', style: { height: `${pxH}px` } }, hours.map(hr => h('div', { class: 'cal-hour', style: { top: `${(hr - first) * ROW}px` } }, `${String(hr).padStart(2, '0')}:00`)),
      days.includes(today) && minutesOf(nowP.time) >= first * 60 && minutesOf(nowP.time) < last * 60 ? h('div', { class: 'cal-nowtime', style: { top: `${px(minutesOf(nowP.time))}px` } }, nowP.time) : null));

  const cols = days.map(day => {
    const d = parseDay(day);
    const dayBookings = shown.filter(b => onDay(day, b.start, b.end));
    const colBody = h('div', { class: 'cal-colbody', style: { height: `${pxH}px`, '--row': `${ROW}px` }, 'data-day': day });
    // Time off: a full-height (or partial) muted band.
    for (const t of pic.timeOff) {
      const m = onDay(day, t.start, t.end);
      if (!m) continue;
      const top = m.full ? 0 : Math.max(0, px(m.top)), bottom = m.full ? pxH : Math.min(pxH, px(m.bottom));
      colBody.append(h('div', { class: 'cal-off-band', style: { top: `${top}px`, height: `${Math.max(14, bottom - top)}px` }, title: `Time off${t.reason ? `: ${t.reason}` : ''}` },
        h('span', { class: 'cal-off-label' }, t.reason || 'Time off')));
    }
    // External busy time: hatched in the source's colour.
    for (const b of pic.blocks) {
      const m = onDay(day, b.start, b.end);
      if (!m) continue;
      if (b.allDay || m.full) {
        colBody.append(h('div', { class: 'cal-allday', style: { '--src': `var(--${b.color})` }, title: `${b.title || 'Busy'}, ${b.label}` }, b.title || 'Busy'));
        continue;
      }
      const top = Math.max(0, px(m.top)), height = Math.max(12, Math.min(pxH, px(m.bottom)) - top);
      if (top >= pxH) continue; // after the last hour drawn
      colBody.append(h('div', { class: 'cal-busy', style: { top: `${top}px`, height: `${height}px`, '--src': `var(--${b.color})` }, title: `${b.title || 'Busy'}, ${spanOf(b.start, b.end)}, ${b.label}` },
        height >= 22 ? h('span', { class: 'cal-busy-title' }, b.title || 'Busy') : null, height >= 44 ? h('span', { class: 'cal-busy-src' }, b.label) : null));
    }
    // Sessions and holds share lanes.
    const items = [
      ...dayBookings.map(b => ({ b, ...onDay(day, b.start, b.end), type: 'booking' })),
      ...pic.holds.filter(x => onDay(day, x.start, x.end)).map(x => ({ x, ...onDay(day, x.start, x.end), type: 'hold' })),
    ];
    for (const it of lanes(items)) {
      const top = px(it.top), height = Math.max(20, px(it.bottom) - top - 2);
      const pos = { top: `${top}px`, height: `${height}px`, left: `calc(${(it.lane / it.lanes) * 100}% + 3px)`, width: `calc(${100 / it.lanes}% - 6px)` };
      if (it.type === 'hold') {
        const hd = it.x;
        const clash = conflictsOf(pic, hd.id);
        colBody.append(h('button', {
          type: 'button', class: 'cal-hold', style: pos, title: `${hd.title}, ${spanOf(hd.start, hd.end)}, ${HOLD_WORD[hd.kind]} hold`,
          onclick: e => holdMenu(e.currentTarget, hd, onChange),
        }, h('span', { class: 'cal-hold-title' }, hd.title), height >= 42 ? h('span', { class: 'cal-ev-sub' }, `${londonParts(hd.start).time}, ${HOLD_WORD[hd.kind].toLowerCase()}`) : null,
        clash.length ? badge(clash) : null));
        continue;
      }
      const b = it.b;
      const clash = conflictsOf(pic, b.id);
      const past = Date.parse(b.end) < Date.now();
      const bufBefore = Math.round(prefs.bufferBefore / 60 * ROW), bufAfter = Math.round(prefs.bufferAfter / 60 * ROW);
      const ev = h('div', {
        class: `cal-ev ${typeTone(b)}${past ? ' past' : isNow(b.start, b.end) ? ' now' : ''}${clash.length ? ' clash' : ''}${height >= 42 && height < 52 ? ' tight' : ''}`, style: pos, tabindex: '0', role: 'button',
        'aria-label': `${whoOf(b)}, ${spanOf(b.start, b.end)}, ${typeWord(b)}${clash.length ? `, ${clash.length} clash` : ''}`,
        'data-id': b.id,
      },
      bufBefore && !isGroup(b) ? h('span', { class: 'cal-buf before', style: { height: `${bufBefore}px` }, 'aria-hidden': 'true' }) : null,
      bufAfter ? h('span', { class: 'cal-buf after', style: { height: `${bufAfter}px` }, 'aria-hidden': 'true' }) : null,
      h('span', { class: 'cal-ev-who' }, whoOf(b)),
      height >= 42 ? h('span', { class: 'cal-ev-sub' }, `${londonParts(b.start).time}, ${isGroup(b) ? `${b.attendeeCount ?? 0} of ${b.capacity ?? '–'}` : typeWord(b)}`) : null,
      height >= 76 && b.seriesId ? h('span', { class: 'cal-ev-sub' }, 'Every week') : null,
      clash.length ? badge(clash) : null);
      ev.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSession(b, { onChange }); } });
      dragSession(ev, b, pic, { day, first, onChange });
      colBody.append(ev);
    }
    if (day === today) {
      const m = minutesOf(nowP.time);
      if (m >= first * 60 && m < last * 60) colBody.append(h('div', { class: 'cal-now', style: { top: `${px(m)}px` }, 'aria-hidden': 'true' }));
    }
    colBody.addEventListener('click', e => {
      if (e.target !== colBody && !e.target.classList.contains('cal-off-band') && !e.target.classList.contains('cal-busy')) return;
      const r = colBody.getBoundingClientRect();
      const mins = Math.max(first * 60, Math.min(last * 60 - SNAP, first * 60 + Math.floor(((e.clientY - r.top) / ROW) * 60 / SNAP) * SNAP));
      emptyMenu(colBody, day, mins, px, today, onChange);
    });
    const clashes = pic.conflicts.filter(c => londonParts(c.a.start).day === day).length;
    return h('div', { class: 'cal-col' + (day === today ? ' cal-today' : '') + (day < today ? ' before' : '') },
      h('div', { class: 'cal-colhead' },
        h('span', { class: 'cal-dow' }, DAYS[d.getUTCDay()]), h('span', { class: 'cal-dnum' }, String(d.getUTCDate())),
        // The day as a bar: one plate a session, steel while it is on, dark once it is done.
        h('span', { class: 'cal-load', 'aria-hidden': 'true' }, [...dayBookings].sort((a, b) => a.start.localeCompare(b.start)).slice(0, 8).map(b => h('i', { class: Date.parse(b.end) < Date.now() ? 'past' : isNow(b.start, b.end) ? 'now' : null }))),
        h('span', { class: 'cal-dmeta' }, dayBookings.length ? `${dayBookings.length} session${dayBookings.length === 1 ? '' : 's'}` : 'Free',
          clashes ? h('span', { class: 'cal-dclash' }, `${clashes} clash${clashes === 1 ? '' : 'es'}`) : null)),
      colBody);
  });
  return h('div', { class: `cal-grid${days.length === 1 ? ' one' : ''}`, style: { '--cols': String(days.length) } }, gutter, cols);
}

/** The warning glyph on a clashing item, in the worst severity's tone. */
function badge(clashes) {
  const high = clashes.some(c => c.severity === 'high');
  return h('span', { class: `cal-badge tone-${high ? 'urgent' : 'attention'}`, title: clashes.map(c => c.text).join('\n') }, icon('warning', 18), h('span', { class: 'ui-sr' }, high ? 'Clash' : 'Check'));
}

/** Click on empty space: book or hold there. A marker shows where. */
function emptyMenu(colBody, day, mins, px, today, onChange) {
  colBody.querySelector('.cal-pick')?.remove();
  const marker = h('div', { class: 'cal-pick', style: { top: `${px(mins)}px`, height: `${ROW}px` } }, h('span', null, clockOf(mins)));
  colBody.append(marker);
  const start = londonIso(day, clockOf(mins));
  const past = Date.parse(start) <= Date.now();
  const m = menu(marker, [
    { label: `Book a client at ${shortDay(day)} ${clockOf(mins)}`, icon: 'event_available', disabled: past || day < today, onclick: () => openBook({ day, time: clockOf(mins), onDone: onChange }) },
    { label: 'Hold this time', icon: 'front_hand', disabled: past, onclick: () => openHold({ start, end: new Date(Date.parse(start) + 60 * 60_000).toISOString(), onDone: onChange }) },
  ], { label: 'At this time' });
  const watch = new MutationObserver(() => { if (!m.el.isConnected) { marker.remove(); watch.disconnect(); } });
  watch.observe(document.body, { childList: true });
}

function holdMenu(anchor, hd, onChange) {
  menu(anchor, [
    { label: `${hd.title}, ${spanOf(hd.start, hd.end)}`, icon: 'front_hand', disabled: true },
    'sep',
    { label: 'Rename', icon: 'edit', onclick: () => sheet('Rename the hold', (body, close) => {
      const input = h('input', { value: hd.title, maxlength: '80', 'aria-label': 'Title' });
      const status = h('div');
      fill(body, field('Title', input), status);
      return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), button('Save', e => busy(e.target, status, async () => {
        if (!input.value.trim()) throw wrong('Give it a title.', input);
        await api('PATCH', `/api/calendar/holds/${enc(hd.id)}`, { title: input.value.trim() });
        close(); onChange();
      }), { kind: 'primary' }));
    }) },
    hd.kind === 'trial' ? { label: 'Turn into a booking…', icon: 'how_to_reg', onclick: () => convertTrial(hd, onChange) } : null,
    { label: 'Release this time', icon: 'delete', danger: true, onclick: async () => {
      await api('DELETE', `/api/calendar/holds/${enc(hd.id)}`).catch(err => toast(err.message, { error: true }));
      toast('Hold released'); onChange();
    } },
  ], { label: hd.title });
}

function convertTrial(hd, onChange) {
  slideOver('Turn the trial into a booking', async (body, close) => {
    const [list, all] = await Promise.all([clients().catch(() => []), sessionTypes().catch(() => [])]);
    const types = bookable(all);
    let chosen = null, typeId = types[0]?.id ?? null;
    const status = h('div');
    fill(body, h('p', { class: 'small muted' }, `${whenOf(hd.start).replace(' · ', ', ')}. The hold becomes a session for the client you pick.`),
      field('Client', h('select', { onchange: e => { chosen = e.target.value || null; } }, h('option', { value: '' }, 'Choose…'), list.map(c => h('option', { value: c.id }, c.name)))),
      types.length > 1 ? field('Session', typePick(types, typeId, v => { typeId = v; })) : null,
      status, h('div', { class: 'cal-set-foot' }, button('Book it', async e => busy(e.target, status, async () => {
        if (!chosen) throw wrong('Choose the client.', body.querySelector('select'));
        await api('POST', `/api/calendar/holds/${enc(hd.id)}/convert`, { clientId: chosen, ...(typeId ? { typeId } : {}) });
        toast('Trial booked'); onChange(); close();
      }), { kind: 'primary' })));
  }, { className: 'cal-panel' });
}

/**
 * Drag a future session to move it: snaps to 15 minutes and to the day under
 * the pointer, checks locally while dragging (red when it would clash), and
 * asks before saving. A click without a drag opens the session.
 */
function dragSession(ev, b, pic, { first, onChange }) {
  const movable = Date.parse(b.start) > Date.now();
  ev.addEventListener('pointerdown', down => {
    if (down.button !== 0) return;
    const startX = down.clientX, startY = down.clientY;
    const length = Date.parse(b.end) - Date.parse(b.start);
    let ghost = null, target = null;
    const move = e => {
      if (!movable) return;
      if (!ghost && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return;
      if (!ghost) {
        ghost = ev.cloneNode(true);
        ghost.classList.add('cal-ghost');
        ghost.removeAttribute('tabindex');
        ev.classList.add('cal-lifted');
        ev.setPointerCapture(down.pointerId);
      }
      ev.style.visibility = 'hidden';
      const under = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList?.contains('cal-colbody'));
      ev.style.visibility = '';
      if (!under) return;
      const r = under.getBoundingClientRect();
      const offset = (startY - ev.getBoundingClientRect().top);
      const mins = first * 60 + Math.round(((e.clientY - offset - r.top) / ROW) * 60 / SNAP) * SNAP;
      const day = under.dataset.day;
      const start = londonIso(day, clockOf(Math.max(0, Math.min(24 * 60 - SNAP, mins))));
      const why = localClash(pic, Date.parse(start), Date.parse(start) + length, b.kind, b.id) || (Date.parse(start) <= Date.now() ? 'in the past' : null);
      target = { start, why };
      if (ghost.parentElement !== under) under.append(ghost);
      ghost.style.top = `${((Math.max(0, mins) - first * 60) / 60) * ROW}px`;
      ghost.style.left = '3px'; ghost.style.width = 'calc(100% - 6px)';
      ghost.classList.toggle('bad', !!why);
      ghost.title = why ? `Not free: ${why}` : `Move to ${whenOf(start)}`;
      const label = ghost.querySelector('.cal-ev-sub') || ghost.querySelector('.cal-ev-who');
      if (label) label.textContent = `${londonParts(start).time} ${why ? why : 'free'}`;
    };
    const up = async () => {
      ev.removeEventListener('pointermove', move);
      ev.removeEventListener('pointerup', up);
      ev.removeEventListener('pointercancel', up);
      ev.classList.remove('cal-lifted');
      ghost?.remove();
      if (!ghost) { openSession(b, { onChange }); return; }
      if (!target || target.start === b.start) return;
      if (target.why === 'in the past') { toast('That time has passed.', { error: true }); return; }
      if (await confirmMove(b, target.start, { reason: target.why })) onChange();
    };
    ev.addEventListener('pointermove', move);
    ev.addEventListener('pointerup', up);
    ev.addEventListener('pointercancel', up);
  });
}

// MARK: - Phone width: a day strip and that day's agenda

function dayList(pic, today, pickDay, onChange) {
  const load = new Map();
  for (const b of pic.bookings.filter(keeps)) { const d = londonParts(b.start).day; load.set(d, (load.get(d) ?? 0) + 1); }
  const day = ui.day;
  const rows = [];
  const add = (x, row) => { if (onDay(day, x.start, x.end)) rows.push({ at: x.allDay ? null : x.start, el: row }); };
  for (const t of pic.timeOff) add(t, agendaRow(t.allDay ? null : t, 'off', t.reason || 'Time off', 'Time off'));
  for (const x of pic.blocks) add(x, agendaRow(x.allDay ? null : x, 'busy', x.title || 'Busy', x.label, { color: `var(--${x.color})` }));
  for (const x of pic.holds) add(x, agendaRow(x, 'hold', x.title, `${HOLD_WORD[x.kind]}, held by you`, { onclick: e => holdMenu(e.currentTarget, x, onChange) }));
  for (const b of pic.bookings.filter(keeps)) {
    add(b, agendaRow(b, typeTone(b), whoOf(b), `${what(b)}${b.location && b.location !== 'Video call' ? `, ${b.location}` : ''}`,
      { clashes: conflictsOf(pic, b.id), onclick: () => openSession(b, { onChange }) }));
  }
  rows.sort((a, b) => (a.at ? 1 : 0) - (b.at ? 1 : 0) || String(a.at).localeCompare(String(b.at)));
  return h('div', { class: 'cal-daylist' }, dayStrip(mondayOf(day), day, load, pickDay, { noun: 'session' }),
    rows.length ? h('section', { class: 'slab cal-agenda' }, h('h2', null, longDay(day)), rows.map(r => r.el))
      : emptyHero({ title: 'A clear day', line: `Nothing booked or held on ${longDay(day)}.`, action: { label: 'Book someone', onclick: () => openBook({ day, onDone: onChange }) } }));
}

/** One line of a day: when, who, what. `at` is {start, end}, or null for all day. */
function agendaRow(at, tone, title, detail, { color = null, clashes = [], onclick = null } = {}) {
  const state = at && Date.parse(at.end) < Date.now() ? ' past' : at && isNow(at.start, at.end) && onclick ? ' now' : '';
  return h(onclick ? 'button' : 'div', { type: onclick ? 'button' : null, class: `cal-arow ${tone}${state}`, style: color ? { '--src': color } : null, onclick },
    h('span', { class: 'cal-arow-time' }, h('b', null, at ? londonParts(at.start).time : 'All day'), at ? h('span', null, londonParts(at.end).time) : null),
    h('span', { class: 'cal-arow-bar', 'aria-hidden': 'true' }),
    h('span', { class: 'grow' }, h('span', { class: 'cal-arow-title' }, title), h('span', { class: 'cal-arow-detail' }, detail)),
    clashes.length ? badge(clashes) : null);
}

// MARK: - Waitlist (F21)

const PREFER = { any: 'Any time', morning: 'Mornings', midday: 'Middays', evening: 'Evenings' };

function waitlist(items, reload) {
  if (!items.length) return emptyHero({ title: 'Nobody is waiting', line: 'Add a client who wants a session when one frees up. When a booking is cancelled, matches appear here and in your messages.', action: { label: 'Add someone', onclick: () => addToWaitlist(reload) } });
  const free = w => !!w.matchStart && Date.parse(w.matchStart) > Date.now() && w.status === 'waiting';
  const sorted = [...items].sort((a, b) => free(b) - free(a) || a.createdAt.localeCompare(b.createdAt));
  const first = sorted.find(free); // the one to act on is the steel one
  return h('div', { class: 'cal-wait-grid' }, sorted.map(w => {
    const status = h('div');
    const matched = free(w), name = firstName(w.client?.name) || 'them';
    return h('article', { class: `cal-wait ${w === first ? 'steel' : 'slab'}` },
      h('div', { class: 'cal-wait-top' }, avatar(w.client?.initials || initials(w.client?.name || '?'), 48),
        h('div', { class: 'grow' }, h('h2', { class: 'cal-wait-name' }, w.client?.name || 'Client'),
          h('div', null, `${w.typeName ?? (w.kind === 'any' ? 'Any session' : w.kind === 'video' ? 'Any video session' : 'Any in-person session')}, ${(PREFER[w.prefer] ?? w.prefer).toLowerCase()}`)),
        w === first ? null : w.status === 'offered' ? pill('Offered', 'ok') : matched ? pill('Time free', 'attention') : pill('Waiting', 'data')),
      matched ? h('div', null, h('div', null, 'This time came free'), h('div', { class: 'cal-wait-when' }, whenOf(w.matchStart).replace(' · ', ', '))) : null,
      h('p', { class: 'cal-wait-note' }, w.note ? `${w.note} ` : '', h('span', null, `Between ${fmtShort(w.fromDay)} and ${fmtShort(w.toDay)}.`)),
      w.status === 'offered' && w.offeredStart ? h('p', { class: 'cal-wait-note' }, `Offered ${whenOf(w.offeredStart).replace(' · ', ', ')}. They book it themselves in the app.`) : null,
      h('div', { class: 'cal-wait-actions' },
        matched ? h('button', { type: 'button', class: 'btn', onclick: e => busy(e.currentTarget, status, async () => {
          await api('POST', `/api/waitlist/${enc(w.id)}/offer`, { start: w.matchStart });
          toast(`Offered to ${name}. They book it in the app.`); reload();
        }) }, `Offer it to ${name}`) : null,
        button('Find a time', () => openFinder({ client: w.client, from: w.fromDay > todayLondon() ? w.fromDay : todayLondon(), to: w.toDay })),
        button('Remove', e => busy(e.target, status, async () => { await api('DELETE', `/api/waitlist/${enc(w.id)}`); toast('Removed from the waitlist'); reload(); }), { kind: 'text' })),
      status);
  }), h('button', { type: 'button', class: 'add-row', onclick: () => addToWaitlist(reload) }, icon('add', 20), 'Add someone'));
}

function addToWaitlist(reload) {
  const today = todayLondon();
  const st = { clientId: null, typeId: null, fromDay: today, toDay: addDays(today, 13), prefer: 'any', note: '' };
  slideOver('Add to the waitlist', async (body, close) => {
    const [list, types] = await Promise.all([clients().catch(() => []), sessionTypes().catch(() => [])]);
    const status = h('div');
    fill(body,
      field('Client', h('select', { onchange: e => { st.clientId = e.target.value || null; } }, h('option', { value: '' }, 'Choose…'), list.map(c => h('option', { value: c.id }, c.name)))),
      field('Session', typePick(bookable(types), st.typeId, v => { st.typeId = v; }, { any: 'Any' })),
      h('div', { class: 'grid2' },
        field('From', h('input', { type: 'date', value: st.fromDay, min: today, onchange: e => { st.fromDay = e.target.value; } })),
        field('To', h('input', { type: 'date', value: st.toDay, min: today, onchange: e => { st.toDay = e.target.value; } }))),
      field('Time of day', segmentedNav([['any', 'Any'], ['morning', 'Morning'], ['midday', 'Midday'], ['evening', 'Evening']], st.prefer, v => { st.prefer = v; }, { label: 'Time of day' })),
      field('Note', h('textarea', { rows: '2', maxlength: '280', placeholder: 'After work, any weekday', oninput: e => { st.note = e.target.value; } })),
      status,
      h('div', { class: 'cal-set-foot' }, button('Add to the waitlist', e => busy(e.target, status, async () => {
        if (!st.clientId) throw wrong('Choose the client.', body.querySelector('select'));
        await api('POST', '/api/waitlist', { ...st, note: st.note.trim() });
        toast('Added to the waitlist'); reload(); close();
      }), { kind: 'primary' })));
  }, { className: 'cal-panel', guard: true });
}

// MARK: - A class (or any session) on its own page

async function classPage(el, { id, day }, view) {
  el.append(skeleton('card', { rows: 4 }));
  const b = await findBookingNear(id, day ? londonIso(day, '12:00') : null).catch(() => null);
  if (!view.fresh()) return;
  setCrumbs([{ label: 'Calendar', path: '/schedule' }, { label: b ? whoOf(b) : 'Session' }]);
  if (!b) { fill(el, emptyHero({ title: 'Session not found', line: 'It may have been cancelled.', action: { label: 'Back to the calendar', path: '/schedule' } })); return; }
  const p = londonParts(b.start);
  const people = b.attendees?.length ? b.attendees : b.client ? [b.client] : [];
  const notes = await api('GET', `/api/sessions/${enc(b.id)}/notes`).catch(() => ({ notes: [] }));
  if (!view.fresh()) return;
  const byClient = new Map(notes.notes.map(n => [n.clientId, n]));
  fill(el,
    pageHead({ title: b.title || typeWord(b), sub: `${longDay(p.day)}, ${p.time} to ${londonParts(b.end).time}${b.location ? `, ${b.location}` : ''}`,
      actions: [h('button', { type: 'button', class: 'btn primary', onclick: () => openNotes(b) }, 'Notes and attendance'),
        Date.parse(b.start) > Date.now() ? h('button', { type: 'button', class: 'btn', onclick: () => moveSheet(b) }, 'Move it') : null] }),
    h('section', { class: 'slab' }, h('div', { class: 'slab-head' }, h('h2', null, 'Who is coming'), h('span', { class: 'muted' }, b.capacity ? `${people.length} of ${b.capacity} places taken` : String(people.length))),
    people.length ? h('div', { class: 'cal-roster' }, people.map(x => {
      const a = attendanceOf(byClient.get(x.id)?.attendance);
      return link(`/clients/${enc(x.id)}/sessions`, { class: 'cal-roster-row' }, avatar(initials(x.name), 44), h('span', { class: 'grow' }, x.name),
        a ? pill(a[1], a[3]) : h('span', { class: 'muted' }, 'Not marked'), icon('chevron_right', 20));
    })) : h('p', { class: 'muted m0' }, 'Nobody yet. Clients join classes from the app.')));
}

