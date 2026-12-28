/*
 * News & offers (/news): what everyone sees in the app, free members
 * included. One button, three kinds of post: news, a free event with places,
 * or an offer that comes off the price by itself.
 */
import {
  api, busy, button, card, chip, confirmBox, errorLine, field, fill, fmtDay, fmtRelative, fmtTime, h, icon, loading, londonParts,
  registerNav, registerQuickCreate, route, segmented, sheet, toast, todayLondon,
} from './core.js';
import { londonInstant } from './f-outreach.js';
import { emptyHero, moneyInput, pageHead } from './ui.js';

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
    const input = (key, attrs = {}) => h('input', { value: String(v[key] ?? ''), ...attrs, oninput: ev => { v[key] = ev.target.value; } });
    const select = (key, options) => h('select', { onchange: ev => { v[key] = ev.target.value; } }, options.map(([k, l]) => h('option', { value: k, selected: k === v[key] }, l)));
    const draw = () => {
      if (!p) fill(pick, segmented([['news', 'News'], ['event', 'Free event'], ['offer', 'Offer']], v.kind, k => { v.kind = k; draw(); }));
      const amount = h('div');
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
          h('p', { class: 'tiny faint' }, 'The app shows the lower price and charges it by itself, once per client. Per-session memberships are left out.'),
        ] : null,
        p ? null : h('label', { class: 'row gap4' }, h('input', { type: 'checkbox', checked: v.notify, onchange: ev => { v.notify = ev.target.checked; } }), 'Also send a notification to people who asked for news'));
    };
    draw();
    body.append(pick, rest, status);
    const save = button(p ? 'Save' : 'Post', async () => {
      if (!v.title.trim()) { fill(status, errorLine('Give it a title.')); return; }
      if (v.kind === 'event' && !v.day) { fill(status, errorLine('Pick a day.')); return; }
      if (v.kind === 'offer' && !p && !v.endsOn) { fill(status, errorLine('Pick the last day.')); return; }
      if (v.kind === 'offer' && !p && !(v.off === 'percent' ? Number(v.percent) : v.pence)) { fill(status, errorLine('Say how much comes off.')); return; }
      const out = await busy(save, status, () => api(p ? 'PUT' : 'POST', p ? `/api/news/${encodeURIComponent(p.id)}` : '/api/news', {
        ...(p ? {} : { kind: v.kind, notify: v.notify }), title: v.title.trim(), body: v.body.trim(),
        ...(v.kind === 'event' && (!p || (p.event && !p.over)) ? { start: londonInstant(v.day, v.from), end: londonInstant(v.day, v.to), location: v.location.trim(), capacity: Number(v.capacity) } : {}),
        ...(v.kind === 'offer' && !p ? { off: v.off, value: v.off === 'percent' ? Math.round(Number(v.percent) * 100) : v.pence, appliesTo: v.appliesTo, endsOn: v.endsOn } : {}),
      }));
      if (!out) return;
      toast(p ? 'Saved' : v.notify ? `Posted, and sent to ${out.told} ${out.told === 1 ? 'person' : 'people'}` : 'Posted');
      close(true);
    }, { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close()), save);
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
  return card({ class: 'nw-card' },
    h('div', { class: 'spread' }, h('div', { class: 'row gap4' }, chip(KIND[p.kind]), p.over ? chip('Over') : null), h('span', { class: 'tiny faint' }, fmtRelative(p.at))),
    h('h3', { class: 'm0' }, p.title),
    p.body ? h('p', { class: 'small muted m0 nw-body' }, p.body) : null,
    p.event ? h('div', { class: 'small' }, h('div', null, [eventWhen(p.event), p.event.location].filter(Boolean).join(' · ')),
      h('div', { class: 'muted' }, `${p.event.going.length} of ${p.event.capacity} coming: ${names(p.event.going)}`)) : null,
    p.offer ? h('div', { class: 'small' }, `${p.offer.label} · ${APPLIES[p.offer.appliesTo]} · until ${fmtDay(p.offer.endsOn)}`, h('div', { class: 'muted' }, `Used ${p.offer.used} ${p.offer.used === 1 ? 'time' : 'times'}`)) : null,
    h('div', { class: 'row end' }, button('Take down', down, { kind: 'text', small: true }),
      p.over && p.kind === 'event' ? null : button(h('span', { class: 'row gap4' }, icon('pencil', 18), 'Edit'), async () => { if (await postSheet(p)) redraw(); }, { small: true })));
}

route('/news', async (el, _params, view) => {
  const body = h('div');
  const add = async () => { if (await postSheet()) draw(); };
  el.append(pageHead({ eyebrow: 'Engage', title: 'News', accent: '& offers', sub: 'Everyone in the app sees these, free members included.',
    actions: [button(h('span', { class: 'row gap4' }, icon('add', 18), 'New post'), add, { kind: 'primary' })] }), body);
  async function draw() {
    try {
      const { news } = await api('GET', '/api/news');
      if (!view.fresh()) return;
      fill(body, news.length ? h('div', { class: 'nw-list' }, news.map(p => postCard(p, draw)))
        : emptyHero({ icon: 'campaign', title: 'Nothing posted yet.', line: 'Tell people about a free event, an offer or what’s new. It appears in the app straight away.', action: { label: 'New post', onclick: add } }));
    } catch (err) { if (view.fresh()) fill(body, errorLine(err), button('Try again', draw, { small: true })); }
  }
  const again = () => { if (view.fresh()) draw(); else window.removeEventListener('jk-news', again); };
  window.addEventListener('jk-news', again);
  fill(body, loading());
  await draw();
}, { nav: 'news' });
