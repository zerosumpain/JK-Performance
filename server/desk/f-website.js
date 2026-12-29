/*
 * Website (/website): what the public page at trainwithjk.com says. Prices,
 * packs and offers come from Money › Plans & prices and News & offers by
 * themselves; here the trainer fills in what only they know. A part left
 * empty stays off the page.
 */
import {
  api, apiUpload, busy, button, confirmBox, failed, field, fill, h, icon, link, mediaImage, refresh, registerNav, route,
  sheet, switchRow, toast, webPhoto,
} from './core.js';
import { pageHead, rowList, skeleton } from './ui.js';

registerNav({ id: 'website', label: 'Website', icon: 'language', group: 'engage', order: 6, path: '/website' });

const save = body => api('PUT', '/api/coach/site', body);
const area = (value, max, rows = 4) => h('textarea', { maxlength: String(max), rows: String(rows) }, value);
const text = (value, max, placeholder = '') => h('input', { value, maxlength: String(max), placeholder });

/** A sheet that edits one part and resolves to the saved page, or nothing. `usual` puts the standard ones back: {label, ask, detail, body}. */
const edit = (title, build, usual = null) => sheet(title, (body, close) => {
  const status = h('div', { role: 'status' }), read = build(body);
  const was = JSON.stringify(read());
  close.changed = () => JSON.stringify(read()) !== was;
  body.append(status);
  const put = async (btn, what) => { const out = await busy(btn, status, async () => save(what())); if (out) { toast('Saved. It’s on your page now.'); close(out); } };
  const done = button('Save', () => put(done, read), { kind: 'primary' }), row = h('div', { class: 'row end' }, button('Cancel', () => close.leave()), done);
  if (!usual) return row;
  const back = button(usual.label, async () => { if (await confirmBox(usual.ask, { ok: 'Put them back', danger: true, detail: usual.detail })) put(back, () => usual.body); }, { kind: 'text' });
  return h('div', { class: 'spread ws-foot' }, back, row);
});

/** What stands beside a service, in words: the price it follows, or why there is none. */
const priceOf = (x, s) => (x.price === 'auto' ? s.autoPrices[x.id] : s.priceChoices.find(c => c.value === x.price)?.label) ?? 'No price beside it';
/** One service: its name and price until it is opened. An empty name drops it. */
function serviceRow(x, s) {
  const v = { on: true, title: '', text: '', price: null, ...x }, title = text(v.title, 40, 'Sports massage'), words = area(v.text, 240, 3);
  const gone = v.price && v.price !== 'auto' && !s.priceChoices.some(c => c.value === v.price);
  const options = [...(x && x.id in s.autoPrices ? [['auto', s.autoPrices[x.id] ? `The simplest one on sale: ${s.autoPrices[x.id]}` : 'The simplest one on sale (none now)']] : []), ['', 'No price'],
    ...(gone ? [[v.price, 'One that isn’t on sale now, so nothing shows']] : []), ...s.priceChoices.map(c => [c.value, c.label])];
  const pick = h('select', { onchange: e => { v.price = e.target.value || null; head(); } }, options.map(([k, l]) => h('option', { value: k, selected: k === (v.price ?? '') }, l)));
  const name = h('b', { class: 'ui-name' }), says = h('span', { class: 'muted' });
  const el = h('details', { class: 'ws-service', open: !x }, h('summary', null, icon('chevron_right', 20), h('span', null, name, says)),
    field('Name', title), field('In a sentence or two', words), field('Price beside it', pick), switchRow('On my page', v.on, on => { v.on = on; head(); }));
  const head = () => { name.textContent = title.value.trim() || 'New service'; says.textContent = v.on ? priceOf(v, s) : 'Not on your page'; el.classList.toggle('off', !v.on); };
  title.addEventListener('input', head);
  head();
  return { el, read: () => (title.value.trim() || words.value.trim() ? { ...(x ? { id: x.id } : {}), on: v.on, title: title.value.trim(), text: words.value.trim(), price: v.price } : null) };
}

const EDITORS = {
  words: s => edit('First words', body => {
    const a = text(s.page.headline, s.limits.headline, 'Leave empty for the usual headline'), b = area(s.page.intro, s.limits.intro, 3);
    body.append(field('Headline', a, 'A few words. It’s the largest thing on the page.'), field('Under it', b, 'One or two sentences on who you help and how.'));
    return () => ({ headline: a.value.trim(), intro: b.value.trim() });
  }),
  about: s => edit('About you', body => {
    const a = area(s.page.about, s.limits.about, 9), p = h('input', { type: 'checkbox', checked: s.page.portrait && s.hasPortrait, disabled: !s.hasPortrait });
    body.append(field('Your story', a, 'Write as you’d say it: how you came to coaching, and how you work with people. Leave a blank line between paragraphs.'),
      h('label', { class: 'bl-check' }, p, h('span', null, 'Show my portrait')),
      h('p', { class: 'muted m0' }, s.hasPortrait ? 'Anyone who visits the page can see it.' : 'Add a portrait first, under Settings › Coach profile.'));
    return () => ({ about: a.value.trim(), ...(s.hasPortrait ? { portrait: p.checked } : {}) });
  }),
  qualifications: s => edit('Qualifications', body => {
    const list = rowList(s.page.qualifications, v => { const i = text(v ?? '', 100, 'Level 4 Strength and Conditioning'); i.setAttribute('aria-label', 'Qualification'); return { el: i, read: () => i.value.trim() }; }, { add: 'Add another', first: 'Add a qualification', max: 8 });
    body.append(h('p', { class: 'muted' }, 'Certificates, insurance, first aid. One on each line.'), list.el);
    return () => ({ qualifications: list.read() });
  }),
  where: s => edit('Where you train people', body => {
    const a = text(s.page.where, s.limits.where, 'The gym, the town, and online');
    body.append(field('Where', a, 'The page is public, so give a gym or an area rather than a home address.'));
    return () => ({ where: a.value.trim() });
  }),
  services: s => edit('Services', body => {
    const list = rowList(s.page.services, x => serviceRow(x, s), { add: 'Add a service', max: s.limits.services });
    body.append(h('p', { class: 'muted m0' }, 'What you do, in the order your page reads it. The price beside each one follows your plans and packs by itself.'), h('br'), list.el);
    return () => ({ services: list.read() });
  }, s.usual.services ? null : { label: 'Use the usual services', ask: 'Put the usual services back?', detail: 'The five your page started with replace the ones here now.', body: { services: null } }),
  quotes: s => edit('What clients say', body => {
    const list = rowList(s.page.quotes, v => {
      const words = area(v?.text ?? '', 400, 3), name = text(v?.name ?? '', 60, 'First name, or first name and initial');
      return { el: h('div', null, field('Their words', words), field('Name to show', name)), read: () => (words.value.trim() || name.value.trim() ? { text: words.value.trim(), name: name.value.trim() } : null) };
    }, { add: 'Add another quote', first: 'Add a quote', max: 8 });
    body.append(h('p', { class: 'muted' }, 'Real words from real clients, with their permission to show them here.'), list.el);
    return () => ({ quotes: list.read() });
  }),
  questions: s => edit('Questions', body => {
    const list = rowList(s.page.questions, v => {
      const q = text(v?.q ?? '', 120, 'What people ask you'), a = area(v?.a ?? '', 700, 3);
      return { el: h('div', null, field('Question', q), field('Answer', a)), read: () => (q.value.trim() || a.value.trim() ? { q: q.value.trim(), a: a.value.trim() } : null) };
    }, { add: 'Add another question', first: 'Add a question', max: 12 });
    body.append(list.el);
    return () => ({ questions: list.read() });
  }, s.usual.questions ? null : { label: 'Use the usual questions', ask: 'Put the usual questions back?', detail: 'The ones your page started with replace the ones here now. They keep up with your prices by themselves.', body: { questions: null } }),
  instagram: s => edit('Instagram', body => {
    const a = text(s.page.instagram, 120, 'yourname');
    body.append(field('Instagram name', a, 'Or paste the link to your profile.'));
    return () => ({ instagram: a.value.trim() });
  }),
};

function photosCard(s, changed) {
  const status = h('div', { role: 'status' }), photos = s.page.photos;
  const put = list => save({ photos: list.map(p => ({ id: p.id, alt: p.alt })) });
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'ws-file', id: 'ws-file', 'aria-label': 'Add photos' });
  file.addEventListener('change', async () => {
    const chosen = [...file.files].slice(0, 8 - photos.length);
    if (!chosen.length) return;
    const out = await busy(file, status, async () => {
      const added = [];
      for (const f of chosen) added.push(await apiUpload('/api/media?purpose=site', await webPhoto(f), 'image/jpeg'));
      return put([...photos, ...added.map(m => ({ id: m.id, alt: '' }))]);
    });
    if (out) { toast(chosen.length === 1 ? 'Photo added' : `${chosen.length} photos added`); changed(out); }
  });
  const drop = async p => {
    const out = await busy(null, status, () => put(photos.filter(x => x !== p)));
    if (out) { api('DELETE', `/api/media/${encodeURIComponent(p.id)}`).catch(() => {}); changed(out); }
  };
  const describe = async (p, alt) => { const out = await busy(null, status, () => put(photos.map(x => (x === p ? { ...x, alt } : x)))); if (out) { p.alt = alt; toast('Saved'); } };
  return h('section', { class: 'slab ws-photos' },
    h('div', { class: 'slab-head' }, h('div', null, h('h2', null, 'Photos'), h('p', { class: 'muted' }, 'You coaching, the place, the kit. Ask first if someone can be recognised.')),
      photos.length < 8 ? h('label', { class: 'btn', for: 'ws-file' }, icon('add', 18), 'Add photos') : null),
    file,
    photos.length ? h('ul', { class: 'ws-grid' }, photos.map(p => {
      const alt = text(p.alt, 140, 'What’s in it');
      alt.setAttribute('aria-label', 'What the photo shows, for people who can’t see it');
      alt.addEventListener('change', () => describe(p, alt.value.trim()));
      return h('li', null, mediaImage(p.url, p.alt || 'Your photo', { class: 'ws-photo' }), alt, button('Remove', () => drop(p), { kind: 'text', small: true }));
    })) : null,
    status);
}

route('/website', async (el, _params, view) => {
  const body = h('div', { class: 'ws-body' }, h('div', { class: 'bl-wait' }, skeleton('table', { rows: 6 }))), open = h('div');
  el.append(pageHead({ eyebrow: 'Engage', title: 'Website', sub: 'The page anyone can see. Fill in what you like: whatever you leave empty stays off it.', actions: [open] }), body);
  let form = null;
  const draw = s => {
    const p = s.page, on = p.services.filter(x => x.on).map(x => x.title);
    fill(open, h('a', { class: 'btn primary', href: s.url || '/', target: '_blank', rel: 'noopener' }, icon('open_in_new', 18), 'See your page'));
    const row = (key, title, value, empty) => h('button', { type: 'button', class: 'ws-part', onclick: async () => { const out = await EDITORS[key](s); if (out) draw(out); } },
      h('span', { class: 'ui-name' }, title), h('span', { class: 'ws-part-text clamp2' }, value || empty), icon('chevron_right', 20));
    fill(body,
      s.live ? null : h('p', { class: 'muted' }, 'The public page belongs to the main coach. What you write here shows once that’s you.'),
      h('div', { class: 'ws-parts' },
        row('words', 'First words', [p.headline, p.intro].filter(Boolean).join('. '), 'The usual headline'),
        row('about', 'About you', p.about || (p.portrait ? 'Your portrait' : ''), 'Not on the page yet'),
        row('qualifications', 'Qualifications', p.qualifications.join(', '), 'Not on the page yet'),
        row('where', 'Where you train people', p.where, 'Not on the page yet'),
        row('services', 'Services', on.join(', '), 'None on the page'),
        row('quotes', 'What clients say', p.quotes.map(x => x.name).join(', '), 'Not on the page yet'),
        row('questions', 'Questions', p.questions.map(x => x.q).join(' '), 'Not on the page yet'),
        row('instagram', 'Instagram', p.instagram ? `@${p.instagram}` : '', 'Not on the page yet')),
      photosCard(s, draw),
      h('div', { class: 'ws-auto' },
        h('section', { class: 'slab' }, h('h2', null, 'Prices and offers'), h('p', { class: 'muted' }, 'The same ones the app shows. Change them there and your page changes too.'),
          h('div', { class: 'row ws-links' }, link('/business/plans', { class: 'btn small' }, 'Plans & prices'), link('/news', { class: 'btn small' }, 'News & offers'))),
        form ? h('section', { class: 'slab set-switches' }, h('h2', null, 'Enquiries'), switchRow('Take enquiries', form.active, async (v, input) => {
          const { slug, title, intro, fields } = form;
          const out = await busy(input, null, () => api('PUT', '/api/leads/form', { slug, title, intro, fields, active: v }));
          if (out) { form = out.form; toast(v ? 'The enquiry form is on your page' : 'The enquiry form is off your page'); } else input.checked = !v;
        }, { detail: 'A short form on the page. Each one arrives in Messages, under To do.' })) : null));
  };
  try {
    const [s, f] = await Promise.all([api('GET', '/api/coach/site'), api('GET', '/api/leads/form').catch(() => null)]);
    form = f?.form ?? null;
    if (view.fresh()) draw(s);
  } catch (err) { if (view.fresh()) fill(body, failed(err, refresh)); }
}, { nav: 'website' });
