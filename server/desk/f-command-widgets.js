/*
 * Command (WP1, F1): the five Command Centre tiles WP1 owns, all through
 * registerWidget: needs, today-sessions, inbox, letters and activity. Each
 * draws into the body the Today screen hands it and refreshes itself on live
 * events (onRefresh), so the screen never redraws as a whole.
 */
import {
  api, avatar, clients, failed, fill, firstName, fmtCountdown, fmtRelative, fmtTime, h, hasFeature, icon, link, live,
  pill, registerWidget, state, todayLondon,
} from './core.js';
import { firstStep, getLettersOnly, load, needsYou, onLetters, onRefresh, sentence, setLettersOnly, summary } from './f-command-core.js';
import { avatarStack, countUp, emptyHero, flash, openPanel, skeleton } from './ui.js';

const enc = encodeURIComponent;
const clientPath = (id, tab) => `/clients/${enc(id)}${tab ? `/${tab}` : ''}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A big number that counts up the first time it is drawn, then just changes. */
function bigNumber(value, { cls = '' } = {}) {
  const el = h('span', { class: `cmd-big ${cls}` }, '0');
  countUp(el, value);
  return el;
}

// MARK: - needs (l, tall, hero): who needs you, ranked, one action each

const SHOW = 8; // rows before "Show all"
const needPill = i => (i.rank === 1 ? pill('Urgent', 'urgent') : i.reasons?.[0]?.kind === 'priorityUnread' ? pill('Priority', 'attention') : null);

/** The one to start with, on steel. `later` moves on to the next person without doing anything to this one. */
function firstNeed(item, n, total, later) {
  const c = item.client, { label, path: to } = firstStep(item);
  return h('section', { class: 'steel cmd-first', 'aria-labelledby': 'cmd-first', 'data-client': c.id },
    h('div', { class: 'cmd-first-k' }, h('span', null, item.rank === 1 ? 'Start here, urgent' : 'Start here'), total > 1 ? h('span', null, `${n} of ${total}`) : null),
    h('h2', { class: 'cmd-first-name cast', id: 'cmd-first', style: { '--len': Math.max(8, Math.min(26, c.name.length)) } }, c.name),
    h('p', null, (item.reasons || []).slice(0, 4).map(sentence).join(' ') || item.reasonLine),
    h('div', { class: 'cmd-first-do' },
      to ? link(to, { class: 'btn ink', 'aria-label': `${label}, ${c.name}` }, label) : null,
      h('button', { type: 'button', class: 'btn', onclick: () => openPanel('client', c.id) }, 'Open'),
      total > 1 ? h('button', { type: 'button', class: 'btn', title: 'Show the next person. This one stays on the list.', onclick: later }, 'Later') : null));
}

function needsRow(item) {
  const c = item.client, { label, path: to } = firstStep(item);
  return h('li', { class: 'cmd-need', 'data-client': c.id },
    h('button', { type: 'button', class: 'cmd-need-main', 'aria-label': `${c.name}: ${item.reasonLine}. Open a quick view.`, onclick: () => openPanel('client', c.id) },
      avatar(c.initials || c.name, 52),
      h('span', { class: 'cmd-need-text' },
        h('span', { class: 'cmd-need-name' }, h('span', { class: 'ui-name' }, c.name), needPill(item)),
        h('span', { class: 'cmd-need-why' }, (item.reasons || []).slice(0, 2).map(sentence).join(' ') || item.reasonLine))),
    to ? link(to, { class: 'btn small cmd-need-act', 'aria-label': `${label}, ${c.name}` }, label) : null);
}

registerWidget({
  id: 'needs', title: 'Needs you', icon: 'front_hand', size: 'l', tall: true, hero: true, order: 10,
  skeleton: () => [h('div', { class: 'steel cmd-first wait', 'aria-hidden': 'true' }), h('div', { class: 'cmd-then' }, skeleton('people', { rows: 5 }))],
  render: async (body, view) => {
    let data = null, inbox = 0, all = false;
    const passed = []; // ids moved on from with Later, in order
    const draw = () => {
      if (!data || !view.fresh()) return;
      const only = getLettersOnly();
      let items = data.items || [];
      const due = data.lettersDue;
      if (only && due) {
        const byId = new Map(items.map(i => [i.client.id, i]));
        items = due.clients.map(c => byId.get(c.id) ?? {
          client: { ...c, firstName: firstName(c.name) }, rank: 4, priority: false,
          reasons: [{ kind: 'checkinLetterDue', iconKey: 'letter', text: c.media ? 'Letter due · with a voice or video note' : 'Letter due' }],
          reasonLine: c.media ? 'Letter due · with a voice or video note' : 'Letter due', primaryAction: { kind: 'writeLetter', label: 'Write letter' },
        });
      }
      const everything = inbox ? link('/inbox', { class: 'ui-tile-action' }, `Everything to do, ${inbox}`) : null;
      if (!items.length) {
        fill(body, h('div', { class: 'cmd-then' }, only ? h('div', { class: 'ui-tile-head' }, h('h2', { class: 'ui-tile-title grow' }, 'Letters due'), h('button', { type: 'button', class: 'ui-tile-action', onclick: () => setLettersOnly(false) }, 'Show everyone')) : null,
          emptyHero({ title: only ? 'Every letter is written' : 'All caught up', line: only ? 'Nothing is due this week.' : 'Nobody is waiting on you.', action: !only && inbox ? { label: `Everything to do, ${inbox}`, path: '/inbox' } : null })));
        return;
      }
      if (items.every(i => passed.includes(i.client.id))) passed.length = 0;
      const at = i => passed.indexOf(i.client.id);
      items = [...items].sort((a, b) => at(a) - at(b)); // stable: the ones passed over go last, in the order they were passed
      const [first, ...rest] = items;
      const later = () => { passed.push(first.client.id); draw(); body.querySelector('.cmd-first')?.classList.add('next'); body.querySelector('.cmd-first .btn')?.focus({ preventScroll: true }); };
      const rows = all ? rest : rest.slice(0, SHOW);
      fill(body, firstNeed(first, passed.length + 1, items.length, later),
        rest.length || everything || only ? h('section', { class: 'cmd-then', 'aria-label': only ? 'Letters due' : 'Then these' },
          h('div', { class: 'ui-tile-head' }, h('h2', { class: 'ui-tile-title grow' }, only ? `${items.length} ${items.length === 1 ? 'letter' : 'letters'} due` : rest.length ? `Then ${rest.length === 1 ? 'this one' : `these\u00a0${rest.length}`}` : 'Nobody else is waiting'),
            only ? h('button', { type: 'button', class: 'ui-tile-action', onclick: () => setLettersOnly(false) }, 'Show everyone') : everything),
          h('ol', { class: 'cmd-needs', 'aria-label': 'Needs you, most pressing first' }, rows.map(needsRow)),
          rows.length < rest.length ? h('button', { type: 'button', class: 'btn cmd-more', onclick: () => { all = true; draw(); } }, `Show all ${rest.length}`) : null) : null);
    };
    const reload = async () => {
      try {
        const [needs, sum] = await Promise.all([needsYou(), summary().catch(() => null)]);
        data = needs; inbox = sum?.inbox || 0;
        draw();
      } catch (err) { if (view.fresh()) fill(body, failed(err, reload)); }
    };
    await reload();
    if (view.fresh()) view.onLeave(onLetters(draw));
    onRefresh(view, reload);
  },
});

// MARK: - today-sessions (l): the next one in big figures, the day as a loaded bar, then the list

const KIND_LABEL = { video: 'Video call', group: 'Group', inperson: '1:1' };
const minutesOf = iso => { const [hh, mm] = fmtTime(iso).split(':').map(Number); return hh * 60 + mm; };

/** Pairs of sessions that overlap (a local check; F20 conflicts join when present). */
function overlaps(list) {
  const out = new Set();
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (Date.parse(list[i].start) < Date.parse(list[j].end) && Date.parse(list[j].start) < Date.parse(list[i].end)) { out.add(list[i].id); out.add(list[j].id); }
  }
  return out;
}
const who = b => (b.kind === 'group' ? (b.title || 'Group').replace(/ · Group$/, '') : b.client?.name || b.title || 'Session');
/** What it is, beside who it is: a group called by its type's name says how full it is, not its name again (as the calendar does). */
const full = b => b.kind === 'group' && who(b) === (b.typeName ?? KIND_LABEL.group);
const what = b => (full(b) ? `${b.attendeeCount ?? people(b).length} of ${b.capacity ?? '–'} places taken` : b.purpose === 'planning' ? 'Planning session' : b.purpose === 'review' ? 'Review call' : b.typeName ?? KIND_LABEL[b.kind]);
const people = b => (b.kind === 'group' ? b.attendees || [] : []);

/** The day drawn as a bar with a plate for each session: the one on now is steel, a line marks the time. */
function dayBar(list, clash) {
  const now = Date.now();
  const lo = Math.min(6 * 60, ...list.map(b => minutesOf(b.start))), hi = Math.max(21 * 60, ...list.map(b => minutesOf(b.end)));
  const pct = m => `${(((m - lo) / (hi - lo)) * 100).toFixed(2)}%`;
  const nowM = minutesOf(new Date(now).toISOString());
  const marks = [];
  for (let m = Math.ceil(lo / 180) * 180; m <= hi; m += 180) marks.push(m);
  return h('div', { class: 'cmd-day', role: 'img', 'aria-label': `Your day: ${list.map(b => `${fmtTime(b.start)} ${who(b)}`).join(', ')}` },
    list.map(b => h('i', {
      class: `cmd-plate k-${b.kind}${Date.parse(b.start) <= now && Date.parse(b.end) > now ? ' on' : ''}${Date.parse(b.end) <= now ? ' past' : ''}${clash.has(b.id) ? ' clash' : ''}`,
      style: { left: pct(minutesOf(b.start)), width: `max(10px, ${(((minutesOf(b.end) - minutesOf(b.start)) / (hi - lo)) * 100).toFixed(2)}%)` },
      title: `${fmtTime(b.start)} ${who(b)}`,
    })),
    nowM >= lo && nowM <= hi ? h('u', { style: { left: pct(nowM) } }) : null,
    marks.map(m => h('span', { style: { left: pct(m) } }, String(Math.floor(m / 60)).padStart(2, '0'))));
}

function sessionRow(b, clash, nextId) {
  const now = Date.now();
  const done = Date.parse(b.end) <= now, on = Date.parse(b.start) <= now && !done;
  const soon = !done && Date.parse(b.start) - now < 15 * 60_000;
  const status = clash.has(b.id) || b.conflict ? pill('Clash', 'attention') : null;
  return h('li', { class: `cmd-sess${done ? ' past' : ''}${on ? ' on' : ''}` },
    h('time', { class: 'cmd-sess-time' }, fmtTime(b.start)),
    link(b.client ? clientPath(b.client.id, 'sessions') : '/schedule', { class: 'cmd-sess-main' },
      h('span', { class: 'cmd-sess-top' }, h('span', { class: 'ui-name' }, who(b)), status),
      h('span', { class: 'cmd-need-why' }, [what(b), b.location && b.location !== 'Video call' ? b.location : null, people(b).length && !full(b) ? plural(people(b).length, 'person', 'people') : null].filter(Boolean).join(', '))),
    done ? h('span', { class: 'cmd-need-why' }, 'Done')
      : b.meetingUrl && (on || soon || b.id === nextId) ? h('a', { class: 'btn small', href: b.meetingUrl, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Join the call with ${who(b)}` }, 'Join')
        : on ? pill('Now', 'ok') : null);
}

registerWidget({
  id: 'today-sessions', title: 'Today’s sessions', icon: 'calendar_month', size: 'l', order: 40, action: { label: 'Calendar', path: '/schedule' },
  skeleton: () => skeleton('table', { rows: 4 }),
  render: async (body, view) => {
    const reload = async () => {
      try {
        const day = todayLondon();
        const { bookings } = await load(`/api/bookings?from=${day}&to=${day}`);
        if (!view.fresh()) return;
        const list = bookings.filter(b => !b.cancelled);
        if (!list.length) { fill(body, emptyHero({ title: 'No sessions today', line: 'The day is clear.', action: { label: 'Open the calendar', path: '/schedule' } })); return; }
        const clash = overlaps(list);
        // With calendar sync on, a session that clashes with the coach's calendar, time off or a buffer is badged too (WP7 F20).
        if (await hasFeature('calsync').catch(() => false)) {
          const conflicts = (await api('GET', `/api/calendar/conflicts?from=${day}&to=${day}`).catch(() => null))?.conflicts ?? [];
          for (const c of conflicts) for (const side of [c.a, c.b]) if (side?.id && list.some(b => b.id === side.id)) clash.add(side.id);
          if (!view.fresh()) return;
        }
        const now = Date.now();
        const on = list.find(b => Date.parse(b.start) <= now && Date.parse(b.end) > now), next = list.find(b => Date.parse(b.start) > now);
        const lead = next ?? on;
        fill(body,
          lead ? h('div', { class: 'cmd-next' }, h('span', { class: 'num' }, fmtTime(lead.start)),
            h('p', null, h('b', null, who(lead)), lead === next ? `${what(lead)}, ${fmtCountdown(lead.start) || 'now'}` : `On now, until ${fmtTime(lead.end)}`))
            : h('p', { class: 'cmd-next-done' }, h('b', { class: 'cast' }, 'All done'), list.length === 1 ? 'The one session is finished.' : `All ${list.length} are finished.`),
          dayBar(list, clash),
          h('ol', { class: 'cmd-sessions' }, list.slice(0, 6).map(b => sessionRow(b, clash, next?.id))),
          list.length > 6 ? link('/schedule', { class: 'ui-tile-action' }, `And ${list.length - 6} more`) : null);
      } catch (err) { if (view.fresh()) fill(body, failed(err, reload)); }
    };
    await reload();
    onRefresh(view, reload, { types: ['booking.', 'calendar.', 'hold.'] });
  },
});

// MARK: - inbox (s): open items by kind

const KIND_META = [
  ['flag', 'Flags', 'urgent'], ['message', 'Messages', 'data'], ['voice', 'Voice', 'video'], ['checkin', 'Check-ins', 'ok'],
  ['form', 'Forms', 'accent'], ['draft', 'Drafts', 'muted'], ['lead', 'Leads', 'attention'], ['waitlist', 'Waitlist', 'muted'], ['testimonial', 'Testimonials', 'accent'],
];

registerWidget({
  id: 'inbox', title: 'Inbox', icon: 'inbox', size: 's', order: 20, action: { label: 'Open', path: '/inbox' },
  render: async (body, view) => {
    const reload = async () => {
      try {
        const { counts } = await load('/api/inbox?limit=1');
        if (!view.fresh()) return;
        const parts = KIND_META.filter(([k]) => counts[k] > 0);
        if (!counts.all) { fill(body, h('div', { class: 'cmd-zero' }, h('span', { class: 'cmd-big serif' }, '0'), h('div', { class: 'small muted' }, 'Inbox zero. Go coach someone.'))); return; }
        fill(body,
          h('div', { class: 'cmd-stat' }, bigNumber(counts.all), h('span', { class: 'small muted' }, counts.all === 1 ? 'open item' : 'open items')),
          h('div', { class: 'cmd-stack', role: 'img', 'aria-label': parts.map(([k, label]) => `${label} ${counts[k]}`).join(', ') },
            parts.map(([k, , tone]) => h('span', { class: `cmd-seg t-${tone}`, style: { flexGrow: String(counts[k]) } }))),
          h('ul', { class: 'cmd-legend' }, parts.map(([k, label, tone]) => h('li', null,
            link(`/inbox/${k}`, null, h('span', { class: `cmd-key t-${tone}`, 'aria-hidden': 'true' }), label, h('span', { class: 't-num strong' }, String(counts[k])))))),
          counts.snoozed ? h('div', { class: 'tiny faint cmd-snoozed' }, icon('snooze', 13), ` ${counts.snoozed} snoozed`) : null);
      } catch (err) { if (view.fresh()) fill(body, failed(err, reload)); }
    };
    await reload();
    onRefresh(view, reload);
  },
});

// MARK: - letters (s): letters due this week, with the letters-only switch

registerWidget({
  id: 'letters', title: 'Letters due', icon: 'drafts', size: 's', order: 30,
  render: async (body, view) => {
    let data = null;
    const draw = () => {
      if (!data || !view.fresh()) return;
      const due = data.lettersDue || { count: 0, clients: [] };
      if (!due.count) {
        fill(body, h('div', { class: 'cmd-zero' }, h('span', { class: 'cmd-done-ring' }, icon('check', 22)), h('div', { class: 'small muted' }, 'Every letter this week is written.')));
        return;
      }
      const only = getLettersOnly();
      fill(body,
        h('div', { class: 'cmd-stat' }, bigNumber(due.count), h('span', { class: 'small muted' }, `about ${due.estMinutes} min`)),
        h('div', { class: 'cmd-letters-who' }, avatarStack(due.clients.map(c => ({ name: c.name, initials: c.initials })), { max: 5, size: 28 }),
          h('span', { class: 'small muted clamp1' }, due.clients.slice(0, 3).map(c => firstName(c.name)).join(', ') + (due.clients.length > 3 ? '…' : ''))),
        h('button', { type: 'button', class: `btn small cmd-letters-toggle${only ? ' on' : ''}`, 'aria-pressed': String(only), onclick: () => setLettersOnly(!getLettersOnly()) },
          icon(only ? 'visibility' : 'filter_alt', 15), only ? 'Showing letters only' : 'Show only letters'));
    };
    const reload = async () => {
      try { data = await needsYou(); draw(); } catch (err) { if (view.fresh()) fill(body, failed(err, reload)); }
    };
    await reload();
    if (view.fresh()) view.onLeave(onLetters(draw));
    view.onLeave(() => setLettersOnly(false));
    onRefresh(view, reload, { types: ['letter.', 'checkin.'] });
  },
});

// MARK: - activity (full): the live feed

const lowerFirst = s => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** Who did it and what, as a sentence: ["Priya", "sent a message"], ["You", "messaged Sam"]. */
export function phrase(type, summary, client) {
  const who = client ? firstName(client.name) : null;
  const s = summary || '';
  if (!who) return [null, s];
  switch (type) {
    case 'message.received': return [who, /^voice/i.test(s) ? 'sent a voice note' : 'sent a message'];
    case 'message.sent': return ['You', `messaged ${who}`];
    case 'checkin.submitted': return [who, 'sent their weekly check-in'];
    case 'form.sent': return ['You', `sent ${who} ${s.replace(/^Sent\s+/, '')}`];
    case 'letter.published': return ['You', `published ${who}’s letter`];
    case 'letter.delivered': return [who, 'got their letter'];
    case 'client.joined': return [client.name, 'joined'];
    case 'client.tagged': return ['You', `tagged ${who} ${s.replace(/^Tagged\s+/, '')}`];
    case 'client.untagged': return ['You', `untagged ${who}`];
    case 'membership.changed': return [who, `moved plan · ${s.replace(/^Plan:\s*/, '')}`];
    default: return [who, lowerFirst(s)];
  }
}

function activityRow(a, { fresh = false } = {}) {
  const [actor, text] = phrase(a.type, a.summary, a.client);
  const parts = [
    h('span', { class: `cmd-act-icon tone-${a.tone || 'data'}` }, icon(a.icon || 'bolt', 16)),
    h('span', { class: 'cmd-act-text clamp1' }, actor ? h('span', { class: 'strong' }, actor, ' ') : null, h('span', { class: actor ? 'muted' : '' }, text)),
    h('time', { class: 'cmd-act-time', datetime: a.at, title: new Date(a.at).toLocaleString('en-GB') }, fmtRelative(a.at)),
  ];
  const el = h('li', { class: 'cmd-act', 'data-key': a.key }, a.path ? link(a.path, { class: 'cmd-act-row' }, parts) : h('span', { class: 'cmd-act-row' }, parts));
  if (fresh) requestAnimationFrame(() => flash(el));
  return el;
}

/** A streamed event as a feed row (names from the client list). */
function fromLive(ev) {
  const c = ev.clientId ? state.clients?.find(x => x.id === ev.clientId) : null;
  const look = {
    'message.received': ['chat_bubble', 'data'], 'message.sent': ['send', 'data'], 'checkin.submitted': ['monitor_heart', 'data'], 'form.submitted': ['description', 'data'],
    'booking.created': ['event_available', 'ok'], 'booking.cancelled': ['event_busy', 'attention'], 'workout.completed': ['fitness_center', 'ok'], 'client.joined': ['person_add', 'ok'],
    'letter.published': ['drafts', 'accent'], 'letter.delivered': ['drafts', 'accent'],
  }[ev.type] ?? ['bolt', 'data'];
  const path = !ev.clientId ? null : ev.type.startsWith('message.') ? `/messages/${enc(ev.clientId)}` : clientPath(ev.clientId);
  return { key: `ev:${ev.seq}`, seq: ev.seq, type: ev.type, at: new Date().toISOString(), summary: ev.summary || ev.type, icon: look[0], tone: look[1],
    client: c ? { id: c.id, name: c.name } : null, path };
}
const QUIET_TYPES = new Set(['day.started', 'inbox.done', 'notification', 'poll', 'live.connected']);

registerWidget({
  id: 'activity', title: 'Activity', icon: 'timeline', size: 'full', order: 900,
  render: async (body, view) => {
    const tileEl = body.closest('.ui-tile');
    const status = h('span', { class: 'cmd-live' });
    const drawStatus = mode => fill(status, h('span', { class: `cmd-live-dot${mode === 'stream' ? '' : ' off'}`, 'aria-hidden': 'true' }), mode === 'stream' ? 'Live' : 'Updating every 30 s');
    drawStatus(live.mode);
    tileEl?.querySelector('.ui-tile-head')?.append(status);
    view.onLeave(live.onStatus(drawStatus));
    const list = h('ol', { class: 'cmd-acts', 'aria-live': 'polite', 'aria-label': 'Latest activity' });
    const more = h('button', { type: 'button', class: 'btn small text cmd-more' }, 'Show more');
    let next = null;
    const page = async (append = false) => {
      const out = await api('GET', `/api/command/activity?limit=${append ? 20 : 12}${append && next ? `&before=${enc(next)}` : ''}`);
      if (!view.fresh()) return;
      next = out.next;
      const known = new Set([...list.children].map(li => li.dataset.key));
      const rows = out.items.filter(a => !known.has(a.key)).map(a => activityRow(a));
      if (append) list.append(...rows); else list.replaceChildren(...rows);
      more.hidden = !next;
      if (!list.children.length) fill(body, emptyHero({ icon: 'timeline', title: 'Quiet so far.', line: 'Messages, check-ins, bookings and workouts land here as they happen.' }));
    };
    more.addEventListener('click', () => page(true).catch(() => {}));
    fill(body, skeleton('table', { rows: 4 }));
    try {
      await page();
      if (view.fresh() && list.children.length) fill(body, list, more);
    } catch (err) { if (view.fresh()) fill(body, failed(err, () => page())); return; }
    clients().catch(() => null);
    if (!view.fresh()) return;
    const off = live.on('*', ev => {
      if (QUIET_TYPES.has(ev.type) || !ev.seq) { if (ev.type === 'poll') page().catch(() => {}); return; }
      if (list.querySelector(`[data-key="ev:${ev.seq}"]`)) return;
      if (!list.isConnected) fill(body, list, more);
      list.prepend(activityRow(fromLive(ev), { fresh: true }));
      while (list.children.length > 40) list.lastElementChild.remove();
    });
    view.onLeave(off);
  },
});
