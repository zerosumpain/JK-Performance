/*
 * News & offers (/news): what everyone sees in the app, free members
 * included. One button, three kinds of post: news, a free event with places,
 * or an offer that comes off the price by itself.
 */
import {
  api, busy, button, confirmBox, failed, fault, field, fill, fmtDay, fmtRelative, fmtTime, h, icon, londonParts,
  registerNav, registerQuickCreate, route, segmented, sheet, toast, todayLondon,
} from './core.js';
import { londonInstant } from './f-outreach.js';
import { emptyHero, moneyInput, pageHead, skeleton } from './ui.js';

registerNav({ id: 'news', label: 'News & offers', icon: 'sell', group: 'engage', order: 5, path: '/news' });
registerQuickCreate({ id: 'news', label: 'News, event or offer', icon: 'sell', order: 75, run: async () => { if (await postSheet()) window.dispatchEvent(new Event('jk-news')); } });

const KIND = { news: 'News', event: 'Free event', offer: 'Offer' };
const APPLIES = { any: 'Memberships and one-offs', plan: 'Memberships, first payment', package: 'One-off purchases' };
const eventWhen = e => `${fmtDay(londonParts(e.start).day)}, ${fmtTime(e.start)} to ${fmtTime(e.end)}`;
const names = list => (list.length ? list.map(g => g.name).join(', ') : 'Nobody yet');

function postSheet(p = null) {
  return sheet(p ? `Edit ${KIND[p.kind].toLowerCase()}` : 'New post', (body, close) => {
    const s = p?.event ? londonParts(p.event.start) : null, e = p?.event ? londonParts(p.event.end) : null;
    const v = { kind: p?.kind ?? 'news', title: p?.title ?? '', body: p?.body ?? '', day: s?.day ?? '', from: s?.time ?? '10:00', to: e?.time ?? '11:00',
      location: p?.event?.location ?? '', capacity: p?.event?.capacity ?? 12, off: 'percent', percent: 20, pence: null, appliesTo: 'any', endsOn: '', notify: false };
    const pick = h('div'), rest = h('div'), status = h('div', { role: 'status' });
    const input = (key, attrs = {}) => h('input', { value: String(v[key] ?? ''), 'data-key': key, ...attrs, oninput: ev => { v[key] = ev.target.value; } });
    const select = (key, options) => h('select', { onchange: ev => { v[key] = ev.target.value; } }, options.map(([k, l]) => h('option', { value: k, selected: k === v[key] }, l)));
    const draw = () => {
      if (!p) fill(pick, segmented([['news', 'News'], ['event', 'Free event'], ['offer', 'Offer']], v.kind, k => { v.kind = k; draw(); }));
      const amount = h('div', { 'data-key': 'off' });
      const drawAmount = () => fill(amount, v.off === 'percent'
        ? field('Percent off', input('percent', { type: 'number', min: '1', max: '90' }))
        : field('Pounds off', moneyInput({ value: v.pence, label: 'Pounds off', onChange: x => { v.pence = x; } })));
      drawAmount();
      fill(rest,
        field('Title', input('title', { maxlength: '80', placeholder: { news: 'New studio hours', event: 'Saturday park workout', offer: 'January offer' }[v.kind] })),
        field('Message', h('textarea', { maxlength: '1000', oninput: ev => { v.body = ev.target.value; } }, v.body)),
        v.kind === 'event' ? [
          h('div', { class: 'grid3' }, field('Day', input('day', { type: 'date', min: todayLondon() })), field('Starts', input('from', { type: 'time' })), field('Ends', input('to', { type: 'time' }))),
          h('div', { class: 'grid2' }, field('Where', input('location', { maxlength: '80', placeholder: 'The park' })), field('Places', input('capacity', { type: 'number', min: '1', max: '100' }))),
        ] : null,
        v.kind === 'offer' && !p ? [
          h('div', { class: 'grid2' }, field('Take off', h('select', { onchange: ev => { v.off = ev.target.value; drawAmount(); } }, [['percent', 'A percentage'], ['fixed', 'An amount']].map(([k, l]) => h('option', { value: k, selected: k === v.off }, l)))), amount),
          h('div', { class: 'grid2' }, field('On', select('appliesTo', Object.entries(APPLIES))), field('Last day', input('endsOn', { type: 'date', min: todayLondon() }))),
          h('p', { class: 'muted' }, 'The app shows the lower price and charges it by itself, once per client. Per-session memberships are left out.'),
        ] : null,
        p ? null : h('label', { class: 'bl-check' }, h('input', { type: 'checkbox', checked: v.notify, onchange: ev => { v.notify = ev.target.checked; } }), 'Also send a notification to people who asked for news'));
    };
    draw();
    body.append(pick, rest, status);
    const save = button(p ? 'Save' : 'Post', async () => {
      const missing = !v.title.trim() ? ['Give it a title.', 'title']
        : v.kind === 'event' && !v.day ? ['Pick a day.', 'day']
          : v.kind === 'offer' && !p && !(v.off === 'percent' ? Number(v.percent) : v.pence) ? ['Say how much comes off.', 'off']
            : v.kind === 'offer' && !p && !v.endsOn ? ['Pick the last day.', 'endsOn'] : null;
      if (missing) { fault(status, missing[0], rest.querySelector(`[data-key="${missing[1]}"]`)); return; }
      const out = await busy(save, status, () => api(p ? 'PUT' : 'POST', p ? `/api/news/${encodeURIComponent(p.id)}` : '/api/news', {
        ...(p ? {} : { kind: v.kind, notify: v.notify }), title: v.title.trim(), body: v.body.trim(),
        ...(v.kind === 'event' && (!p || (p.event && !p.over)) ? { start: londonInstant(v.day, v.from), end: londonInstant(v.day, v.to), location: v.location.trim(), capacity: Number(v.capacity) } : {}),
        ...(v.kind === 'offer' && !p ? { off: v.off, value: v.off === 'percent' ? Math.round(Number(v.percent) * 100) : v.pence, appliesTo: v.appliesTo, endsOn: v.endsOn } : {}),
      }));
      if (!out) return;
      toast(p ? 'Saved' : v.notify ? `Posted, and sent to ${out.told} ${out.told === 1 ? 'person' : 'people'}` : 'Posted');
      close(true);
    }, { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

function postCard(p, redraw) {
  const live = !p.over && p.kind !== 'news';
  const down = async () => {
    const coming = p.event?.going.length ?? 0;
    const detail = !live ? 'It goes from the app straight away.' : p.kind === 'offer' ? 'The offer ends now and prices go back to normal.'
      : `The event is cancelled${coming ? ` and ${coming} ${coming === 1 ? 'person is' : 'people are'} told` : ''}.`;
    if (!(await confirmBox(`Take down “${p.title}”?`, { ok: 'Take down', danger: true, detail }))) return;
    try { await api('DELETE', `/api/news/${encodeURIComponent(p.id)}`); toast('Taken down'); redraw(); } catch (err) { toast(err.message, { error: true }); }
  };
  const e = p.event, o = p.offer, day = e ? londonParts(e.start).day : null;
  return h('article', { class: `nw-post${p.over ? ' over' : ''}` },
    // What it is, as large as a poster: how much comes off, or which day.
    h('div', { class: 'nw-mark' }, o ? [h('b', { class: 'num' }, o.label.replace(/ off.*$/, '')), h('span', null, 'off')] : e ? [h('b', { class: 'num' }, String(Number(day.slice(8)))), h('span', null, fmtDay(day).replace(/ \d+ /, ' '))] : h('b', { class: 'nw-word' }, 'News')),
    h('div', { class: 'nw-main' },
      h('h2', null, p.title),
      p.body ? h('p', { class: 'nw-body' }, p.body) : null,
      e ? h('p', { class: 'muted' }, [eventWhen(e), e.location].filter(Boolean).join(', '), h('br'), `${e.going.length} of ${e.capacity} coming${e.going.length ? `: ${names(e.going)}` : ''}`) : null,
      o ? h('p', { class: 'muted' }, `${APPLIES[o.appliesTo]}, until ${fmtDay(o.endsOn)}`, h('br'), o.used ? `Used ${o.used} ${o.used === 1 ? 'time' : 'times'}` : 'Not used yet') : null),
    h('div', { class: 'nw-side' }, h('span', { class: 'muted' }, p.over ? 'Over' : `${KIND[p.kind]}, ${fmtRelative(p.at)}`),
      h('div', { class: 'row' }, p.over && p.kind === 'event' ? null : h('button', { type: 'button', class: 'btn small', 'aria-label': `Edit ${p.title}`, onclick: async () => { if (await postSheet(p)) redraw(); } }, 'Edit'),
        h('button', { type: 'button', class: 'btn small text', 'aria-label': `Take down ${p.title}`, onclick: down }, 'Take down'))));
}

route('/news', async (el, _params, view) => {
  const body = h('div');
  const add = async () => { if (await postSheet()) draw(); };
  el.append(pageHead({ eyebrow: 'Engage', title: 'News & offers', sub: 'Everyone in the app sees these, free members included.',
    actions: [button(h('span', { class: 'row gap4' }, icon('add', 18), 'New post'), add, { kind: 'primary' })] }), body);
  async function draw() {
    try {
      const { news } = await api('GET', '/api/news');
      if (!view.fresh()) return;
      fill(body, news.length ? h('div', { class: 'nw-list' }, news.map(p => postCard(p, draw)))
        : emptyHero({ title: 'Nothing posted yet', line: 'Tell people about a free event, an offer or what’s new. It appears in the app straight away.', action: { label: 'New post', onclick: add } }));
    } catch (err) { if (view.fresh()) fill(body, failed(err, draw)); }
  }
  const again = () => { if (view.fresh()) draw(); else window.removeEventListener('jk-news', again); };
  window.addEventListener('jk-news', again);
  fill(body, h('div', { class: 'bl-wait' }, skeleton('people', { rows: 3 })));
  await draw();
}, { nav: 'news' });
