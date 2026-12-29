/*
 * Workouts: the coach's programmes, forms and automatic steps, as on the
 * iPhone app's ProgramsView (CoachViews.swift) and AutomationViews.swift.
 *
 *   #/programs[/programs|autoflows|forms]   the three tabs
 *   #/programs/programs/<programId>         the list with that programme's editor open
 *   #/programs/autoflows/<autoflowId>       the list with those automatic steps open
 *   #/programs/forms/<requestId>            a client's answers to a form
 *
 * Editors are wide sheets (the iPhone's .sheet). A sheet with unsaved changes
 * asks before anything throws them away; the close
 * button still closes at once, as Cancel does on the iPhone.
 */
import {
  addDays, addTo, api, avatar, busy, button, clients, confirmBox, errorLine, failed, fault, field, fill, firstName,
  fmtRelative, fmtShort, go, h, icon, isSimple, link, londonParts, pill, route, setCrumbs, sheet, switchRow, toast,
  todayLondon,
} from './core.js';
import { exerciseLibrary, liftList, whenSeen } from './lift.js';
import { emptyHero, menu, pageHead, segmentedNav, skeleton, tabs } from './ui.js';

// MARK: - Local helpers

/** A text field bound to obj[key]; `onchange` runs after each keystroke. */
function textInput(obj, key, { placeholder = '', multiline = false, onchange = null, label = null } = {}) {
  const el = h(multiline ? 'textarea' : 'input', {
    placeholder, value: obj[key] ?? '', 'aria-label': label || placeholder || null, rows: multiline ? '3' : null,
    oninput: e => { obj[key] = e.target.value; onchange?.(); },
  });
  if (multiline) el.value = obj[key] ?? '';
  return el;
}

/** The iPhone's Stepper, big enough for a thumb: less, "Day 3", more. `text(value)` draws the middle. */
function stepper(text, get, set, least, max, { onchange = null, label = '' } = {}) {
  const min = typeof least === 'function' ? least : () => least;
  const value = h('span', { class: 'pg-stepper-label', 'aria-live': 'polite' });
  const minus = h('button', { type: 'button', 'aria-label': `${label} less`.trim(), 'data-step': '-1' }, '\u2212');
  const plus = h('button', { type: 'button', 'aria-label': `${label} more`.trim(), 'data-step': '1' }, '+');
  const draw = () => {
    value.textContent = text(get());
    minus.disabled = get() <= min();
    plus.disabled = get() >= max();
  };
  const bump = by => { set(Math.max(min(), Math.min(max(), get() + by))); draw(); onchange?.(by); };
  minus.addEventListener('click', () => bump(-1));
  plus.addEventListener('click', () => bump(1));
  draw();
  const wrap = h('div', { class: 'pg-stepper' }, minus, value, plus);
  wrap.redraw = draw;
  return wrap;
}

/** A labelled checkbox (the iPhone's Toggle). */
const toggle = (text, checked, onchange) => h('label', { class: 'pg-toggle' },
  h('input', { type: 'checkbox', checked, onchange: e => onchange(e.target.checked) }), h('span', null, text));

/** A small icon-only button inside an editor's row. */
const tool = (glyph, label, onclick, { disabled = false, key = null } = {}) =>
  h('button', { type: 'button', class: 'ui-icon-btn', title: label, 'aria-label': label, disabled, onclick, 'data-tool': key }, icon(glyph, 20));

/** The "..." on a slab. items: { label, onclick }. */
const more = (label, items) => h('button', { type: 'button', class: 'btn pg-more', 'aria-label': `More for ${label}`, 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, items, { label }) }, icon('more_horiz', 20));

const twoSlabs = () => h('div', { class: 'pg-grid' }, skeleton('card', { rows: 3 }), skeleton('card', { rows: 3 }));

/** Open sheets, closed when the screen goes (browser Back with a sheet open). */
const openSheets = new Set();
function closeSheets() { for (const close of [...openSheets]) close(); }
function openSheet(title, build, opts) {
  let closer = null;
  const p = sheet(title, (body, close) => {
    closer = close;
    openSheets.add(close);
    return build(body, close);
  }, opts);
  return p.finally(() => openSheets.delete(closer));
}

/** The editors' footer: error line, the main save button, and an optional delete. */
function saveFooter({ saveText, canSave, onSave, deleteText = null, onDelete = null }) {
  const status = h('div');
  const save = button(saveText, async () => { await busy(save, status, onSave); refresh(); }, { kind: 'primary' });
  const refresh = () => { save.disabled = !canSave(); };
  refresh();
  const del = onDelete ? button(deleteText, async () => {
    fill(status);
    try { await onDelete(); } catch (err) { fault(status, err); }
  }, { kind: 'danger' }) : null;
  const foot = h('div', null, status, h('div', { class: 'pg-foot-row' }, del || h('span'), save));
  foot.refresh = refresh;
  return foot;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `s${Date.now()}${Math.random().toString(36).slice(2, 8)}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const dayMonth = iso => fmtShort(londonParts(iso).day);

// MARK: - Routes

// "Autoflow" is the server's word: steps that send themselves, so the page calls them that.
const TABS = [{ id: 'programs', label: 'Programmes' }, { id: 'forms', label: 'Forms' }, { id: 'autoflows', label: 'Automatic steps' }];
const tabLabel = t => TABS.find(x => x.id === t)?.label ?? 'Programmes';
const LINES = {
  programs: 'Write a programme once, then give it to anyone with a start date.',
  forms: 'Questions you send, and the answers that come back.',
  autoflows: 'What happens by itself when someone joins, or when you start it.',
};

route('/programs/:tab?', (el, p, view) => renderScreen(el, p.tab, null, view));
route('/programs/:tab/:id', (el, p, view) => (p.tab === 'forms' ? renderResponse(el, p.id, view) : renderScreen(el, p.tab, p.id, view)));

function renderScreen(el, tabParam, openId, view) {
  view.onLeave(closeSheets);
  if (tabParam && !TABS.some(t => t.id === tabParam)) { go('/programs', { replace: true }); return; }
  const tab = tabParam || 'programs';
  setCrumbs([{ label: 'Workouts', path: '/programs' }]);
  let reload = () => {};
  const body = h('div', { class: 'pg-body' });
  const add = tab === 'programs' ? h('button', { type: 'button', class: 'btn primary', onclick: () => editProgram(null, reload) }, 'New programme')
    : tab === 'autoflows' ? h('button', { type: 'button', class: 'btn primary', onclick: () => editAutoflow(null, reload) }, 'New automatic steps')
      : h('button', { type: 'button', class: 'btn primary', 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, [
        { label: 'A blank form', onclick: () => editForm({}, reload) },
        ...(reload.templates?.() ?? []).map(t => ({ label: t.name, onclick: () => editForm({ template: t }, reload) })),
      ], { label: 'New form' }) }, 'New form', icon('expand_more', 18));
  fill(el,
    pageHead({ title: isSimple() ? 'Workouts' : tabLabel(tab), sub: LINES[tab], actions: [add] }),
    tabs(TABS, tab, id => go(`/programs/${id}`), { label: 'Workouts' }),
    body);
  if (tab === 'programs') reload = programsTab(body, view, openId);
  else if (tab === 'autoflows') reload = autoflowsTab(body, view, openId);
  else reload = formsTab(body, view);
}

// MARK: - Programs tab

function programsTab(el, view, openId) {
  const list = h('div');
  el.append(list);
  let opened = false;
  const load = async () => {
    if (!list.firstChild) fill(list, twoSlabs());
    try {
      const { programs } = await api('GET', '/api/programs');
      if (!view.fresh()) return;
      fill(list, programs.length ? h('div', { class: 'pg-grid' }, programs.map(p => programSlab(p, load)))
        : emptyHero({ title: 'No programmes yet', line: 'Build one once, then give it to any client with a start date.', action: { label: 'Write the first one', onclick: () => editProgram(null, load) } }));
      if (openId && !opened) {
        opened = true;
        const p = programs.find(x => x.id === openId);
        if (p) editProgram(p, load).then(() => { if (view.fresh()) go('/programs/programs', { replace: true }); });
        else toast('That programme no longer exists.', { error: true });
      }
    } catch (err) {
      if (view.fresh()) fill(list, failed(err, load));
    }
  };
  load();
  return load;
}

/** A programme drawn as a bar: one plate for each training day in the week. */
const weekBar = days => h('div', { class: 'bar pg-bar', 'aria-hidden': 'true' }, h('i', { class: 'col' }),
  Array.from({ length: Math.max(1, Math.min(7, days)) }, () => h('i', { class: 'pl' })));

function programSlab(p, reload) {
  const n = p.clientCount ?? 0;
  return h('article', { class: 'slab pg-slab' }, weekBar(p.daysPerWeek),
    h('h2', null, h('button', { type: 'button', class: 'pg-open', onclick: () => editProgram(p, reload) }, p.name)),
    p.detail ? h('p', { class: 'pg-detail' }, p.detail) : null,
    h('p', { class: 'muted m0' }, `${plural(p.weeks, 'week')}, ${plural(p.daysPerWeek, 'day')} a week, ${plural(p.workouts.length, 'workout')}`),
    h('div', { class: 'pg-slab-foot' },
      h('span', { class: 'grow' }, n ? `${plural(n, 'client')} on it` : 'Nobody on it yet'),
      button('Give this programme', () => assignProgram(p, reload)),
      more(p.name, [{ label: 'Edit', onclick: () => editProgram(p, reload) }, { label: 'Give this programme', onclick: () => assignProgram(p, reload) }])));
}

/** ProgramDraft: what the editor changes, from a programme or blank. */
function programDraft(p) {
  if (!p) return { programId: null, name: '', detail: '', daysPerWeek: 3, weeks: 4, workouts: [] };
  return {
    programId: p.id, name: p.name, detail: p.detail ?? '', daysPerWeek: p.daysPerWeek, weeks: p.weeks,
    workouts: p.workouts.map(w => ({
      localId: uid(), dayOffset: w.dayOffset, title: w.title,
      items: w.items.map(i => ({ localId: uid(), exerciseId: i.exerciseId, exerciseName: i.exercise?.name || i.exerciseId, sets: i.sets, reps: i.reps ?? '', load: i.load ?? '', rpe: i.rpe ?? null, note: i.note ?? null, tempo: i.tempo ?? null })),
    })),
  };
}

const itemInput = i => ({ exerciseId: i.exerciseId, sets: Number(i.sets), reps: i.reps, load: i.load ?? '', rpe: i.rpe || null, note: i.note || null, tempo: (i.tempo || '').trim() || null });

function programInput(d) {
  return {
    name: d.name, detail: d.detail, daysPerWeek: d.daysPerWeek, weeks: d.weeks,
    workouts: [...d.workouts].sort((a, b) => a.dayOffset - b.dayOffset).map(w => ({ dayOffset: w.dayOffset, title: w.title, items: w.items.map(itemInput) })),
  };
}

const MOST_WEEKS = 104; // what the server keeps

/** ProgramEditorSheet. Resolves once closed; calls reload after a save or delete. */
function editProgram(program, reload) {
  const d = programDraft(program);
  const snapshot = JSON.stringify(d);
  return openSheet(d.programId ? 'Edit the programme' : 'New programme', (body, close) => {
    close.changed = () => JSON.stringify(d) !== snapshot;
    const workoutsEl = h('div', { class: 'pg-weeks' });
    let foot = null;
    const changed = () => foot?.refresh();
    const maxDay = () => MOST_WEEKS * 7 - 1;
    const lastWeek = () => Math.max(1, ...d.workouts.map(w => Math.floor(w.dayOffset / 7) + 1));
    /** Days it trains in its busiest week. */
    const busiest = () => Math.max(...d.workouts.map(w => new Set(d.workouts.map(x => x.dayOffset).filter(x => Math.floor(x / 7) === Math.floor(w.dayOffset / 7))).size));
    // Its length grows with its workouts, and how often it trains is counted from them; before there are any, both are just said.
    const steppers = h('div', { class: 'pg-steppers' });
    const drawLength = () => {
      d.weeks = Math.max(d.weeks, lastWeek());
      if (d.workouts.length) d.daysPerWeek = busiest();
      const at = steppers.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      fill(steppers,
        stepper(v => plural(v, 'week'), () => d.weeks, v => { d.weeks = v; }, lastWeek, () => MOST_WEEKS, { label: 'Weeks', onchange: () => drawLength() }),
        d.workouts.length ? h('p', { class: 'muted m0' }, `${plural(d.daysPerWeek, 'day')} a week${d.weeks === lastWeek() && d.weeks > 1 ? `. Its last workout is in week ${d.weeks}, so that is as short as it goes.` : ''}`)
          : stepper(v => `${plural(v, 'day')} a week`, () => d.daysPerWeek, v => { d.daysPerWeek = v; }, 1, () => 7, { label: 'Days a week' }));
      if (at) (steppers.querySelector(`[aria-label="${at}"]:not(:disabled)`) ?? steppers.querySelector('button:not(:disabled)'))?.focus();
    };
    const open = new Set(); // the workouts unfolded, by localId

    /** One workout: a row that unfolds into its title, day and exercises (built when it is opened, since a programme can hold fifty). */
    const workoutRow = w => {
      const line = h('span', { class: 'pg-w-line' }), name = h('span', { class: 'pg-w-name clamp1' }), day = h('span', { class: 'pg-w-day' });
      const label = () => { name.textContent = w.title || 'Untitled'; day.textContent = `Day ${w.dayOffset + 1}`; line.textContent = w.items.length ? plural(w.items.length, 'exercise') : 'Empty'; };
      label();
      const inside = h('div', { class: 'pg-w-body' });
      const build = () => {
        if (inside.firstChild) return;
        const lifts = liftList(w.items, { onChange: label });
        const step = stepper(v => `Day ${v + 1}`, () => w.dayOffset, v => { w.dayOffset = v; }, 0, maxDay, { label: 'Day', onchange: by => { drawWorkouts(w.localId, `[data-step="${by}"]`); } });
        fill(inside,
          h('div', { class: 'pg-w-head' }, field('Name', textInput(w, 'title', { label: 'Name', placeholder: 'e.g. Lower Body Strength', onchange: label })), h('div', { class: 'field' }, h('span', { class: 'pg-label' }, 'When'), step)),
          lifts,
          h('div', { class: 'pg-w-acts' },
            h('button', { type: 'button', class: 'add-row', onclick: async () => {
              const ex = await openSheet('Add an exercise', (b, c) => exerciseLibrary(b, c));
              if (!ex) return;
              w.items.push({ localId: uid(), exerciseId: ex.id, exerciseName: ex.name, sets: 3, reps: '10', load: '', rpe: null, note: null, tempo: null });
              lifts.redraw(); label();
            } }, icon('add', 20), 'Add an exercise'),
            button('Remove this workout', () => { d.workouts = d.workouts.filter(x => x !== w); drawWorkouts(); }, { kind: 'danger' })));
      };
      const el = h('details', { class: 'pg-w', open: open.has(w.localId), 'data-w': w.localId, ontoggle: () => { if (el.open) { open.add(w.localId); build(); } else open.delete(w.localId); } },
        h('summary', null, day, name, line, icon('expand_more', 20)), inside);
      if (el.open) build();
      return el;
    };
    /** Redraws the weeks; `keep` and `focus` put the cursor back where it was after a workout changed day. */
    const drawWorkouts = (keep = null, focus = null) => {
      drawLength();
      const weeks = new Map();
      for (const w of [...d.workouts].sort((a, b) => a.dayOffset - b.dayOffset)) {
        const n = Math.floor(w.dayOffset / 7) + 1;
        if (!weeks.has(n)) weeks.set(n, []);
        weeks.get(n).push(w);
      }
      fill(workoutsEl, weeks.size ? [...weeks].map(([n, list]) => h('section', { class: 'pg-week' }, h('h3', null, `Week ${n}`), list.map(workoutRow)))
        : h('p', { class: 'muted' }, 'No workouts yet.'));
      if (keep) (workoutsEl.querySelector(`[data-w="${CSS.escape(keep)}"] ${focus}:not(:disabled)`) ?? workoutsEl.querySelector(`[data-w="${CSS.escape(keep)}"] summary`))?.focus();
    };
    drawWorkouts();

    body.append(
      h('div', { class: 'pg-two' },
        field('Name', textInput(d, 'name', { label: 'Name', placeholder: 'e.g. 12-Week Strength Block', onchange: changed })),
        field('In a line', textInput(d, 'detail', { label: 'In a line', placeholder: 'e.g. Barbell focus' }))),
      steppers,
      h('div', { class: 'pg-sheet-head' }, h('h2', null, 'Workouts'), h('span', { class: 'muted' }, 'Day 1 is the day it starts.')),
      workoutsEl,
      h('button', { type: 'button', class: 'add-row', onclick: () => {
        const next = Math.max(-1, ...d.workouts.map(w => w.dayOffset)) + 1;
        const w = { localId: uid(), dayOffset: Math.min(next, maxDay()), title: `Workout ${d.workouts.length + 1}`, items: [] };
        d.workouts.push(w);
        open.add(w.localId);
        drawWorkouts(w.localId, 'input');
      } }, icon('add', 20), 'Add a workout'));

    foot = saveFooter({
      saveText: d.programId ? 'Save the programme' : 'Create it',
      canSave: () => d.name.trim() !== '',
      onSave: async () => {
        if (d.programId) await api('PUT', `/api/programs/${encodeURIComponent(d.programId)}`, programInput(d));
        else await api('POST', '/api/programs', programInput(d));
        close(true);
        toast(d.programId ? 'Programme saved' : 'Programme created');
        reload();
      },
      deleteText: 'Delete it',
      onDelete: d.programId ? async () => {
        if (!await confirmBox('Delete this programme?', { ok: 'Delete', danger: true, detail: `Workouts clients already have stay with them.${program.usedBy?.length ? ` ${program.usedBy.join(', ')} will no longer give it.` : ''}` })) return;
        await api('DELETE', `/api/programs/${encodeURIComponent(d.programId)}`);
        close(true);
        toast('Programme deleted');
        reload();
      } : null,
    });
    return foot;
  }, { wide: true });
}

/** AssignProgramSheet: a start date, a client, and whether they see it at once. */
function assignProgram(program, reload) {
  return openSheet(`Give ${program.name}`, (body, close) => {
    let client = null, people = [];
    let start = addDays(todayLondon(), 1);
    let given = false;
    close.changed = () => false; // two taps to do again
    const listEl = h('div'), seen = whenSeen();
    const status = h('div', { class: 'pg-status', 'aria-live': 'polite' });
    const give = button('Give the programme', async () => {
      if (given) { close(true); reload(); return; }
      if (!client) return;
      await busy(give, status, async () => {
        const out = await api('POST', `/api/programs/${encodeURIComponent(program.id)}/assign`, { clientId: client.id, startDate: start, publish: seen.publish() });
        given = true;
        fill(body, h('p', { class: 'strong m0' }, seen.said(out.created, firstName(client.name) || client.name)));
        give.textContent = 'Done';
      });
    }, { kind: 'primary', disabled: true });
    body.append(
      field('Starts on', h('input', { type: 'date', value: start, required: true, oninput: e => { if (e.target.value) start = e.target.value; } })),
      seen,
      h('div', { class: 'pg-sheet-head' }, h('h2', null, 'Who for')),
      listEl);
    clientList(listEl, () => client?.id, id => { client = people.find(c => c.id === id); give.disabled = false; }, l => { people = l; });
    return h('div', null, status, h('div', { class: 'row end' }, give));
  });
}

/** People to choose one of, as rows with a check; a find box once there are too many to scan. */
async function clientList(el, getChosen, choose, got = () => {}) {
  fill(el, skeleton('people', { rows: 4 }));
  try {
    const list = [...await clients()].sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) { fill(el, h('p', { class: 'muted' }, 'No clients yet.')); return; }
    const rows = h('div', { class: 'card flush' });
    const find = h('input', { type: 'search', placeholder: 'Find someone', 'aria-label': 'Find someone', oninput: () => draw() });
    const draw = () => {
      const q = find.value.trim().toLowerCase(), shown = list.filter(c => c.name.toLowerCase().includes(q));
      fill(rows, shown.length ? shown.map(c => h('button', {
        type: 'button', class: 'pick', 'aria-pressed': String(getChosen() === c.id), 'data-id': c.id,
        onclick: () => { choose(c.id); draw(); rows.querySelector(`[data-id="${CSS.escape(c.id)}"]`)?.focus(); },
      }, avatar(c.initials || c.name, 40), h('span', { class: 'grow strong' }, c.name), h('span', { class: 'pick-check' + (getChosen() === c.id ? ' on' : '') }, getChosen() === c.id ? icon('check', 20) : null)))
        : h('p', { class: 'muted pg-none' }, 'No one by that name.'));
    };
    draw();
    fill(el, list.length > 7 ? h('label', { class: 'find' }, icon('search', 20), find) : null, rows);
    got(list);
  } catch (err) {
    fill(el, failed(err, () => clientList(el, getChosen, choose, got)));
  }
}

/** ClientPickerSheet: choose one client, then `perform(client)`; errors stay on the sheet. */
function pickClient({ title, action, note = null, perform }) {
  return openSheet(title, (body, close) => {
    let chosen = null;
    let list = [];
    const status = h('div');
    const listEl = h('div');
    const btn = button(action, async () => {
      const c = list.find(x => x.id === chosen);
      if (c) await busy(btn, status, async () => { await perform(c); close(c); });
    }, { kind: 'primary', disabled: true });
    addTo(body, note ? h('p', { class: 'muted m0 mb' }, note) : null, listEl);
    clientList(listEl, () => chosen, id => { chosen = id; btn.disabled = false; }, l => { list = l; });
    return h('div', null, status, h('div', { class: 'row end' }, btn));
  });
}

// MARK: - Autoflows tab

const STEP = { message: ['bubble', 'Message'], form: ['form', 'Form'], program: ['dumbbell', 'Programme'] };

function autoflowsTab(el, view, openId) {
  const list = h('div');
  let opened = false;
  const load = async () => {
    if (!list.firstChild) fill(list, twoSlabs());
    try {
      const { autoflows } = await api('GET', '/api/autoflows');
      if (!view.fresh()) return;
      fill(list, autoflows.length ? h('div', { class: 'pg-grid' }, autoflows.map(f => autoflowSlab(f, load)))
        : emptyHero({ title: 'Nothing runs by itself yet', line: 'Write your routine once: a welcome message on day 0, the first form, a check-in on day 7. It then happens for every client.', action: { label: 'Write the first one', onclick: () => editAutoflow(null, load) } }));
      if (openId && !opened) {
        opened = true;
        const f = autoflows.find(x => x.id === openId);
        if (f) editAutoflow(f, load).then(() => { if (view.fresh()) go('/programs/autoflows', { replace: true }); });
        else toast('Those steps no longer exist.', { error: true });
      }
    } catch (err) {
      if (view.fresh()) fill(list, failed(err, load));
    }
  };
  el.append(list);
  load();
  return load;
}

const enrol = (flow, reload) => pickClient({
  title: `Start ${flow.name}`, action: 'Start it', note: 'Anything on day 0 happens straight away.',
  perform: async c => {
    await api('POST', `/api/autoflows/${encodeURIComponent(flow.id)}/enrol`, { clientId: c.id });
    toast(`Started for ${c.name}`);
    reload();
  },
});

function autoflowSlab(flow, reload) {
  const runs = flow.runs ?? [];
  const running = runs.filter(r => !r.stoppedAt && r.next);
  return h('article', { class: 'slab pg-slab' },
    h('div', { class: 'slab-head' }, h('h2', null, h('button', { type: 'button', class: 'pg-open', onclick: () => editAutoflow(flow, reload) }, flow.name)), flow.active ? null : pill('Paused', 'data')),
    h('p', { class: 'muted m0' }, flow.trigger === 'join' ? 'Starts when a client joins' : 'Starts when you say so'),
    h('ol', { class: 'pg-steps' }, flow.steps.map(s => h('li', null, h('b', null, `Day ${s.day}`), h('span', null, s.label?.replace(' · ', ': ') || STEP[s.action]?.[1] || s.action)))),
    runs.length ? h('details', { class: 'pg-runs' }, h('summary', null, running.length ? `${plural(running.length, 'client')} part-way through` : `${plural(runs.length, 'client')} finished`, icon('expand_more', 20)),
      runs.map(r => autoflowRunRow(r, { onChanged: reload }))) : null,
    h('div', { class: 'pg-slab-foot' }, h('span', { class: 'grow' }),
      button('Start it for someone', () => enrol(flow, reload)),
      more(flow.name, [{ label: 'Edit', onclick: () => editAutoflow(flow, reload) }, { label: 'Start it for someone', onclick: () => enrol(flow, reload) }])));
}

/** AutoflowRunRow: one client's way through the steps, with Stop while it runs. */
function autoflowRunRow(run, { onChanged }) {
  const status = h('div');
  const name = run.client?.name || 'Client';
  const detail = run.stoppedAt ? 'Stopped' : !run.next ? 'Finished' : `Next ${run.next.date === todayLondon() ? 'today' : fmtShort(run.next.date)}: ${run.next.label.replace(' · ', ': ')}`;
  return h('div', { class: 'pg-run' },
    avatar(run.client?.initials || '?', 40),
    h('div', { class: 'grow' },
      run.client ? link(`/clients/${encodeURIComponent(run.client.id)}`, { class: 'strong pg-plain' }, name) : h('div', { class: 'strong' }, name),
      h('div', { class: 'muted clamp2' }, detail)),
    h('span', { class: 'pg-run-n' }, `${run.stepsDone} of ${run.steps}`),
    !run.stoppedAt && run.next ? button('Stop', async () => {
      const ok = await confirmBox(`Stop these steps for ${run.client?.name || 'them'}?`, { ok: 'Stop', danger: true, detail: 'What already happened stays. Nothing more is sent.' });
      if (!ok) return;
      try {
        await api('DELETE', `/api/autoflows/${encodeURIComponent(run.autoflowId)}/runs/${encodeURIComponent(run.id)}`);
        await onChanged();
      } catch (err) { fill(status, errorLine(err)); }
    }, { small: true }) : null,
    status);
}

function autoflowDraft(f) {
  if (!f) return { flowId: null, name: '', trigger: 'join', active: true, steps: [{ id: uid(), day: 0, action: 'message', text: 'Welcome aboard, {first}!' }] };
  return { flowId: f.id, name: f.name, trigger: f.trigger, active: f.active, steps: f.steps.map(s => ({ ...s })) };
}

const autoflowInput = d => ({
  name: d.name, trigger: d.trigger, active: d.active,
  steps: [...d.steps].sort((a, b) => a.day - b.day).map(({ id, day, action, text, formId, programId }) => ({ id, day, action, text, formId, programId })),
});

/** AutoflowEditorSheet with its StepEditors. */
function editAutoflow(flow, reload) {
  const d = autoflowDraft(flow);
  const snapshot = JSON.stringify(d);
  return openSheet(d.flowId ? 'Edit the steps' : 'New automatic steps', (body, close) => {
    close.changed = () => JSON.stringify(d) !== snapshot;
    let forms = [];
    let programs = [];
    let foot = null;
    const changed = () => foot?.refresh();
    const stepsEl = h('div', { class: 'pg-stack' });
    const loadStatus = h('div');

    const stepEditor = step => {
      let control;
      if (step.action === 'message') {
        control = textInput(step, 'text', { placeholder: 'What it says', label: 'Message', multiline: true });
      } else {
        const options = step.action === 'form' ? forms : programs;
        if (!options.length) {
          control = h('p', { class: 'muted m0' }, step.action === 'form' ? 'Make a form first, under Forms.' : 'Make a programme first, under Programmes.');
        } else {
          const key = step.action === 'form' ? 'formId' : 'programId';
          if (!options.some(o => o.id === step[key])) step[key] = step[key] || '';
          control = h('div', { class: 'pg-select' },
            h('select', { 'aria-label': step.action === 'form' ? 'Which form' : 'Which programme', onchange: e => { step[key] = e.target.value; } },
              step[key] && options.some(o => o.id === step[key]) ? null : h('option', { value: '', selected: true, disabled: true }, 'Choose one'),
              options.map(o => h('option', { value: o.id, selected: o.id === step[key] }, o.name))));
        }
      }
      return h('div', { class: 'slab pg-edit' },
        h('div', { class: 'pg-edit-head' },
          h('h3', { class: 'grow' }, STEP[step.action]?.[1] ?? step.action),
          stepper(v => `Day ${v}`, () => step.day, v => { step.day = v; }, 0, () => 365, { label: 'Day' }),
          tool('trash', 'Remove this step', () => { d.steps = d.steps.filter(s => s.id !== step.id); drawSteps(); changed(); })),
        control);
    };
    const drawSteps = () => fill(stepsEl, d.steps.map(stepEditor));

    const add = (title, action) => h('button', { type: 'button', class: 'add-row', onclick: () => {
      const day = Math.max(0, Math.max(-1, ...d.steps.map(s => s.day)) + 1);
      const step = { id: uid(), day, action };
      if (action === 'form') step.formId = forms[0]?.id;
      if (action === 'program') step.programId = programs[0]?.id;
      if (action === 'message') step.text = '';
      d.steps.push(step);
      drawSteps();
      changed();
      stepsEl.lastElementChild?.querySelector('textarea, select')?.focus();
    } }, icon('add', 20), title);

    const trigger = h('div');
    const drawTrigger = () => fill(trigger, segmentedNav([['join', 'When a client joins'], ['manual', 'When I start it']], d.trigger, v => { d.trigger = v; }, { label: 'Starts' }));
    drawTrigger();

    body.append(
      field('Name', textInput(d, 'name', { label: 'Name', placeholder: 'e.g. New client onboarding', onchange: changed })),
      field('It starts', trigger),
      switchRow('Running', d.active, v => { d.active = v; }, { detail: 'Off: joining does not start them, and nothing is sent.' }),
      h('div', { class: 'pg-sheet-head' }, h('h2', null, 'Steps'), h('span', { class: 'muted' }, 'Day 0 is the day it starts.')),
      loadStatus,
      stepsEl,
      h('div', { class: 'pg-adds' }, add('A message', 'message'), add('A form', 'form'), add('A programme', 'program')),
      h('p', { class: 'muted' }, 'Write {first} in a message for the client’s first name. A programme starts on their calendar the following Monday.'));
    drawSteps();

    (async () => {
      try {
        const [f, p] = await Promise.all([api('GET', '/api/forms'), api('GET', '/api/programs')]);
        forms = f.forms;
        programs = p.programs;
        drawSteps();
      } catch (err) { fill(loadStatus, errorLine(err)); }
    })();

    foot = saveFooter({
      saveText: d.flowId ? 'Save the steps' : 'Create them',
      canSave: () => d.name.trim() !== '' && d.steps.length > 0,
      onSave: async () => {
        if (d.flowId) await api('PUT', `/api/autoflows/${encodeURIComponent(d.flowId)}`, autoflowInput(d));
        else await api('POST', '/api/autoflows', autoflowInput(d));
        close(true);
        toast(d.flowId ? 'Steps saved' : 'Steps created');
        reload();
      },
      deleteText: 'Delete them',
      onDelete: d.flowId ? async () => {
        if (!await confirmBox('Delete these steps?', { ok: 'Delete', danger: true, detail: 'Clients part-way through stop where they are. Nothing already sent is taken back.' })) return;
        await api('DELETE', `/api/autoflows/${encodeURIComponent(d.flowId)}`);
        close(true);
        toast('Steps deleted');
        reload();
      } : null,
    });
    return foot;
  }, { wide: true });
}

// MARK: - Forms tab

const KINDS = [['text', 'Short answer'], ['long', 'Long answer'], ['scale', 'Scale, 1 to 5'], ['yesno', 'Yes or no'], ['choice', 'Choice']];
const kindName = k => KINDS.find(([v]) => v === k)?.[1] ?? k;
const isFlagged = r => (r.flagged ?? []).length > 0;

function formsTab(el, view) {
  const inboxEl = h('div');
  const formsEl = h('div', null, twoSlabs());
  el.append(inboxEl, formsEl);
  let templates = [];

  async function load() {
    try {
      const [data, reqs] = await Promise.all([api('GET', '/api/forms'), api('GET', '/api/form-requests')]);
      if (!view.fresh()) return;
      templates = data.templates ?? [];
      const inbox = reqs.requests;
      fill(inboxEl, inbox.length ? h('section', { class: 'slab pg-inbox' }, h('div', { class: 'slab-head' }, h('h2', null, 'Answers to read')), inbox.map(formRequestRow)) : null);
      fill(formsEl, data.forms.length ? h('div', { class: 'pg-grid' }, data.forms.map(f => formSlab(f, load)))
        : emptyHero({ title: 'No forms yet', line: 'Start from one of the ready-made ones, or write your own.', action: { label: 'Write a form', onclick: () => editForm({}, load) } }));
    } catch (err) {
      if (view.fresh()) fill(formsEl, failed(err, load));
    }
  }
  load.templates = () => templates;
  load();
  return load;
}

function formSlab(f, reload) {
  const send = () => pickClient({
    title: `Send ${f.name}`, action: 'Send it', note: 'They get a notification, and find it on their Home screen.',
    perform: async c => {
      await api('POST', `/api/forms/${encodeURIComponent(f.id)}/send`, { clientId: c.id });
      toast(`Sent to ${c.name}`);
      reload();
    },
  });
  return h('article', { class: 'slab pg-slab' },
    h('h2', null, h('button', { type: 'button', class: 'pg-open', onclick: () => editForm({ form: f }, reload) }, f.name)),
    h('p', { class: 'muted m0' }, [plural(f.questions.length, 'question'), f.sent > 0 ? `sent ${f.sent === 1 ? 'once' : `${f.sent} times`}` : 'not sent yet'].join(', ')),
    h('div', { class: 'pg-slab-foot' }, h('span', { class: 'grow' }, f.waiting > 0 ? pill(`${f.waiting} not answered`, 'attention') : null),
      button('Send it', send),
      more(f.name, [{ label: 'Edit', onclick: () => editForm({ form: f }, reload) }, { label: 'Send it to someone', onclick: send }])));
}

/** FormRequestRow: who, which form, and how it stands. */
function formRequestRow(r) {
  const state = !r.submittedAt ? ['Not answered', 'data'] : r.reviewedAt ? ['Read', 'ok'] : isFlagged(r) ? ['Health flag', 'urgent'] : ['To read', 'attention'];
  return link(`/programs/forms/${encodeURIComponent(r.id)}`, { class: 'pick' },
    avatar(r.client?.initials || '?', 46),
    h('span', { class: 'grow' }, h('span', { class: 'strong pg-block' }, r.client?.name || 'Client'),
      h('span', { class: 'small' }, `${r.name}, ${r.submittedAt ? `answered ${fmtRelative(r.submittedAt)}` : `sent ${fmtRelative(r.sentAt)}`}`)),
    pill(...state), icon('chevron', 20));
}

/** One answer as the iPhone shows it: text, "4 of 5", Yes or No. */
function answerText(v) {
  if (v === undefined || v === null || v === '') return '–';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return `${v} of 5`;
  return String(v);
}

/** FormResponseView, as a page. Opening an answered form marks it read. */
async function renderResponse(el, id, view) {
  view.onLeave(closeSheets);
  setCrumbs([{ label: 'Workouts', path: '/programs' }, { label: 'Forms', path: '/programs/forms' }]);
  fill(el, skeleton('card', { rows: 6 }));
  let r;
  try {
    r = await api('GET', `/api/form-requests/${encodeURIComponent(id)}`);
  } catch (err) {
    if (view.fresh()) fill(el, err.status === 404 ? emptyHero({ title: 'Form not found', line: 'It may have been taken back.', action: { label: 'All forms', path: '/programs/forms' } }) : failed(err, () => renderResponse(el, id, view)));
    return;
  }
  if (!view.fresh()) return;
  setCrumbs([{ label: 'Workouts', path: '/programs' }, { label: 'Forms', path: '/programs/forms' }, { label: r.name }]);
  const status = h('div');
  const who = r.client?.name ?? 'Client', first = firstName(who) || who;
  const page = r.client && `/clients/${encodeURIComponent(r.client.id)}`;
  const draw = () => {
    fill(el,
      pageHead({ title: r.name, sub: `${who}, ${r.submittedAt ? `answered ${fmtRelative(r.submittedAt)}` : 'not answered yet'}. Sent ${dayMonth(r.sentAt)}${r.fromAutoflow ? ' automatically' : ''}.`,
        actions: r.client ? [link(`/messages/${encodeURIComponent(r.client.id)}`, { class: 'btn primary' }, `Message ${first}`), link(page, { class: 'btn' }, 'Their page')] : [] }),
      status,
      isFlagged(r) ? h('section', { class: 'slab pg-flagged' }, h('h2', null, 'Said yes to'),
        h('ul', null, r.flagged.map(q => h('li', null, q))), h('p', { class: 'm0' }, 'Talk to them before the next hard session.')) : null,
      r.submittedAt ? h('dl', { class: 'pg-answers' }, r.questions.map(q => {
        const a = r.answers?.[q.id], bad = q.flag && a === true;
        return h('div', { class: 'slab' + (q.kind === 'long' ? ' wide' : '') }, h('dt', null, q.label),
          h('dd', { class: (q.kind === 'long' ? 'long' : '') + (bad ? ' tone-urgent' : '') }, answerText(a)));
      })) : emptyHero({ title: 'No answers yet', line: `Sent ${fmtRelative(r.sentAt)}.`, action: { label: 'Take it back', onclick: async () => {
        if (!await confirmBox('Take this form back?', { ok: 'Take it back', danger: true })) return;
        try {
          await api('DELETE', `/api/form-requests/${encodeURIComponent(r.id)}`);
          toast('Form taken back');
          go('/programs/forms', { replace: true });
        } catch (err) { fill(status, errorLine(err)); }
      } } }));
  };
  draw();
  if (r.submittedAt && !r.reviewedAt) {
    try {
      r = await api('POST', `/api/form-requests/${encodeURIComponent(r.id)}/review`);
    } catch (err) {
      if (view.fresh()) fill(status, errorLine(err));
    }
  }
}

/** FormDraft: from a template, a saved form, or blank. */
function formDraft({ template = null, form = null } = {}) {
  const src = form || template;
  const copy = qs => qs.map(q => ({ ...q, options: q.options ? [...q.options] : undefined, localId: uid() }));
  if (!src) return { formId: null, name: '', intro: '', questions: [{ id: 'q1', kind: 'long', label: '', localId: uid() }] };
  return { formId: form?.id ?? null, name: src.name, intro: src.intro ?? '', questions: copy(src.questions) };
}

/** An id no other question in this form has. */
function nextQuestionId(d) {
  let n = d.questions.length + 1;
  while (d.questions.some(q => q.id === `q${n}`)) n += 1;
  return `q${n}`;
}

const formInput = d => ({
  name: d.name, intro: d.intro,
  questions: d.questions.map(q => {
    const out = { id: q.id, kind: q.kind, label: q.label };
    if (q.kind === 'choice') out.options = q.options ?? [];
    if (q.kind === 'yesno' && q.flag) out.flag = true;
    if (q.required === false) out.required = false;
    return out;
  }),
});

/** FormEditorSheet with its QuestionEditors. */
function editForm(src, reload) {
  const d = formDraft(src);
  const snapshot = JSON.stringify(d);
  return openSheet(d.formId ? 'Edit the form' : 'New form', (body, close) => {
    close.changed = () => JSON.stringify(d) !== snapshot;
    let foot = null;
    const changed = () => foot?.refresh();
    const questionsEl = h('ol', { class: 'pg-stack' });

    const questionEditor = (q, index) => {
      const move = by => { const t = index + by; if (t < 0 || t >= d.questions.length) return; [d.questions[index], d.questions[t]] = [d.questions[t], d.questions[index]]; draw(t, by < 0 ? 'up' : 'down'); };
      let choices = null;
      if (q.kind === 'choice') {
        const holder = { text: (q.options ?? []).join(', ') };
        choices = field('Choices, separated by commas', textInput(holder, 'text', {
          placeholder: 'e.g. Yes, No, Not sure',
          onchange: () => { q.options = holder.text.split(',').map(s => s.trim()).filter(Boolean); },
        }));
      }
      return h('li', { class: 'slab pg-edit' },
        h('div', { class: 'pg-edit-head' },
          h('h3', { class: 'grow' }, `${index + 1}. ${kindName(q.kind)}`),
          tool('up', 'Move up', () => move(-1), { disabled: index === 0, key: 'up' }),
          tool('down', 'Move down', () => move(1), { disabled: index === d.questions.length - 1, key: 'down' }),
          tool('trash', 'Remove this question', () => { d.questions.splice(index, 1); draw(Math.min(index, d.questions.length - 1), 'remove'); }, { key: 'remove' })),
        textInput(q, 'label', { placeholder: 'e.g. What do you want to achieve?', label: 'Question' }),
        choices,
        h('div', { class: 'pg-toggles' },
          toggle('They must answer', q.required !== false, v => { if (v) delete q.required; else q.required = false; }),
          q.kind === 'yesno' ? toggle('Warn me about a yes', q.flag === true, v => { if (v) q.flag = true; else delete q.flag; }) : null));
    };
    const draw = (at = -1, key = null) => {
      fill(questionsEl, d.questions.map(questionEditor));
      changed();
      if (key) { const row = questionsEl.children[at]; (row?.querySelector(`[data-tool="${key}"]:not(:disabled)`) ?? row?.querySelector('.ui-icon-btn:not(:disabled)'))?.focus(); }
    };

    addTo(body,
      h('div', { class: 'pg-two' },
        field('Name', textInput(d, 'name', { label: 'Name', placeholder: 'e.g. Intake', onchange: changed })),
        field('What they read first', textInput(d, 'intro', { label: 'What they read first', placeholder: 'e.g. A few questions before we start' }))),
      h('div', { class: 'pg-sheet-head' }, h('h2', null, 'Questions')),
      questionsEl,
      h('button', { type: 'button', class: 'add-row', 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, KINDS.map(([kind, label]) => ({
        label, onclick: () => {
          d.questions.push({ id: nextQuestionId(d), kind, label: '', options: kind === 'choice' ? ['Option 1', 'Option 2'] : undefined, localId: uid() });
          draw();
          questionsEl.lastElementChild?.querySelector('input')?.focus();
        },
      })), { label: 'Add a question' }) }, icon('add', 20), 'Add a question'),
      d.formId ? h('p', { class: 'muted' }, 'Forms already sent keep the questions they were sent with.') : null);

    foot = saveFooter({
      saveText: d.formId ? 'Save the form' : 'Create it',
      canSave: () => d.name.trim() !== '' && d.questions.length > 0,
      onSave: async () => {
        if (d.formId) await api('PUT', `/api/forms/${encodeURIComponent(d.formId)}`, formInput(d));
        else await api('POST', '/api/forms', formInput(d));
        close(true);
        toast(d.formId ? 'Form saved' : 'Form created');
        reload();
      },
      deleteText: 'Delete it',
      onDelete: d.formId ? async () => {
        if (!await confirmBox('Delete this form?', { ok: 'Delete', danger: true, detail: 'Answers clients already gave stay on their record.' })) return;
        await api('DELETE', `/api/forms/${encodeURIComponent(d.formId)}`);
        close(true);
        toast('Form deleted');
        reload();
      } : null,
    });
    draw();
    return foot;
  }, { wide: true });
}
