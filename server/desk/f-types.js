/*
 * Session types: the coach's own list of what they do (its page under
 * Calendar, one short sheet each) and the small pieces every other screen
 * shares: a name short enough for the grid, a colour edge, and a picker.
 *
 *   #/schedule/types
 *
 * Which types a pack or a plan is good for is `typesPick` in f-billing-common.js.
 */
import { api, busy, button, confirmBox, failed, field, fill, go, h, icon, pill, registerCommand, switchRow, toast, wrong } from './core.js';
import { moneyInput, segmentedNav, skeleton, slideOver } from './ui.js';
import { typeWord } from './f-calendar-lib.js';

const MOST = 20, MOST_RULES = 140; // what the server keeps
const HOW = [['inperson', 'In person'], ['video', 'By video'], ['group', 'In a group']];
const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const enc = encodeURIComponent;
const changed = () => window.dispatchEvent(new CustomEvent('jk:calendar-changed'));

let known = [];
/** The coach's session types, in their order; a deleted one is not in it. */
export const sessionTypes = async () => (known = (await api('GET', '/api/session-types')).types);

/** A type's name where there is little room: "1:1", "Video" and "Class" for the first three, else the coach's own. */
export const typeShort = t => typeWord({ kind: t.kind, typeName: t.name });
/** The ones a client can be booked on at one of the coach's times. A group is put in the calendar instead, and joined. */
export const bookable = types => types.filter(t => t.active && t.kind !== 'group');
const plainKind = kind => (kind === 'video' || kind === 'group' ? kind : 'inperson');

/**
 * The colour edge of a session, a slot or a type: the first three keep the kind's own; the coach's others get a shade
 * or a second line of it, so two in-person ones differ. Always beside its name: colour alone says nothing.
 */
export function typeTone(b) {
  const kind = plainKind(b.kind), id = b.typeId ?? b.id;
  const n = known.filter(t => !t.standard && plainKind(t.kind) === kind).findIndex(t => t.id === id);
  return `k-${kind}${n < 0 ? '' : ` ty-${(n % 3) + 1}`}`;
}

/** Choose one: buttons for a few with short names, a list for more. */
export function typePick(types, value, onPick, { any = null, label = 'Session' } = {}) {
  const opts = [...(any ? [['', any]] : []), ...types.map(t => [t.id, any || types.length > 2 ? typeShort(t) : t.name])];
  if (opts.length <= 4 && opts.reduce((n, [, l]) => n + l.length, 0) <= 26) return segmentedNav(opts, value ?? '', v => onPick(v || null), { label });
  return h('select', { 'aria-label': label, onchange: e => onPick(e.target.value || null) }, opts.map(([v]) => h('option', { value: v, selected: v === (value ?? '') }, v ? types.find(t => t.id === v).name : any)));
}

/** "1 hour", "45 minutes", "1 hour 15 minutes" */
export function lengthWords(m) {
  const hours = Math.floor(m / 60), rest = m % 60;
  return [hours ? `${hours} hour${hours === 1 ? '' : 's'}` : null, rest ? `${rest} minutes` : null].filter(Boolean).join(' ');
}
const LENGTHS = [15, 20, 30, 40, 45, 50, 60, 75, 90, 105, 120, 150, 180, 240];
export const lengthPick = (value, onPick, label = 'Length') => h('select', { 'aria-label': label, onchange: e => onPick(Number(e.target.value)) },
  [...new Set([...LENGTHS, value])].sort((a, b) => a - b).map(m => h('option', { value: String(m), selected: m === value }, lengthWords(m))));

/** The days a type can be booked, short: "Mon to Fri", "Tue and Sat". */
export function daysWords(rules) {
  const days = [...new Set(rules.map(r => r.weekday))].sort((a, b) => a - b);
  if (days.length > 2 && days.at(-1) - days[0] === days.length - 1) return days.length === 7 ? 'Every day' : `${DAY[days[0] - 1]} to ${DAY[days.at(-1) - 1]}`;
  const names = days.map(d => DAY[d - 1]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
}

// MARK: - The list

/** The list itself, into the calendar's stage. `onHours` opens the bookable times. */
export async function typesPage(box, view, { onHours }) {
  fill(box, h('div', { class: 'ty-list' }, skeleton('table', { rows: 4 })));
  const status = h('div', { role: 'status' });
  const load = async () => {
    try {
      const [types, { rules }] = await Promise.all([sessionTypes(), api('GET', '/api/availability')]);
      if (view.fresh()) draw(types, rules);
    } catch (err) { if (view.fresh()) fill(box, failed(err, load)); }
  };
  function draw(types, rules, focus = null) {
    const rulesOf = t => rules.filter(r => (r.typeId ?? r.kind) === t.id);
    const edit = t => typeSheet(t, { types, rules });
    const shift = (t, by) => busy(null, status, async () => {
      const ids = types.map(x => x.id), at = ids.indexOf(t.id);
      ids.splice(at + by, 0, ...ids.splice(at, 1));
      const out = await api('PUT', '/api/coach/session-types/order', { ids });
      known = out.types;
      draw(out.types, rules, [t.id, by]);
    });
    const row = (t, i) => {
      const own = rulesOf(t), arrow = (by, glyph, word, off) => h('button', { type: 'button', class: 'ui-icon-btn small', 'data-move': `${t.id}${by}`, 'aria-label': `Move ${t.name} ${word}`, disabled: off, onclick: () => shift(t, by) }, icon(glyph, 20));
      const when = !t.active ? null : t.kind === 'group' ? 'You put each one in the calendar with Book' : own.length ? `Bookable ${daysWords(own)}` : null;
      return h('li', { class: `ty-row ${typeTone(t)}${t.active ? '' : ' off'}` },
        h('button', { type: 'button', class: 'ty-main', 'aria-label': `Edit ${t.name}`, onclick: () => edit(t) },
          h('span', { class: 'ty-bar', 'aria-hidden': 'true' }),
          h('span', { class: 'ty-words' }, h('span', { class: 'ui-name' }, t.name),
            h('span', { class: 'ty-detail' }, [lengthWords(t.minutes), t.kindLabel.toLowerCase(), t.place || null].filter(Boolean).join(', ')),
            when ? h('span', { class: 'ty-detail' }, when) : null),
          t.priceText ? h('span', { class: 'ty-price' }, t.priceText) : null,
          !t.active ? pill('Off', 'data') : t.kind !== 'group' && !own.length ? pill('No hours yet', 'attention') : null),
        h('span', { class: 'ty-move' }, arrow(-1, 'arrow_upward', 'up', i === 0), arrow(1, 'arrow_downward', 'down', i === types.length - 1)));
    };
    const noHours = types.some(t => t.active && t.kind !== 'group' && !rulesOf(t).length);
    fill(box, h('ul', { class: 'ty-list' }, types.map(row)),
      types.length < MOST ? h('button', { type: 'button', class: 'add-row ty-add', onclick: () => edit(null) }, icon('add', 20), 'Add a session type') : h('p', { class: 'muted' }, `${MOST} is the most there can be.`),
      status,
      h('div', { class: 'ty-foot' }, h('p', { class: 'muted m0' }, noHours ? 'One with no hours can’t be booked yet. Give it some under Your hours.' : 'The days and times each one can be booked are under Your hours.'), button('Your hours', onHours)));
    // Stay on the arrow that was pressed, or its partner once this one is at the end.
    if (focus) { const at = by => box.querySelector(`[data-move="${CSS.escape(`${focus[0]}${by}`)}"]:not(:disabled)`); (at(focus[1]) ?? at(-focus[1]))?.focus(); }
  }
  await load();
  return load;
}

// MARK: - One type

/** The bookable times a new type starts with: `from`'s, at this one's length and place, without a window too short for it. */
const hoursLike = (rules, from, t) => rules.filter(r => r.typeId === from && mins(r.end) - mins(r.start) >= t.minutes)
  .map(r => ({ weekday: r.weekday, start: r.start, end: r.end, typeId: t.id, slotMinutes: t.minutes, location: t.place }));
const mins = clock => { const [hh, mm] = clock.split(':').map(Number); return hh * 60 + mm; };

/** New (no `t`) or edit. `types` and `rules` as loaded; the calendar is told after a save, this page included. */
function typeSheet(t, { types, rules }) {
  const v = { name: t?.name ?? '', kind: t?.kind ?? 'inperson', minutes: t?.minutes ?? 60, place: t?.place ?? '', pricePence: t?.pricePence ?? null, description: t?.description ?? '', active: t?.active ?? true };
  const donor = types.find(x => x.active && rules.some(r => r.typeId === x.id));
  let same = !!donor;
  slideOver(t ? t.name : 'New session type', (body, close) => {
    const status = h('div', { role: 'status' });
    const name = h('input', { value: v.name, maxlength: '40', placeholder: 'Sports massage', oninput: e => { v.name = e.target.value; } });
    const price = moneyInput({ value: v.pricePence, label: 'Price', onChange: x => { v.pricePence = x; } });
    const place = field('Where', h('input', { value: v.place, maxlength: '80', placeholder: 'The gym, or their home', oninput: e => { v.place = e.target.value; } }), 'Optional. Clients see it when they book.');
    const when = h('div');
    const drawKind = () => {
      place.hidden = v.kind === 'video';
      fill(when, t || v.kind === 'group' ? (v.kind === 'group' && !t ? h('p', { class: 'muted' }, 'You put each one in the calendar with Book. Clients then join it in the app.') : null)
        : donor ? h('div', { class: 'field' }, h('label', null, 'When it can be booked'), segmentedNav([['same', `Same as ${donor.name}`], ['later', 'I’ll choose later']], same ? 'same' : 'later', x => { same = x === 'same'; }, { label: 'When it can be booked' }))
          : h('p', { class: 'muted' }, 'Add the times it can be booked under Your hours.'));
    };
    drawKind();
    fill(body,
      field('Name', name),
      // How the first three happen is what they are; a coach's own can change until someone is booked on it.
      t?.standard ? null : h('div', { class: 'field' }, h('label', null, 'How it happens'), segmentedNav(HOW, v.kind, x => { v.kind = x; drawKind(); }, { label: 'How it happens' })),
      field('Length', lengthPick(v.minutes, x => { v.minutes = x; }), t ? 'Sessions already booked keep their length.' : null),
      place, when,
      field('Price', price, 'Optional. Leave it empty if a plan or a pack pays for it.'),
      field('A line about it', h('textarea', { rows: '2', maxlength: '240', oninput: e => { v.description = e.target.value; } }, v.description), 'Optional. Clients see it when they book.'),
      t ? switchRow('Offer it', v.active, on => { v.active = on; }, { detail: 'Off: what is booked stays booked, and nobody can book a new one.' }) : null,
      status);
    const del = !t || t.standard ? null : t.canDelete ? h('button', { type: 'button', class: 'btn text danger', onclick: async () => {
      if (!(await confirmBox(`Delete ${t.name}?`, { ok: 'Delete', danger: true, detail: rules.some(r => r.typeId === t.id) ? 'Its hours go too. Nobody has ever booked it.' : 'Nobody has ever booked it.' }))) return;
      await busy(del, status, async () => { await api('DELETE', `/api/coach/session-types/${enc(t.id)}`); toast(`${t.name} deleted`); close(); changed(); });
    } }, 'Delete') : h('span', { class: 'muted ty-inuse' }, 'In use, so it can be switched off but not deleted.');
    const save = button(t ? 'Save' : 'Add it', () => busy(save, status, async () => {
      if (!v.name.trim()) throw wrong('Give it a name.', name);
      if (Number.isNaN(price.pence())) throw wrong('Put in a price in pounds, like 50 or 37.50, or leave it empty.', price);
      const send = { ...v, name: v.name.trim(), description: v.description.trim(), place: v.kind === 'video' ? '' : v.place.trim() };
      const out = t ? await api('PUT', `/api/coach/session-types/${enc(t.id)}`, send) : await api('POST', '/api/coach/session-types', send);
      known = out.types;
      let said = `${send.name} ${t ? 'saved' : 'added'}`;
      if (!t && same && donor && v.kind !== 'group') {
        // Added is added: hours that can't be copied are said, never a failed save that would add it twice.
        const more = hoursLike(rules, donor.id, { ...send, id: out.added });
        const fits = more.length && rules.length + more.length <= MOST_RULES;
        if (!fits || !(await api('PUT', '/api/availability', { rules: [...rules, ...more] }).then(() => true, () => false))) said += '. Give it some hours under Your hours';
      }
      toast(said); close(); changed();
    }), { kind: 'primary' });
    return h('div', { class: 'cal-foot' }, del ?? h('span'), save);
  }, { className: 'cal-panel', guard: true });
}

registerCommand({ id: 'calendar.types', label: 'Session types', icon: 'category', group: 'Calendar', run: () => go('/schedule/types') });
