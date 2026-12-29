/*
 * Lifts: an exercise as the coach writes it, one row each, for a client's
 * workout (clients.js) and a programme's (programs.js). Sets, reps and load
 * are the big figures; the load is also drawn as what goes on one side of the
 * bar and follows the typing. The library sheet both editors add from is here too.
 */
import { api, busy, button, confirmBox, emptyCard, failed, field, fill, h, icon, q, sheet, wrong } from './core.js';
import { segmentedNav, skeleton } from './ui.js';

const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];

/** What a typed load puts on one side: "60 kg" → [20], "2×20 kg" → [20] (one in each hand), "BW" → []. */
export function platesFor(load) {
  const m = /(?:(\d)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)/.exec(String(load ?? ''));
  if (!m) return [];
  const kg = Number(m[2].replace(',', '.'));
  // A bar is 20 kg, so anything heavier is shared between its two ends.
  let left = m[1] || kg <= 20 ? kg : (kg - 20) / 2;
  const out = [];
  for (const p of PLATES) while (left >= p && out.length < 6) { out.push(p); left -= p; }
  return out;
}

/** The end of a bar with a load on it. Decoration: the number is always beside it in words. */
export function loadedBar(load) {
  const el = h('div', { class: 'bar lift-bar', 'aria-hidden': 'true' });
  let now = null;
  el.setLoad = text => {
    const plates = platesFor(text), key = plates.join();
    if (key === now) return;
    now = key;
    fill(el, h('i', { class: 'col' }), plates.map(p => h('i', { class: `pl p${String(p).replace('.', '_')}` })));
  };
  el.setLoad(load);
  return el;
}

/**
 * liftList(items, {onChange}) → <ol>: the editable rows of `items` ({exerciseId, exerciseName, sets, reps, load,
 * rpe, tempo, note, id}), changed in place. `onChange` runs after every keystroke, move and removal; `.redraw()`
 * after the caller adds one. Sets stay as typed when they are not a number, so the server can say what is wrong.
 */
export function liftList(items, { onChange = () => {}, markNew = false } = {}) {
  const el = h('ol', { class: 'lifts', 'aria-label': 'Exercises' });
  const box = (it, key, label, attrs = {}, after = null) => h('label', { class: `lift-f lf-${key}` }, h('span', null, label),
    h('input', { autocomplete: 'off', ...attrs, value: it[key] ?? '', oninput: e => {
      const v = e.target.value;
      it[key] = key === 'sets' && Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : v;
      after?.(v);
      onChange();
    } }));
  const row = (it, i) => {
    const name = it.exerciseName || it.exerciseId;
    const bar = loadedBar(it.load);
    const move = (by, key) => { [items[i + by], items[i]] = [items[i], items[i + by]]; draw(i + by, key); onChange(); };
    const tool = (key, glyph, label, onclick, disabled = false) => h('button', { type: 'button', class: 'ui-icon-btn', 'data-tool': key, 'aria-label': `${label}: ${name}`, title: label, disabled, onclick }, icon(glyph, 20));
    return h('li', { class: 'lift' }, bar,
      h('div', { class: 'lift-name' }, name, markNew && !it.id ? h('span', { class: 'lift-new' }, 'New') : null),
      box(it, 'sets', 'Sets', { type: 'number', min: '1', max: '20', inputmode: 'numeric' }),
      box(it, 'reps', 'Reps', { placeholder: 'e.g. 10', maxlength: '30' }),
      box(it, 'load', 'Load', { placeholder: 'e.g. 60 kg', maxlength: '30' }, bar.setLoad),
      box(it, 'rpe', 'Effort', { placeholder: 'e.g. 7–8', maxlength: '10', title: 'How hard it should feel, out of 10' }),
      box(it, 'tempo', 'Tempo', { placeholder: 'e.g. 3-1-1', maxlength: '7', title: 'Down, pause, drive, in seconds. Optional.' }),
      box(it, 'note', 'Cue', { placeholder: 'A cue for the client', maxlength: '300' }),
      h('div', { class: 'lift-tools' },
        tool('up', 'up', 'Move up', () => move(-1, 'up'), i === 0),
        tool('down', 'down', 'Move down', () => move(1, 'down'), i === items.length - 1),
        tool('remove', 'trash', 'Remove', () => { items.splice(i, 1); draw(Math.min(i, items.length - 1), 'remove'); onChange(); })));
  };
  function draw(at = -1, key = null) {
    fill(el, items.length ? items.map(row) : h('li', { class: 'lifts-none' }, 'No exercises yet.'));
    // Moving a row keeps the hand on the same button (or its opposite, at the end of the list).
    if (key) { const t = el.children[at]; (t?.querySelector(`[data-tool="${key}"]:not(:disabled)`) ?? t?.querySelector('.ui-icon-btn:not(:disabled)'))?.focus(); }
  }
  el.redraw = () => draw();
  draw();
  return el;
}

// MARK: - Giving a programme

/** The last question when a programme is given: does the client see it at once? `.publish()` is the answer, `.said(n, name)` the line after. */
export function whenSeen() {
  let now = false;
  const help = h('p', { class: 'muted m0 mt-s' });
  const say = () => { help.textContent = now ? 'They see every workout straight away.' : 'Only you see them until you publish them on their Plan.'; };
  say();
  const el = h('div', null, field('When they see it', segmentedNav([['draft', 'Keep as drafts'], ['now', 'Publish now']], 'draft', v => { now = v === 'now'; say(); }, { label: 'When they see it' })), help);
  return Object.assign(el, { publish: () => now,
    said: (n, name) => (now ? `Done. ${name} can see ${n === 1 ? 'the workout' : `all ${n} workouts`} now.` : `Done. ${n} draft workout${n === 1 ? '' : 's'} on ${name}’s Plan. Publish them there, one at a time or a week at once.`) });
}

// MARK: - The exercise library

/** Fills a sheet's body with the library: search, a kind of exercise, and rows to press. close(exercise) when one is. */
export function exerciseLibrary(body, close) {
  let category = 'All', kinds = [], timer = null, seq = 0;
  const search = h('input', { type: 'search', placeholder: 'Find an exercise', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Find an exercise', oninput: () => load() });
  const list = h('div', { class: 'lift-library' }, skeleton('people', { rows: 5 }));
  function load(delay = 250) {
    clearTimeout(timer);
    const mine = ++seq;
    timer = setTimeout(async () => {
      try {
        const { exercises, categories } = await api('GET', `/api/exercises?${q({ q: search.value.trim(), category: category === 'All' ? '' : category })}`);
        if (mine !== seq) return;
        if (categories.join() !== kinds.join()) { kinds = categories; drawKinds(); }
        fill(list, exercises.length ? h('div', { class: 'card flush' }, exercises.map(row))
          : emptyCard('search', 'No exercise by that name', 'Try fewer letters, or All, or add your own.'),
          h('button', { type: 'button', class: 'add-row', onclick: async () => { const e = await exerciseSheet(null, { name: exercises.length ? '' : search.value.trim(), category: category === 'All' ? kinds[0] : category }, kinds); if (e) close(e); } }, icon('add', 20), 'Add your own exercise'));
      } catch (err) {
        if (mine === seq) fill(list, failed(err, () => load(0)));
      }
    }, delay);
  }
  /** One to press; the coach's own can be changed as well. */
  function row(e) {
    const pick = h('button', { class: 'pick', type: 'button', onclick: () => close(e) },
      h('span', { class: 'grow' }, h('span', { class: 'strong' }, e.name), h('span', { class: 'small lift-kind' }, [e.equipment, e.pattern].filter(Boolean).join(' · ') || e.category)), icon('plus', 20));
    return e.own ? h('div', { class: 'lift-own' }, pick, h('button', { type: 'button', class: 'ui-icon-btn', 'aria-label': `Edit ${e.name}`, onclick: async () => { if (await exerciseSheet(e, {}, kinds)) { category = 'All'; drawKinds(); load(0); } } }, icon('edit', 20))) : pick;
  }
  const cats = h('div', { class: 'lift-cats' }), drawKinds = () => fill(cats, segmentedNav(['All', ...kinds].map(c => [c, c]), category, v => { category = v; load(0); }, { label: 'Kind of exercise' }));
  body.append(h('label', { class: 'find' }, icon('search', 20), search),
    cats, list);
  load(0);
  setTimeout(() => search.focus(), 0);
}

/** Add or change one of the coach's own. Resolves with the exercise once saved, true once it is taken out, else nothing. */
function exerciseSheet(e, first = {}, kinds = []) {
  return sheet(e ? `Edit ${e.name}` : 'Your own exercise', (body, close) => {
    const v = { name: e?.name ?? first.name ?? '', category: e?.category ?? first.category ?? kinds[0], equipment: e?.equipment ?? '', videoUrl: e?.videoUrl ?? '' }, was = JSON.stringify(v);
    close.changed = () => JSON.stringify(v) !== was;
    const input = (key, attrs) => h('input', { value: v[key], oninput: x => { v[key] = x.target.value; }, ...attrs });
    const name = input('name', { maxlength: '80', placeholder: 'Sandbag carry' }), video = input('videoUrl', { type: 'url', maxlength: '500', placeholder: 'https://' }), status = h('div', { role: 'status' });
    const ownKind = input('category', { maxlength: '24', placeholder: 'Carries' }), own = h('div', { hidden: true }, field('What you call it', ownKind));
    body.append(field('Name', name),
      field('Kind', h('select', { onchange: x => { const other = x.target.value === ''; v.category = x.target.value; own.hidden = !other; if (other) { ownKind.value = ''; ownKind.focus(); } } },
        kinds.map(c => h('option', { value: c, selected: c === v.category }, c)), h('option', { value: '' }, 'Another kind'))), own,
      field('Kit', input('equipment', { maxlength: '40', placeholder: 'Sandbag' }), 'Optional.'),
      field('A video of it', video, 'Optional. Paste a link. Clients can watch it from the workout.'), status);
    const drop = e ? button('Take it out', async () => {
      if (!await confirmBox(`Take out ${e.name}?`, { ok: 'Take it out', danger: true, detail: 'It leaves this list. Workouts and programmes that have it keep it.' })) return;
      await busy(drop, status, async () => { await api('DELETE', `/api/exercises/${encodeURIComponent(e.id)}`); close(true); });
    }, { kind: 'danger' }) : null;
    const save = button(e ? 'Save' : 'Add it', () => busy(save, status, async () => {
      if (!v.name.trim()) throw wrong('Give it a name.', name);
      if (!v.category.trim()) throw wrong('Say what kind it is.', ownKind);
      close(await api(e ? 'PUT' : 'POST', `/api/exercises${e ? `/${encodeURIComponent(e.id)}` : ''}`, { ...v, name: v.name.trim(), category: v.category.trim(), equipment: v.equipment.trim(), videoUrl: v.videoUrl.trim() || null }));
    }), { kind: 'primary' });
    return h('div', { class: 'spread' }, drop ?? h('span'), save);
  });
}
