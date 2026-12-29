/*
 * Calendar (WP7, F20 and F21): Settings › Calendars and Settings ›
 * Availability, the slot finder, booking (with "repeat weekly"), holds,
 * reschedule, the conflicts slide-over, the Today widgets, the client
 * "Book" action, palette commands and quick-create.
 *
 * Every write goes through the server, which re-checks the slot; the desk
 * only previews. All text is set with textContent through h().
 */
import {
  addDays, addTo, api, busy, button, clientById, clients, confirmBox, failed, field, fill, firstName, fmtRelative,
  go, h, icon, londonParts, mondayOf, pill, prefs as deskPrefs, q, registerClientAction, registerCommand,
  registerNav, registerPanel, registerQuickCreate, registerSettingsSection, registerWidget, sheet,
  state as deskState, switchRow, toast, todayLondon, wrong,
} from './core.js';
import { composer } from './composer.js';
import { dayStrip, emptyHero, menu, moneyInput, segmentedNav, skeleton, slideOver } from './ui.js';
import { HOLD_WORD, londonIso, longDay, minutesOf, shortDay, spanOf, typeWord, whenOf } from './f-calendar-lib.js';
import { bookable, daysWords, lengthPick, sessionTypes, typePick } from './f-types.js';

const COLORS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6'];
const COLOR_NAME = { 'chart-1': 'Silver', 'chart-2': 'Slate', 'chart-3': 'Sage', 'chart-4': 'Lilac', 'chart-5': 'Amber', 'chart-6': 'Stone' };
/** Where each provider hides its secret iCal address (F20). */
const PROVIDERS = [
  { id: 'google', name: 'Google', steps: ['Open Google Calendar on a computer and go to Settings.', 'Under “Settings for my calendars”, pick your calendar.', 'Scroll to “Integrate calendar” and copy “Secret address in iCal format”.'] },
  { id: 'outlook', name: 'Outlook', steps: ['Open Outlook on the web and go to Settings › Calendar.', 'Choose “Shared calendars”, then “Publish a calendar”.', 'Pick your calendar, “Can view when I’m busy”, Publish, then copy the ICS link.'] },
  { id: 'apple', name: 'Apple', steps: ['Open the Calendar app on a Mac (or iCloud.com).', 'Right-click your calendar and choose “Share Calendar”.', 'Tick “Public Calendar” and copy the webcal:// link.'] },
];
const enc = encodeURIComponent;
const changed = () => window.dispatchEvent(new CustomEvent('jk:calendar-changed'));
/** Book one session. Outside what the client's plan covers, the coach is asked first and can book it all the same. Null when they'd rather not. */
async function bookOne(send) {
  try { return await api('POST', '/api/bookings', send); } catch (err) {
    if (err.code !== 'not_covered') throw err;
    if (!(await confirmBox('Book it anyway?', { ok: 'Book it', detail: `${err.message}. It won’t come off anything they have paid for, so charge for it separately.` }))) return null;
    return api('POST', '/api/bookings', { ...send, anyway: true });
  }
}

// MARK: - Nav, commands, quick-create, client action

registerNav({ id: 'schedule', label: 'Calendar', icon: 'calendar_month', group: 'schedule', order: 10, badge: true, badgeOn: ['calendar.conflict', 'booking.created', 'booking.cancelled', 'booking.rescheduled', 'hold.created'], mobile: 40 });
registerCommand({ id: 'calendar.find', label: 'Find a slot for…', icon: 'travel_explore', group: 'Calendar', run: () => openFinder({}) });
registerCommand({ id: 'calendar.hold', label: 'Hold time', icon: 'front_hand', group: 'Calendar', run: () => openHold({}) });
registerCommand({ id: 'calendar.conflicts', label: 'Show calendar clashes', icon: 'event_busy', group: 'Calendar', run: () => openConflicts() });
registerCommand({ id: 'calendar.timeoff', label: 'Add time off', icon: 'event_busy', group: 'Calendar', run: () => go('/account/calendars') });
registerQuickCreate({ id: 'booking', label: 'Booking', icon: 'event_available', order: 40, run: () => openBook({}) });
registerQuickCreate({ id: 'hold', label: 'Hold', icon: 'front_hand', order: 41, run: () => openHold({}) });
registerClientAction({ id: 'book', label: 'Book', icon: 'event_available', order: 30, run: client => openFinder({ client }) });

// MARK: - Small pieces

const toneOf = sev => (sev === 'high' ? 'urgent' : 'attention');
export const severityPill = sev => pill(sev === 'high' ? 'Clash' : 'Check', toneOf(sev));
const colorSwatch = (token, attrs = {}) => h('span', { class: 'cal-swatch', style: { '--src': `var(--${token})` }, 'aria-hidden': 'true', ...attrs });
const num = (value, attrs = {}) => h('input', { type: 'number', inputmode: 'numeric', value: value === null || value === undefined ? '' : String(value), ...attrs });

async function clientList() {
  try { return await clients(); } catch { return []; }
}

function clientSelect(list, value, onchange, { label = 'Client' } = {}) {
  return h('select', { 'aria-label': label, onchange: e => onchange(e.target.value || null) },
    h('option', { value: '' }, 'Choose a client…'),
    list.map(c => h('option', { value: c.id, selected: c.id === value }, c.name)));
}

// MARK: - The slot finder (F21)

/**
 * openFinder({client, hold: {kind, title, leadId}, from, to, onDone}): the slot
 * finder. With a client it books (or proposes); in hold mode it holds the time.
 */
export function openFinder({ client = null, hold = null, from = null, to = null, onDone = null } = {}) {
  const today = todayLondon();
  const st = {
    clientId: client?.id ?? null, typeId: null, minutes: hold ? 30 : null, prefer: 'any',
    from: from && from > today ? from : today, to: to ?? addDays(from && from > today ? from : today, 13), hold,
  };
  slideOver(hold ? 'Find time to hold' : 'Find a time', (body, close) => {
    const form = h('div', { class: 'cal-finder-form' });
    const results = h('div', { class: 'cal-finder-results', 'aria-live': 'polite' });
    body.append(form, results);
    let seq = 0;
    const run = async () => {
      const mine = ++seq;
      if (!hold && !st.clientId) { fill(results, emptyHero({ title: 'Who is it for?', line: 'Pick a client and the best times for you both come first.' })); return; }
      fill(results, skeleton('card', { rows: 2 }), skeleton('card', { rows: 2 }));
      try {
        const out = await api('GET', `/api/calendar/find?${q({ clientId: hold ? null : st.clientId, typeId: hold ? null : st.typeId, minutes: st.minutes, from: st.from, to: st.to, prefer: st.prefer })}`);
        if (mine !== seq) return;
        drawResults(out.suggestions, out.warning);
      } catch (err) { if (mine === seq) fill(results, failed(err, run)); }
    };
    const who = () => clientById(st.clientId) || (client && client.id === st.clientId ? client : null);
    function drawResults(list, warning = null) {
      const warn = warning ? h('div', { class: 'cal-finder-warn' }, icon('pause_circle', 20), warning) : null;
      if (!list.length) {
        fill(results, warn, emptyHero({ title: 'Nothing free', line: 'Try a longer range, another session, or any time of day.' }),
          hold ? null : h('div', { class: 'row cal-none' }, h('span', { class: 'muted grow' }, 'A session can only go in the hours you gave it.'), button('Your hours', () => openAvailability({ onSaved: run }))));
        return;
      }
      const best = Math.max(...list.map(s => s.score)), worst = Math.min(...list.map(s => s.score));
      fill(results, warn, h('h2', { class: 'cal-h2' }, `Best ${list.length} times`), list.map((s, i) => {
        const p = londonParts(s.start);
        const pct = best === worst ? 100 : Math.round(30 + 70 * (s.score - worst) / (best - worst));
        const status = h('div');
        const act = async (btn, fn) => busy(btn, status, fn);
        const actions = hold
          ? [button('Hold it', e => act(e.currentTarget, async () => {
            await api('POST', '/api/calendar/holds', { kind: hold.kind || 'consult', title: hold.title || undefined, leadId: hold.leadId || undefined, start: s.start, end: s.end });
            toast(`Held ${whenOf(s.start)}`); changed(); close(); onDone?.(s);
          }), { kind: i === 0 ? 'primary' : '' })]
          : [button('Book', e => act(e.currentTarget, async () => {
            if (!(await bookOne({ clientId: st.clientId, kind: s.kind, typeId: s.typeId, start: s.start }))) return;
            toast(`Booked ${firstName(who()?.name)} · ${whenOf(s.start)}`); changed(); close(); onDone?.(s);
          }), { kind: i === 0 ? 'primary' : '' }),
          // Propose opens a composer the coach reads and sends (the normal send guards run); nothing goes until they press Send.
          button('Ask them', () => proposeSlot(who() ?? { id: st.clientId, name: '' }, s))];
        return h('article', { class: 'cal-sugg' + (i === 0 ? ' best' : '') },
          h('div', { class: 'cal-sugg-when' },
            h('div', { class: 'cal-sugg-day' }, shortDay(p.day)),
            h('div', { class: 'cal-sugg-time' }, p.time),
            h('div', null, `to ${londonParts(s.end).time}, ${typeWord(s)}`)),
          h('div', { class: 'cal-sugg-body' },
            i === 0 ? h('span', { class: 'cal-best' }, 'Best fit') : null,
            h('ul', { class: 'cal-reasons' }, s.reasons.map(r => h('li', null, r))),
            h('div', { class: 'cal-fit', role: 'img', 'aria-label': `Fit ${pct} of 100` }, h('span', { style: { '--pct': `${pct}%` } })),
            status),
          h('div', { class: 'cal-sugg-actions' }, actions));
      }));
    }
    async function drawForm() {
      const [list, all] = hold ? [[], []] : await Promise.all([clientList(), sessionTypes().catch(() => [])]);
      const types = bookable(all);
      st.typeId ??= types[0]?.id ?? null;
      const prefer = segmentedNav([['any', 'Any'], ['morning', 'Morning'], ['midday', 'Midday'], ['evening', 'Evening']], st.prefer, v => { st.prefer = v; run(); }, { label: 'Time of day' });
      const fromIn = h('input', { type: 'date', value: st.from, min: today, onchange: e => { st.from = e.target.value || today; if (st.to < st.from) { st.to = addDays(st.from, 13); toIn.value = st.to; } run(); } });
      const toIn = h('input', { type: 'date', value: st.to, min: st.from, onchange: e => { st.to = e.target.value || addDays(st.from, 13); run(); } });
      const length = h('select', { onchange: e => { st.minutes = Number(e.target.value) || null; run(); } },
        [[15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '1½ hours']].map(([v, l]) => h('option', { value: String(v), selected: v === st.minutes }, l)));
      fill(form,
        hold ? h('p', { class: 'muted m0' }, `Holding time for ${hold.title || HOLD_WORD[hold.kind] || 'a consult'}. Holds block client slots and show on your calendar.`)
          : field('Client', clientSelect(list, st.clientId, v => { st.clientId = v; run(); })),
        hold ? field('Length', length) : types.length > 1 ? field('Session', typePick(types, st.typeId, v => { st.typeId = v; run(); })) : null,
        h('div', { class: 'grid2' }, field('From', fromIn), field('To', toIn)),
        field('Time of day', prefer));
    }
    drawForm().then(run);
  }, { wide: false, className: 'cal-panel', deepLink: client ? `finder:${client.id}` : hold ? null : 'finder:any' });
}

/** A proposal for one suggested time, in a composer: read, edit, Send. The slot isn't held. */
function proposeSlot(client, s) {
  const name = firstName(client.name) || 'there';
  const text = `Hi ${name}, would ${whenOf(s.start).replace(' · ', ' at ')} suit you for ${typeWord(s) === '1:1' ? 'our next session' : typeWord(s) === 'Video' ? 'our next video call' : s.typeName}? If so, book it in the app soon: the slot isn't held for you.`;
  slideOver(`Propose a time to ${name}`, (body, close) => {
    const c = composer({
      clientId: client.id, initial: text, label: `Message to ${client.name || name}`, placeholder: `Write to ${name}`,
      onSend: async ({ text: t, mediaId, kind }) => {
        await api('POST', '/api/messages', { clientId: client.id, text: t, ...(mediaId ? { mediaId } : {}), ...(kind && kind !== 'text' ? { kind } : {}) });
        toast(`Proposed to ${name}`);
        close();
      },
    });
    body.append(h('p', { class: 'muted' }, `${shortDay(londonParts(s.start).day)} ${londonParts(s.start).time}, ${typeWord(s)}. Nothing is sent until you press Send.`), c.el);
    requestAnimationFrame(() => c.focus());
  }, { guard: true });
}

// The deep link reopens the real finder (the panel host calls this when ?panel=finder:<id> is pasted).
registerPanel('finder', id => {
  queueMicrotask(() => openFinder({ client: id && id !== 'any' ? (clientById(id) || { id, name: 'Client' }) : null }));
  return null;
});

// MARK: - Book a session (with "repeat weekly")

/**
 * openBook({client, day, time}): book a client in one of your slots, once or
 * weekly for N weeks (a standing series), or put a group session in the
 * calendar for people to join. Shows what a series skipped. With no time asked
 * for it opens on the first day from `day` with one free.
 * onDone(day): the day it was booked on.
 */
export function openBook({ client = null, day = null, time = null, onDone = null } = {}) {
  const today = todayLondon();
  const st = { clientId: client?.id ?? null, day: day && day >= today ? day : today, typeId: null, chosen: null, purpose: '', repeat: false, weeks: 8, want: time, moved: null };
  slideOver('Book a session', (body, close) => {
    const head = h('div');
    const slotBox = h('div', { class: 'cal-slots' });
    const summary = h('div', { class: 'cal-book-summary' });
    const status = h('div');
    const result = h('div');
    body.append(head, slotBox, summary, status, result);
    let seq = 0, types = [];
    const type = () => types.find(t => t.id === st.typeId) ?? null;
    const inGroup = () => type()?.kind === 'group';
    const confirm = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: () => (inGroup() ? putInGroup() : book()) }, 'Confirm booking');
    const note = h('span', { class: 'muted cal-foot-note' });

    async function drawHead() {
      const list = await clientList();
      const pick = types.length > 1 ? field('Session', typePick(types, st.typeId, v => { st.typeId = v; st.moved = null; drawHead().then(() => head.querySelector('[aria-checked="true"],select[aria-label="Session"]')?.focus()); if (inGroup()) drawGroup(); else loadSlots(); })) : null;
      note.textContent = inGroup() ? 'Times are London. Clients join it in the app.' : 'Times are London. The client is told.';
      if (inGroup()) { fill(head, pick); return; }
      const monday = mondayOf(st.day);
      const strip = dayStrip(monday, st.day, null, d => { st.day = d; st.want = st.moved = null; drawHead(); loadSlots(); }, { min: today });
      fill(head,
        field('Client', clientSelect(list, st.clientId, v => { st.clientId = v; drawSummary(); })),
        pick,
        h('div', { class: 'cal-weeknav' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous week', disabled: mondayOf(st.day) <= mondayOf(today), onclick: () => { st.moved = null; st.day = addDays(st.day, -7) < today ? today : addDays(st.day, -7); drawHead(); loadSlots(); } }, icon('chevron_left', 20)),
          h('strong', null, `Week of ${shortDay(monday)}`),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Next week', onclick: () => { st.moved = null; st.day = addDays(st.day, 7); drawHead(); loadSlots(); } }, icon('chevron_right', 20))),
        strip);
    }
    /** The first day from here on with a time free, up to four weeks out. Stays put if there is none, or it can't tell. */
    async function firstFree() {
      const { slots } = await api('GET', `/api/slots?${q({ from: st.day, to: addDays(st.day, 27), typeId: st.typeId })}`).catch(() => ({ slots: [] }));
      const next = slots.filter(s => s.open && Date.parse(s.start) > Date.now()).map(s => londonParts(s.start).day).sort()[0];
      if (!next || next === st.day) return;
      st.moved = st.day === today ? `No times left today. ${longDay(next)} is the next day with one free.` : `Nothing is free on ${longDay(st.day)}. This is the next day with a time.`;
      st.day = next;
    }
    async function loadSlots() {
      const mine = ++seq;
      st.chosen = null;
      fill(slotBox, skeleton('lines', { rows: 2 }));
      drawSummary();
      try {
        const { slots } = await api('GET', `/api/slots?${q({ from: st.day, to: st.day, typeId: st.typeId })}`);
        if (mine !== seq) return;
        const upcoming = slots.filter(s => Date.parse(s.start) > Date.now());
        if (st.want) st.chosen = upcoming.find(s => s.open && londonParts(s.start).time === st.want) ?? null;
        if (!upcoming.length) {
          fill(slotBox, slots.length ? h('p', { class: 'muted' }, 'No times left today.')
            : h('div', { class: 'row cal-none' }, h('span', { class: 'muted grow' }, `You have no hours on this day${types.length > 1 && type() ? ` for ${type().name}` : ''}.`), button('Your hours', () => openAvailability({ onSaved: loadSlots }))));
          drawSummary(); return;
        }
        fill(slotBox, st.moved ? h('p', { class: 'muted' }, st.moved) : null, h('div', { class: 'cal-slotgrid' }, upcoming.map(s => h('button', {
          type: 'button', class: 'cal-slot' + (st.chosen?.start === s.start ? ' on' : '') + (s.open ? '' : ' taken'), disabled: !s.open,
          title: s.open ? `${spanOf(s.start, s.end)}, ${s.location || typeWord(s)}` : `Not free: ${s.reason}`, 'aria-pressed': String(st.chosen?.start === s.start),
          onclick: () => { st.chosen = s; loadSlotsPaint(); drawSummary(); },
        }, h('span', { class: 'cal-slot-at' }, londonParts(s.start).time), s.open ? null : h('span', { class: 'cal-slot-why' }, s.reason)))));
        drawSummary();
      } catch (err) { if (mine === seq) fill(slotBox, failed(err, loadSlots)); }
    }
    const loadSlotsPaint = () => slotBox.querySelectorAll('.cal-slot').forEach(b => {
      const on = b.querySelector('.cal-slot-at')?.textContent === (st.chosen && londonParts(st.chosen.start).time);
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    function drawSummary() {
      confirm.disabled = !st.chosen || !st.clientId;
      confirm.textContent = st.repeat ? `Book ${st.weeks} weeks` : 'Confirm booking';
      const weeks = num(st.weeks, { min: '2', max: '26', step: '1', 'aria-label': 'Weeks', oninput: e => { st.weeks = Math.max(2, Math.min(26, Number(e.target.value) || 2)); drawSummaryText(); } });
      const text = h('div', { 'aria-live': 'polite' });
      const drawSummaryText = () => {
        confirm.textContent = st.repeat ? `Book ${st.weeks} weeks` : 'Confirm booking';
        fill(text, st.chosen ? `${longDay(londonParts(st.chosen.start).day)}, ${spanOf(st.chosen.start, st.chosen.end)}${st.repeat ? `, then weekly for ${st.weeks} weeks` : ''}` : 'Pick a time');
      };
      drawSummaryText();
      fill(summary,
        field('Purpose', h('select', { onchange: e => { st.purpose = e.target.value; } },
          [['', 'None'], ['planning', 'Planning session'], ['review', 'Accountability session']].map(([v, l]) => h('option', { value: v, selected: v === st.purpose }, l)))),
        h('div', { class: 'cal-repeat' }, switchRow('Repeat weekly', st.repeat, on => { st.repeat = on; drawSummary(); }, { detail: 'The same time each week. Clashes are skipped and listed.' }),
          st.repeat ? h('label', { class: 'cal-weeks' }, weeks, h('span', { class: 'muted' }, 'weeks')) : null),
        h('div', { class: 'cal-book-line' }, text));
    }
    // A group session: not from the hours, but where the coach puts it.
    const g = { title: null, time: time ?? '18:00', minutes: null, places: 8, place: null, weekly: false };
    function drawGroup() {
      const t = type();
      seq++; st.chosen = null;
      fill(status); confirm.disabled = false;
      const say = () => { confirm.textContent = g.weekly ? `Add ${st.weeks} weeks` : 'Add to the calendar'; };
      const weeks = h('label', { class: 'cal-weeks' }, num(st.weeks, { min: '2', max: '26', step: '1', 'aria-label': 'Weeks', oninput: e => { st.weeks = Math.max(2, Math.min(26, Number(e.target.value) || 2)); say(); } }), h('span', { class: 'muted' }, 'weeks'));
      weeks.hidden = !g.weekly;
      fill(slotBox,
        field('What clients see', h('input', { value: g.title ?? t.name, maxlength: '80', oninput: e => { g.title = e.target.value; } })),
        h('div', { class: 'grid2' },
          field('Day', h('input', { type: 'date', value: st.day, min: today, onchange: e => { st.day = e.target.value; } })),
          field('Starts', h('input', { type: 'time', value: g.time, step: '900', onchange: e => { g.time = e.target.value; } })),
          field('Length', lengthPick(g.minutes ?? t.minutes, v => { g.minutes = v; })),
          field('Places', num(g.places, { min: '1', max: '100', oninput: e => { g.places = Number(e.target.value); } }))),
        field('Where', h('input', { value: g.place ?? t.place, maxlength: '80', placeholder: 'The park, or the gym', oninput: e => { g.place = e.target.value; } })));
      fill(summary, h('div', { class: 'cal-repeat' }, switchRow('Every week', g.weekly, on => { g.weekly = on; weeks.hidden = !on; say(); }, { detail: 'The same day and time each week. Weeks that clash are skipped.' }), weeks));
      say();
    }
    async function putInGroup() {
      await busy(confirm, status, async () => {
        const t = type(), title = (g.title ?? t.name).trim();
        if (!title) throw wrong('Give it a name.', slotBox.querySelector('input'));
        if (!st.day || !g.time) throw wrong('Choose the day and when it starts.', slotBox.querySelector('input[type="date"]'));
        if (!(g.places >= 1 && g.places <= 100)) throw wrong('Say how many places there are, from 1 to 100.', slotBox.querySelector('input[type="number"]'));
        const start = londonIso(st.day, g.time), minutes = g.minutes ?? t.minutes;
        if (Date.parse(start) <= Date.now()) throw wrong('That time has passed.', slotBox.querySelector('input[type="time"]'));
        const send = { typeId: t.id, title, start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString(), capacity: g.places, location: (g.place ?? t.place).trim() };
        let out;
        if (g.weekly) out = await api('POST', '/api/classes', { ...send, weeks: st.weeks });
        else {
          try { out = await api('POST', '/api/classes', send); } catch (err) {
            if (err.status !== 409 || !/^That time won/.test(err.message)) throw err;
            if (!(await confirmBox('Add it anyway?', { ok: 'Add it', detail: `${err.message}.` }))) return;
            out = await api('POST', '/api/classes', { ...send, anyway: true });
          }
        }
        const missed = out.skipped ?? [];
        toast(`${title} added${out.booked ? ` for ${out.booked.length} ${out.booked.length === 1 ? 'week' : 'weeks'}` : ''}${missed.length ? `. Skipped ${missed.slice(0, 3).map(x => shortDay(londonParts(x.start).day)).join(', ')}${missed.length > 3 ? ` and ${missed.length - 3} more` : ''}` : ''}`);
        changed(); onDone?.(st.day); close();
      });
    }
    async function book() {
      await busy(confirm, status, async () => {
        const c = clientById(st.clientId);
        if (st.repeat) {
          const out = await api('POST', '/api/bookings/series', { clientId: st.clientId, kind: st.chosen.kind, typeId: st.chosen.typeId, start: st.chosen.start, minutes: Math.round((Date.parse(st.chosen.end) - Date.parse(st.chosen.start)) / 60_000), weeks: st.weeks, purpose: st.purpose || null });
          changed();
          fill(result, h('div', { class: 'cal-series-result' },
            h('div', { class: 'strong' }, `${out.booked.length} sessions booked`),
            out.skipped.length ? [h('p', { class: 'muted' }, `Skipped ${out.skipped.length}:`), h('ul', { class: 'cal-skips' }, out.skipped.map(s => h('li', null,
              h('span', null, `${shortDay(londonParts(s.start).day)}: ${s.reason}`),
              button('Find another time', () => openFinder({ client: c || { id: st.clientId, name: 'Client' }, from: londonParts(s.start).day, to: addDays(londonParts(s.start).day, 6) }), { small: true }))))] : h('p', { class: 'muted' }, 'Every week was free.')));
          toast(`Booked ${out.booked.length} weekly sessions${out.skipped.length ? `, ${out.skipped.length} skipped` : ''}`);
          onDone?.(londonParts(st.chosen.start).day);
          if (!out.skipped.length) close();
        } else {
          if (!(await bookOne({ clientId: st.clientId, kind: st.chosen.kind, typeId: st.chosen.typeId, start: st.chosen.start, purpose: st.purpose || null }))) return;
          toast(`Booked ${firstName(c?.name)} · ${whenOf(st.chosen.start)}`);
          changed(); onDone?.(londonParts(st.chosen.start).day); close();
        }
      });
    }
    fill(slotBox, skeleton('lines', { rows: 2 }));
    sessionTypes().catch(() => []).then(list => { types = list.filter(t => t.active); st.typeId = (bookable(types)[0] ?? types[0])?.id ?? null; return time || inGroup() ? null : firstFree(); })
      .then(drawHead).then(() => (inGroup() ? drawGroup() : loadSlots()));
    return h('div', { class: 'cal-foot' }, note, confirm);
  }, { className: 'cal-panel', guard: true });
}

// MARK: - Hold time

/** openHold({start, end, kind, title, leadId}): a coach-only block (consult, trial or admin). */
export function openHold({ start = null, end = null, kind = 'admin', title = '', leadId = null, onDone = null } = {}) {
  const today = todayLondon();
  const p = start ? londonParts(start) : { day: today, time: '12:00' };
  const st = { kind, title, day: p.day, time: p.time, minutes: start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 60_000) : 60 };
  slideOver('Hold time', (body, close) => {
    const status = h('div');
    const titleIn = h('input', { value: st.title, maxlength: '80', placeholder: HOLD_WORD[st.kind], oninput: e => { st.title = e.target.value; } });
    const draw = () => fill(body,
      field('Kind', segmentedNav([['consult', 'Consult'], ['trial', 'Trial'], ['admin', 'Admin']], st.kind, v => { st.kind = v; titleIn.placeholder = v === 'admin' ? 'Programming time' : HOLD_WORD[v]; }, { label: 'Kind' })),
      field('Title', titleIn, 'Shown to you only. The calendar feed says “Consult” or “Trial”, never a name.'),
      h('div', { class: 'grid2' },
        field('Day', h('input', { type: 'date', value: st.day, min: today, onchange: e => { st.day = e.target.value; } })),
        field('Starts', h('input', { type: 'time', value: st.time, step: '900', onchange: e => { st.time = e.target.value; } }))),
      field('Length', h('select', { onchange: e => { st.minutes = Number(e.target.value); } },
        [[15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours']].map(([v, l]) => h('option', { value: String(v), selected: v === st.minutes }, l)))),
      h('p', { class: 'muted' }, 'Clients can’t book over it. It shows on your calendar and in your diary.'),
      status);
    draw();
    const save = h('button', { type: 'button', class: 'btn primary', onclick: () => busy(save, status, async () => {
      if (!st.day || !st.time) throw new Error('Choose when it starts.');
      const s = londonIso(st.day, st.time);
      await api('POST', '/api/calendar/holds', { kind: st.kind, title: st.title.trim() || undefined, start: s, end: new Date(Date.parse(s) + st.minutes * 60_000).toISOString(), leadId });
      toast(`Held ${whenOf(s)}`); changed(); onDone?.(); close();
    }) }, 'Hold this time');
    return h('div', { class: 'cal-foot' }, button('Find a free time', () => { close(); openFinder({ hold: { kind: st.kind, title: st.title, leadId } }); }), save);
  }, { className: 'cal-panel', guard: true });
}

// MARK: - Reschedule (F21)

/** Confirm a move, with an optional message to the client. Resolves true when moved. */
export function confirmMove(b, start, { reason = null } = {}) {
  const end = new Date(Date.parse(start) + (Date.parse(b.end) - Date.parse(b.start))).toISOString();
  const first = firstName(b.client?.name || '');
  return sheet('Move this session?', (body, close) => {
    const msg = h('textarea', { rows: '3', maxlength: '2000', placeholder: 'Optional message' });
    msg.value = b.client ? `Hi ${first}, I’ve moved our session to ${whenOf(start).replace(' · ', ' at ')}. Shout if that doesn’t work.` : '';
    const status = h('div');
    fill(body,
      h('div', { class: 'cal-move' },
        h('div', { class: 'cal-move-from' }, h('div', null, 'From'), h('div', { class: 'cal-move-at' }, whenOf(b.start).replace(' · ', ', '))),
        h('div', { class: 'cal-move-to' }, h('div', null, 'To'), h('div', { class: 'cal-move-at' }, `${shortDay(londonParts(start).day)}, ${londonParts(start).time}`))),
      reason ? h('p', { class: 'cal-warn' }, icon('warning', 20), `Watch out: ${reason}.`) : null,
      b.client ? field(`Message to ${first}`, msg, 'Sent from you when the move is saved. Leave it empty to only notify the app.') : null,
      status);
    const ok = h('button', { type: 'button', class: 'btn primary', onclick: () => busy(ok, status, async () => {
      await api('POST', `/api/bookings/${enc(b.id)}/reschedule`, { start, message: msg.value.trim() || null });
      toast(`Moved to ${whenOf(start)}`); changed(); close(true);
    }) }, 'Move it');
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), ok);
  }).then(v => v === true);
}

/** Move a session by picking a day and time (the keyboard way to drag). */
export function moveSheet(b) {
  const p = londonParts(b.start);
  return sheet('Move to…', (body, close) => {
    const day = h('input', { type: 'date', value: p.day, min: todayLondon() });
    const time = h('input', { type: 'time', value: p.time, step: '900' });
    fill(body, h('div', { class: 'grid2' }, field('Day', day), field('Starts', time)), h('p', { class: 'muted' }, 'On a bigger screen you can also drag it on the calendar.'));
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), button('Next', async () => {
      if (!day.value || !time.value) return;
      close(false);
      await confirmMove(b, londonIso(day.value, time.value));
    }, { kind: 'primary' }));
  });
}

// MARK: - Conflicts (F20)

export function openConflicts() {
  slideOver('Calendar clashes', (body, close) => {
    body.append(skeleton('card', { rows: 2 }), skeleton('card', { rows: 2 }));
    const from = todayLondon();
    const load = async () => {
      try {
        const { conflicts, ignored } = await api('GET', `/api/calendar/conflicts?${q({ from, to: addDays(from, 41) })}`);
        draw(conflicts, ignored);
      } catch (err) { fill(body, failed(err, load)); }
    };
    function draw(list, ignored) {
      if (!list.length) { fill(body, emptyHero({ title: 'No clashes', line: `Nothing overlaps in the next six weeks${ignored.length ? ` (${ignored.length} ignored)` : ''}.` })); return; }
      fill(body, h('p', { class: 'muted m0' }, `${list.length} in the next six weeks. Fix or ignore each one. Your clients never see them.`),
        h('ol', { class: 'cal-conflicts' }, list.map(c => {
          const status = h('div');
          const bookingSide = [c.a, c.b].find(x => x.type === 'booking');
          const fixes = [];
          if (bookingSide) {
            fixes.push(button('Move it', async () => {
              const b = await findBookingNear(bookingSide.id, bookingSide.start);
              if (!b) { toast('That session has gone.', { error: true }); load(); return; }
              close();
              if (b.client && b.kind !== 'group') openFinder({ client: b.client, from: londonParts(b.start).day });
              else moveSheet(b);
            }));
            fixes.push(button('Cancel session', async e => {
              if (!(await confirmBox('Cancel this session?', { ok: 'Cancel it', danger: true, detail: 'The client is told. As the coach, the credit comes back.' }))) return;
              await busy(e.target, status, async () => { await api('DELETE', `/api/bookings/${enc(bookingSide.id)}`); toast('Cancelled'); changed(); load(); });
            }));
          }
          if (c.kind === 'timeOff') fixes.push(button('Edit time off', () => { close(); go('/account/calendars'); }));
          fixes.push(button('Ignore this clash', async e => {
            await busy(e.target, status, async () => {
              await api('POST', '/api/calendar/conflicts/ignore', { key: c.key });
              toast('Clash ignored. It stays hidden while both sides are unchanged.');
              changed(); load();
            });
          }, { kind: 'text' }));
          const b = c.b;
          return h('li', { class: `cal-conflict sev-${c.severity}` },
            h('div', { class: 'cal-conflict-top' }, severityPill(c.severity), h('span', null, whenOf(c.a.start).replace(' · ', ', '))),
            h('p', { class: 'cal-conflict-text' }, conflictWords(c)),
            b.type === 'external' ? h('p', { class: 'muted m0' }, `From your ${b.label || 'connected'} calendar${b.allDay ? ', all day' : ''}`) : null,
            h('div', { class: 'cal-conflict-fixes' }, fixes), status);
        })));
    }
    load();
  }, { className: 'cal-panel', deepLink: 'conflicts:open' });
}
registerPanel('conflicts', () => { queueMicrotask(() => openConflicts()); return null; });

/** "Sam Carter 1:1 Tue 07:00 overlaps *Dentist* (Google)": the other side in heavier type. */
function conflictWords(c) {
  const b = c.b;
  const i = b.title ? c.text.lastIndexOf(b.title) : -1;
  if (i < 0) return c.text;
  return [c.text.slice(0, i), h('b', null, b.title), c.text.slice(i + b.title.length)];
}

/** Find one booking by id around a hint day (there is no GET by id). */
export async function findBookingNear(id, iso) {
  const day = iso ? londonParts(iso).day : todayLondon();
  for (const [from, to] of [[addDays(day, -1), addDays(day, 1)], [addDays(todayLondon(), -60), addDays(todayLondon(), 30)], [addDays(todayLondon(), 31), addDays(todayLondon(), 120)]]) {
    const { bookings } = await api('GET', `/api/bookings?${q({ from, to })}`);
    const hit = bookings.find(b => b.id === id);
    if (hit) return hit;
  }
  return null;
}

// MARK: - Availability and rules (F20, F21): weekly hours, buffers, limits, the cancellation policy

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The whole availability form into `box`; resolves when loaded. `onSaved` after a save. */
export async function availabilityForm(box, { onSaved = null, compact = false } = {}) {
  fill(box, skeleton('card', { rows: 4 }));
  let rules, p, types;
  try {
    const [a, b, all] = await Promise.all([api('GET', '/api/availability'), api('GET', '/api/calendar/prefs'), sessionTypes()]);
    types = all.filter(t => t.kind !== 'group');
    rules = a.rules.map(r => ({ ...r })).sort((x, y) => x.weekday - y.weekday || x.start.localeCompare(y.start));
    p = { ...b.prefs };
  } catch (err) { fill(box, failed(err, () => availabilityForm(box, { onSaved, compact }))); return; }
  const status = h('div');
  const list = h('div', { class: 'cal-rules' });
  const typeOf = r => types.find(t => t.id === (r.typeId ?? r.kind));
  const own = t => rules.filter(r => typeOf(r) === t);
  /** "Mon to Fri 07:00 to 19:00, Sat 08:00 to 12:00": the days that share the same times, together. */
  const hoursWords = t => {
    const by = new Map();
    for (const r of own(t)) { const at = `${r.start} to ${r.end}`; by.set(at, [...(by.get(at) ?? []), r]); }
    return [...by].map(([at, rs]) => `${daysWords(rs)} ${at}`).join(', ') || 'No hours yet';
  };
  // Each session on one line that says when it can be booked and opens to change it; one that is switched off is last.
  const shown = [...types.filter(t => t.active), ...types.filter(t => !t.active && own(t).length)], opened = new Set(shown.length === 1 ? [shown[0].id] : []);
  const drawRules = (focus = null) => {
    fill(list, shown.length ? shown.map(t => {
      const open = opened.has(t.id), mine = own(t);
      return h('section', { class: `cal-hrs${open ? ' open' : ''}`, 'data-type': t.id },
        h('button', { type: 'button', class: 'cal-hrs-head', 'aria-expanded': String(open), onclick: () => { if (open) opened.delete(t.id); else opened.add(t.id); drawRules([t.id, '.cal-hrs-head']); } },
          h('span', { class: 'grow' }, h('span', { class: 'ui-name' }, t.name), h('span', { class: 'cal-hrs-when' }, `${t.active ? '' : 'Switched off. '}${hoursWords(t)}`)), icon('expand_more', 20)),
        open ? h('div', { class: 'cal-hrs-in' }, mine.map(ruleRow), h('div', { class: 'cal-hrs-do' },
          h('button', { type: 'button', class: 'btn small', onclick: () => {
            const last = mine.at(-1);
            rules.push({ weekday: Math.min((last?.weekday ?? 0) + 1, 7), start: last?.start ?? '07:00', end: last?.end ?? '19:00', kind: t.kind, typeId: t.id, slotMinutes: last?.slotMinutes ?? t.minutes, location: last?.location ?? t.place });
            drawRules([t.id, '.cal-rule:last-of-type select']);
          } }, icon('add', 18), mine.length ? 'Add a day' : 'Add hours'),
          mine.length ? null : types.filter(x => x !== t && x.active && own(x).length).slice(0, 2).map(x => h('button', { type: 'button', class: 'btn small', onclick: () => {
            rules.push(...own(x).filter(r => minutesOf(r.end) - minutesOf(r.start) >= t.minutes).map(r => ({ weekday: r.weekday, start: r.start, end: r.end, kind: t.kind, typeId: t.id, slotMinutes: t.minutes, location: t.place })));
            drawRules([t.id, '.cal-rule select']);
          } }, `Same as ${x.name}`)))) : null);
    }) : h('p', { class: 'muted' }, 'Add a session type first. Then say when it can be booked.'));
    if (focus) list.querySelector(`[data-type="${CSS.escape(focus[0])}"] ${focus[1]}`)?.focus();
  };
  const ruleRow = r => {
    const set = key => e => { r[key] = e.target.value; };
    return h('div', { class: 'cal-rule' },
      h('select', { 'aria-label': 'Day', onchange: e => { r.weekday = Number(e.target.value); } }, WEEKDAYS.map((w, i) => h('option', { value: String(i + 1), selected: r.weekday === i + 1 }, w))),
      h('input', { type: 'time', step: '300', value: r.start, 'aria-label': 'Start', onchange: set('start') }),
      h('span', { class: 'faint', 'aria-hidden': 'true' }, '–'),
      h('input', { type: 'time', step: '300', value: r.end, 'aria-label': 'End', onchange: set('end') }),
      h('label', { class: 'cal-rule-len' }, num(r.slotMinutes, { min: '15', max: '240', step: '5', 'aria-label': 'How long each one is, in minutes', oninput: e => { r.slotMinutes = Number(e.target.value); } }), h('span', { class: 'muted' }, 'min')),
      h('input', { value: r.location ?? '', maxlength: '80', placeholder: r.kind === 'video' ? 'Video call' : 'Where', 'aria-label': 'Where', oninput: set('location') }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove these hours', onclick: () => { rules.splice(rules.indexOf(r), 1); drawRules([typeOf(r).id, '.cal-hrs-do .btn']); } }, icon('delete', 20)));
  };
  drawRules();
  const n = (key, label, hint, { min = 0, max = 60, unit = 'min', nullable = false } = {}) => field(label, h('span', { class: 'cal-num' },
    num(p[key], { min: String(min), max: String(max), placeholder: nullable ? 'No limit' : '0', oninput: e => { p[key] = e.target.value === '' && nullable ? null : Number(e.target.value); } }), h('span', { class: 'muted' }, unit)), hint);
  const fee = key => moneyInput({ value: p[key], label: key === 'cancelFeePence' ? 'Late-cancel fee' : 'No-show fee', onChange: v => { p[key] = v ?? 0; } });
  const save = h('button', { type: 'button', class: 'btn primary', onclick: () => busy(save, status, async () => {
    const clean = rules.map(r => ({ ...r, slotMinutes: Number(r.slotMinutes), location: r.location || '' }));
    await api('PUT', '/api/availability', { rules: clean });
    const body = Object.fromEntries(['bufferBefore', 'bufferAfter', 'minNoticeHours', 'maxPerDay', 'travelGap', 'cancelNoticeHours', 'cancelFeePence', 'noShowFeePence']
      .map(k => [k, p[k] === null || p[k] === '' ? (k === 'maxPerDay' ? null : 0) : Number(p[k])]));
    body.cancelForfeitCredit = !!p.cancelForfeitCredit;
    const out = await api('PUT', '/api/calendar/prefs', body);
    p = { ...out.prefs };
    toast('Hours saved'); changed(); onSaved?.();
  }) }, 'Save your hours');
  fill(box,
    h('section', { class: 'cal-set' },
      h('header', null, h('h3', null, 'Weekly hours'), h('p', { class: 'muted' }, shown.length > 1 ? 'When clients can book each kind of session. Press one to change it. What is already booked stays.' : 'When clients can book. What is already booked stays.')),
      list),
    h('section', { class: 'cal-set' },
      h('header', null, h('h3', null, 'Room and limits'), h('p', { class: 'muted' }, p.configured ? 'Room between sessions, and how late clients can book.' : 'Not set yet. Nothing is applied until you save. Ten minutes around a session and 12 hours’ notice is a good start.')),
      h('div', { class: compact ? 'grid2' : 'grid3' },
        n('bufferBefore', 'Free time before', 'Kept clear before each session.'),
        n('bufferAfter', 'Free time after', 'Kept clear after each session.'),
        n('travelGap', 'Travel gap', 'In person after a video call.', { max: 120 }),
        n('minNoticeHours', 'Minimum notice', 'Clients can’t book sooner.', { max: 168, unit: 'hours' }),
        n('maxPerDay', 'Most sessions a day', 'Empty for no limit.', { min: 1, max: 20, unit: 'a day', nullable: true }))),
    h('section', { class: 'cal-set' },
      h('header', null, h('h3', null, 'Cancellation policy'), h('p', { class: 'muted' }, 'Shown to clients when they book. Fees only ever make a draft invoice line for you to confirm.')),
      h('div', { class: compact ? 'grid2' : 'grid3' },
        n('cancelNoticeHours', 'Notice to cancel', 'Later than this is a late cancel.', { max: 168, unit: 'hours' }),
        field('Late-cancel fee', fee('cancelFeePence')),
        field('No-show fee', fee('noShowFeePence'))),
      switchRow('Late cancels use up the session credit', !!p.cancelForfeitCredit, on => { p.cancelForfeitCredit = on; }, { detail: 'Off: a late cancel still gives the credit back.' })),
    status,
    h('div', { class: 'cal-set-foot' }, save));
}

/** The availability form in a wide slide-over (from /schedule). */
export function openAvailability({ onSaved = null } = {}) {
  slideOver('Your hours', body => { availabilityForm(body, { compact: true, onSaved }); }, { wide: true, className: 'cal-panel' });
}

registerSettingsSection({ id: 'availability', label: 'Your hours', icon: 'schedule', order: 31, render: box => availabilityForm(box) });

// MARK: - Settings › Calendars (F20)

registerSettingsSection({ id: 'calendars', label: 'Calendars', icon: 'calendar_month', order: 30, render: calendarsSection });

async function calendarsSection(box) {
  const sources = h('div', { class: 'cal-sources' });
  const connect = h('div');
  const off = h('div');
  box.append(
    h('p', null, 'Your personal calendar’s busy time blocks out the slots clients can book, and the desk warns you about clashes. Only “busy” is kept unless you ask for titles.'),
    h('section', { class: 'cal-set' }, h('header', null, h('h3', null, 'Connected')), sources),
    h('section', { class: 'cal-set' }, h('header', null, h('h3', null, 'Connect a calendar')), connect),
    h('section', { class: 'cal-set' }, h('header', null, h('h3', null, 'Time off'), h('p', { class: 'muted' }, 'Holidays and days away. Nobody can book inside them.')), off));
  drawConnect(connect, () => loadSources());
  const loadSources = async () => {
    fill(sources, skeleton('table', { rows: 2 }));
    try {
      const out = await api('GET', '/api/calendar/sources');
      fill(sources, out.sources.length ? out.sources.map(s => sourceRow(s, loadSources)) : h('p', { class: 'small faint' }, 'None yet. Connect Google, Outlook or Apple below.'));
    } catch (err) { fill(sources, failed(err, loadSources)); }
  };
  loadSources();
  timeOffBlock(off);
}

function sourceRow(s, reload) {
  const status = h('div');
  const state = !s.active ? ['Paused', 'data'] : !s.ok ? ['Not syncing', 'urgent'] : s.lastError ? ['Synced with a warning', 'attention'] : ['Synced', 'ok'];
  const more = h('button', { type: 'button', class: 'icon-btn', 'aria-label': `More for ${s.label}`, onclick: e => menu(e.currentTarget, [
    { label: s.showTitles ? 'Hide event titles' : 'Show event titles to me', icon: s.showTitles ? 'visibility_off' : 'visibility', onclick: () => patch({ showTitles: !s.showTitles }) },
    { label: s.active ? 'Pause' : 'Resume', icon: s.active ? 'pause' : 'play_arrow', onclick: () => patch({ active: !s.active }) },
    'sep',
    ...COLORS.map(c => ({ label: `Colour: ${COLOR_NAME[c]}`, icon: c === s.color ? 'check' : null, onclick: () => patch({ color: c }) })),
    'sep',
    { label: 'Remove', icon: 'link_off', danger: true, onclick: async () => {
      if (!(await confirmBox(`Remove ${s.label}?`, { ok: 'Remove', danger: true, detail: 'Its busy time stops blocking your slots. The address is deleted.' }))) return;
      await busy(null, status, async () => { await api('DELETE', `/api/calendar/sources/${enc(s.id)}`); toast('Calendar removed'); changed(); reload(); });
    } },
  ], { label: s.label }) }, icon('more_horiz', 20));
  const patch = body => busy(null, status, async () => { await api('PATCH', `/api/calendar/sources/${enc(s.id)}`, body); changed(); reload(); });
  // The demo's calendars are simulated: nothing to fetch, so no button that can only fail.
  const sync = deskState.me?.isDemo ? null : h('button', { type: 'button', class: 'btn', onclick: () => busy(sync, status, async () => { await api('POST', `/api/calendar/sources/${enc(s.id)}/sync`); toast('Synced'); changed(); reload(); }) }, 'Sync now');
  return h('div', { class: 'cal-source' },
    colorSwatch(s.color, { class: 'cal-swatch big' }),
    h('div', { class: 'grow' },
      h('div', { class: 'cal-source-name' }, s.label, s.showTitles ? h('span', { class: 'cal-tag' }, 'You see titles') : h('span', { class: 'cal-tag' }, 'Busy only')),
      h('div', { class: 'cal-source-url' }, s.urlHint),
      h('div', { class: 'cal-source-state' }, pill(state[0], state[1]),
        h('span', { class: 'muted' }, [s.lastSyncedAt ? `Last synced ${fmtRelative(s.lastSyncedAt)}` : 'Never synced', `${s.eventCount} events`].join(', '))),
      s.lastError ? h('div', { class: 'muted cal-source-err' }, s.lastError) : null,
      status),
    sync, more);
}

function drawConnect(box, onAdded) {
  if (deskState.me?.isDemo) {
    fill(box, h('div', { class: 'cal-demo-note' }, h('p', { class: 'm0' }, 'Demo: these calendars are simulated. Sign in as a real coach to connect Google, Outlook or Apple.')));
    return;
  }
  let provider = PROVIDERS[0];
  const st = { label: '', url: '', color: 'chart-4', showTitles: false };
  const status = h('div');
  const steps = h('ol', { class: 'cal-steps' });
  const swatches = h('div', { class: 'cal-colors', role: 'radiogroup', 'aria-label': 'Colour' });
  const drawSwatches = () => fill(swatches, COLORS.map(c => h('button', { type: 'button', role: 'radio', class: 'cal-color' + (c === st.color ? ' on' : ''), 'aria-checked': String(c === st.color), 'aria-label': COLOR_NAME[c], title: COLOR_NAME[c], onclick: () => { st.color = c; drawSwatches(); } }, colorSwatch(c))));
  const drawSteps = () => fill(steps, provider.steps.map(s => h('li', null, s)));
  const label = h('input', { maxlength: '60', placeholder: 'Personal', oninput: e => { st.label = e.target.value; } });
  const url = h('input', { type: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://… or webcal://…', oninput: e => { st.url = e.target.value; } });
  const add = h('button', { type: 'button', class: 'btn primary', onclick: () => busy(add, status, async () => {
    if (!st.url.trim()) throw wrong('Paste the secret iCal address first.', url);
    await api('POST', '/api/calendar/sources', { label: st.label.trim() || provider.name, url: st.url.trim(), color: st.color, showTitles: st.showTitles });
    url.value = ''; st.url = ''; label.value = ''; st.label = '';
    toast('Calendar connected'); changed(); onAdded();
  }) }, 'Connect');
  drawSteps(); drawSwatches();
  fill(box,
    h('div', { class: 'cal-providers' }, segmentedNav(PROVIDERS.map(p => [p.id, p.name]), provider.id, v => { provider = PROVIDERS.find(p => p.id === v); label.placeholder = `${provider.name} calendar`; drawSteps(); }, { label: 'Provider' })),
    h('div', { class: 'cal-connect' },
      h('div', { class: 'cal-connect-help' }, h('h3', null, 'Where to find it'), steps,
        h('p', { class: 'muted' }, 'The address is a secret. It is stored encrypted, never shown again, and only ever read from here.')),
      h('div', { class: 'cal-connect-form' },
        field('Secret iCal address', url),
        h('div', { class: 'grid2' }, field('Name', label), field('Colour', swatches)),
        switchRow('Show event titles to me', st.showTitles, on => { st.showTitles = on; }, { detail: 'Off: only “Busy” is stored.' }),
        status, h('div', { class: 'cal-set-foot' }, add))));
}

async function timeOffBlock(box) {
  const status = h('div');
  const list = h('div', { class: 'cal-off-list' });
  const today = todayLondon();
  const st = { from: addDays(today, 7), to: addDays(today, 11), reason: '' };
  const load = async () => {
    try {
      const { items } = await api('GET', '/api/calendar/time-off');
      const ahead = items.filter(t => t.endDay >= today);
      fill(list, ahead.length ? ahead.map(t => h('div', { class: 'cal-off' },
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, t.reason || 'Time off'),
          h('div', { class: 'muted' }, t.allDay ? (t.startDay === t.endDay ? longDay(t.startDay) : `${shortDay(t.startDay)} – ${shortDay(t.endDay)}`) : `${whenOf(t.start)}–${londonParts(t.end).time}`)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${t.reason || 'time off'}`, onclick: () => busy(null, status, async () => {
          await api('DELETE', `/api/calendar/time-off/${enc(t.id)}`); toast('Time off removed'); changed(); load();
        }) }, icon('delete', 20)))) : h('p', { class: 'muted' }, 'No time off booked.'));
    } catch (err) { fill(list, failed(err, load)); }
  };
  const add = h('button', { type: 'button', class: 'btn', onclick: () => busy(add, status, async () => {
    const out = await api('POST', '/api/calendar/time-off', { start: st.from, end: st.to, reason: st.reason.trim(), allDay: true });
    toast('Time off added'); changed(); load();
    if (out.conflicts.length) fill(status, h('div', { class: 'cal-warn' }, icon('warning', 20), `${out.conflicts.length} session${out.conflicts.length === 1 ? ' is' : 's are'} inside it: ${out.conflicts.slice(0, 3).map(c => `${c.title} ${whenOf(c.start)}`).join(', ')}.`, ' ', h('a', { href: '#/schedule?panel=conflicts:open' }, 'See clashes')));
  }) }, 'Add time off');
  const year = Number(today.slice(0, 4));
  const bank = h('button', { type: 'button', class: 'btn', onclick: () => busy(bank, status, async () => {
    const out = await api('POST', '/api/calendar/time-off/bank-holidays', { years: [year, year + 1] });
    toast(out.added ? `Added ${out.added} bank holidays` : 'Bank holidays already there'); changed(); load();
  }) }, `Add bank holidays, ${year} and ${year + 1}`);
  fill(box, list,
    h('div', { class: 'cal-off-form' },
      field('From', h('input', { type: 'date', value: st.from, min: today, onchange: e => { st.from = e.target.value; } })),
      field('To', h('input', { type: 'date', value: st.to, min: today, onchange: e => { st.to = e.target.value; } })),
      field('Reason', h('input', { maxlength: '80', placeholder: 'Holiday', oninput: e => { st.reason = e.target.value; } })),
      h('div', { class: 'cal-off-actions' }, add)),
    h('div', { class: 'row' }, bank), status);
  load();
}

// MARK: - Today widgets: conflicts (s) and the week ahead

registerWidget({
  id: 'conflicts', title: 'Clashes', icon: 'event_busy', size: 's', order: 45,
  render: async body => {
    const from = todayLondon();
    const { conflicts } = await api('GET', `/api/calendar/conflicts?${q({ from, to: addDays(from, 13) })}`);
    const high = conflicts.filter(c => c.severity === 'high').length;
    addTo(body,
      h('div', { class: 'cal-w-num' }, h('span', { class: 't-number' }, String(conflicts.length)), h('span', { class: 'muted' }, conflicts.length === 1 ? 'clash, next 2 weeks' : 'clashes, next 2 weeks')),
      conflicts.length ? h('ul', { class: 'cal-w-list' }, conflicts.slice(0, 2).map(c => h('li', null, severityPill(c.severity), h('span', { class: 'clamp2' }, c.text))))
        : h('p', { class: 'muted' }, 'Nothing overlaps.'),
      conflicts.length ? h('button', { type: 'button', class: 'btn small', onclick: () => openConflicts() }, high ? `Fix ${high} now` : 'Review') : null);
  },
});

// Remember the last Calendar view between visits (per browser and on the server).
export const viewPref = { get: () => deskPrefs.peek('desk.schedule.view', 'week'), set: v => deskPrefs.set('desk.schedule.view', v).catch(() => {}) };

