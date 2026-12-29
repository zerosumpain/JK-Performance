import { readFileSync } from 'node:fs';
import { requireCoach } from './access.mjs';
import { apkInfo } from './android.mjs';
import { siteCoachId } from './auth.mjs';
import { fail, raw, str } from './http.mjs';
import { aboutOf, questionsOf } from './landing.mjs';
import { mediaFilePath } from './media.mjs';
import { allPlansFor, coachOf, isPerSession, nowPence, planList } from './plans.mjs';
import { frequenciesOut, leadPrice, money, PER_WORDS, plural } from './prices.mjs';
import { hooks } from './registry.mjs';
import { coachSettings } from './settings.mjs';
import { word } from './sitekit.mjs';
import { typesFor } from './sessiontypes.mjs';
import { coachPref, newId, setCoachPref } from './store.mjs';

/**
 * The public page (/, drawn by landing.mjs): what it says and where that comes from.
 *
 * - Prices, plans, one-off packs and offers are read from the same tables and
 *   the same functions as the app's Plans and prices screen (planList, the
 *   `shop` hook), for someone who has not joined yet. Nothing is copied, so a
 *   change under Money › Plans & prices is on the page at the next visit.
 * - The words only the trainer can know (about, qualifications, where, what
 *   clients say, photos) are the coach pref `site.page`, edited in the studio.
 *   Whatever is empty is left off the page: never a made-up line in its place.
 * - It is the main coach's page. The demo coach stands in only on a server
 *   with no real coach yet (a local preview).
 */
const KEY = 'site.page';
const MAX_SERVICES = 12;
/**
 * The services the page starts with. The trainer rewords, reorders, adds and removes them. `price` is what stands beside one:
 * 'plan:<id>', 'pack:<id>' or 'type:<id>' (a session type), null for nothing, or 'auto', which only these first ones have:
 * the plainest price on sale that buys it.
 */
export const SERVICES = [
  { id: 'inperson', on: true, title: 'One to one', text: 'You and me, in person. I plan the session, coach every rep and change it on the spot when your body needs something different.' },
  { id: 'video', on: true, title: 'Live by video', text: 'The same attention through a screen. We train or talk live, wherever you are.' },
  { id: 'group', on: false, title: 'Small groups', text: 'Coached sessions with a few other people. Book a place in the app.' },
  { id: 'app', on: true, title: 'Your programme', text: 'Training written for you and sent to your phone, with every set, rep and load to hit. I adjust it from how your week went.' },
  { id: 'nutrition', on: true, title: 'Nutrition', text: 'Calorie and macro targets set for you, and a food log I review and answer.' }, // seen only while a plan on sale includes it
].map(s => ({ ...s, price: 'auto' }));
const isFirst = id => SERVICES.some(s => s.id === id);
export const QUESTIONS = [
  { q: 'How do I start?', a: 'Send me an enquiry. I read every one myself, and we talk about where you are and where you want to be before you pay for anything.' },
  { q: 'Do I need to be fit already?', a: 'No. The plan starts from where you are now and the days you can train, and it changes as you do.' },
  { q: 'Can I change plan or cancel?', a: 'Yes. Memberships renew until you cancel, and you can change or cancel whenever you like. You keep what you have paid for until it runs out.' },
  { q: 'What does the app do?', a: 'It holds your programme, your sessions, your habits and our messages, and you can log a workout with no signal.' },
  { q: 'Who sees my information?', a: 'You and me. Data from Apple Health or Health Connect stays private unless you choose to share it with me.' },
];
const LIMITS = { headline: 60, intro: 240, about: 1500, where: 160 };
export const EMPTY = { headline: '', intro: '', about: '', where: '', portrait: false, qualifications: [], services: null, quotes: [], photos: [], questions: null, instagram: '' };

const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x.q === b[i].q && x.a === b[i].a);
const saved = (db, coachId) => { const v = coachPref(db, coachId, KEY, null); return { ...EMPTY, ...(v && typeof v === 'object' ? v : {}) }; };
/** In the trainer's order. A page saved before they could be added holds changes to the first four by id, not a list. */
const servicesOf = page => (Array.isArray(page.services) ? page.services : SERVICES.map(s => ({ ...s, ...(page.services?.[s.id] ?? {}) })));
const ownImage = (db, coachId, id) => (id ? db.prepare("SELECT * FROM media WHERE id=? AND owner_id=? AND kind='image' AND ext IN ('jpg','png')").get(String(id), coachId) : null);

/** The images this page shows, and so the only ones /site/photo serves to strangers. */
function shown(db, coachId, page) {
  const face = page.portrait ? ownImage(db, coachId, coachSettings(db, coachId).avatarMediaId) : null;
  return { portrait: face, photos: page.photos.map(p => ({ ...p, media: ownImage(db, coachId, p.id) })).filter(p => p.media) };
}
const photoUrl = m => `/site/photo/${m.id}`;

// MARK: - Prices, as the app shows them

/** What a plan includes, in the app's words (includes() in app/src/lib/plans.ts): one that builds on the plan before it says so. */
export function includes(p, before, titles) {
  // "Everything in …" has to be true in the trainer's own order and words: the same or more sessions, counted the same way, and every line of theirs.
  const within = (a, b) => a.every(x => b.includes(x)), sessions = !!before && (!before.credits || (p.credits >= before.credits && p.creditsPer === before.creditsPer && JSON.stringify(p.creditTypes) === JSON.stringify(before.creditTypes)));
  // And there has to be something more: two plans that hold the same each say what that is.
  const more = !!before && (p.credits > before.credits || p.features.length > before.features.length || p.lines.length > before.lines.length);
  const builds = more && !isPerSession(p) && !isPerSession(before) && before.features.length > 2 && sessions && within(before.features, p.features) && within(before.lines, p.lines);
  const own = p.features.filter(f => !(p.credits && f === 'sessions') && !(builds && before.features.includes(f)));
  const kinds = p.sessionTypes?.length ? `: ${p.sessionTypes.map(t => t.name).join(' or ')}` : '';
  return [builds ? `Everything in ${before.name}` : null, p.credits ? `${plural(p.credits, 'session')} with JK ${PER_WORDS[p.creditsPer]}${kinds}` : null, ...own.map(f => titles.get(f)),
    ...p.lines.filter(t => !(builds && before.lines.includes(t)))].filter(Boolean);
}

/** Memberships, one-off packs and offers on sale to someone new, or to `visitor`. */
export function pricesFor(db, coachId, visitor = { id: null, role: 'client', coach_id: coachId }) {
  const { plans, features } = planList(db, coachId, visitor);
  const titles = new Map(features.map(f => [f.id, f.title]));
  const selling = plans.filter(p => p.id !== 'none' && p.listed !== false);
  const free = plans.find(p => p.id === 'none');
  const choice = frequenciesOut().filter(f => f.id !== 'adhoc' && selling.some(p => p.prices.some(x => x.every === f.id)));
  return {
    plans: selling.map((p, i) => {
      const has = includes(p, selling[i - 1], titles), on = has[0] === `Everything in ${selling[i - 1]?.name}` ? selling[i - 1] : null;
      // `on`: the plan this one builds on; `adds`: the features it brings that the other doesn't have (the plates on the page's price bar).
      const lead = leadPrice(p.prices)?.every ?? null; // the price it is known by; `prices` has them all
      return { ...p, perSession: isPerSession(p), lead, has, on: on?.id ?? null, adds: p.features.filter(f => (on ? !on.features.includes(f) || (f === 'sessions' && p.credits > on.credits) : true)), moreSessions: p.credits - (on?.credits ?? 0) };
    }),
    // The switch above the prices: how often someone can pay, when there is a choice of two or more. A plan without the one chosen shows its own.
    frequencies: choice.length > 1 ? choice.map(({ id, label, per }) => ({ id, label, per })) : [],
    free: { ...free, has: ['Free events and offers from JK', ...includes(free, undefined, titles)] },
    saving: Math.max(0, ...selling.filter(p => !isPerSession(p) && p.monthlyPence > 0 && p.annualPence > 0).map(p => Math.round(100 - (100 * p.annualPence) / (12 * p.monthlyPence)))),
    packs: hooks('shop').flatMap(([, fn]) => fn(db, coachId, visitor)),
    features,
  };
}

/**
 * What stands beside a service: {pence, per, text, onPhones} ("£45", "a session"), pence null when there is only a word ("Enquire"), or null for
 * nothing. A plan, pack or kind of session that is hidden or gone leaves nothing behind.
 */
export function serviceCost(service, { plans, packs }, types = []) {
  const [kind, id] = String(service.price ?? '').split(':'), same = (a, b) => a.trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  const said = (pence, per, onPhones = true) => ({ pence, per, text: pence ? `${money(pence)} ${per}` : per, onPhones });
  // A phone app may show the price of live coaching, not of a plan that is all in the app.
  const live = p => p.features.includes('sessions');
  const ofPlan = p => { const lead = p.prices.find(x => x.every === p.lead); return p.perSession ? said(p.sessionPence, 'a session') : lead.per ? said(lead.pence, same(p.name, service.title) ? lead.per : `${lead.per}, with ${p.name}`, live(p)) : said(null, lead.text, live(p)); };
  const ofPack = p => said(nowPence(p), p.sessions === 1 ? 'a session' : `for ${word(p.sessions)}`);
  if (kind === 'plan') { const p = plans.find(x => x.id === id); return p ? ofPlan(p) : null; }
  if (kind === 'pack') { const p = packs.find(x => x.id === id); return p ? ofPack(p) : null; }
  if (kind === 'type') { const t = types.find(x => x.id === id && x.active); return t?.pricePence ? said(t.pricePence, 'a session') : null; }
  if (kind !== 'auto') return null;
  const pack = k => { const p = packs.filter(x => x.bookingKind === k && (!x.types || x.types.some(t => t.id === k))).sort((a, b) => nowPence(a) - nowPence(b))[0]; return p && ofPack(p); };
  // A plan stands for a way of training only when its sessions can be had that way.
  const gives = (p, k) => !k || !p.creditTypes || types.some(t => t.active && t.kind === k && p.creditTypes.includes(t.id));
  const byPlan = (f, k) => { const fit = plans.filter(x => !x.perSession && x.features.includes(f) && gives(x, k)), p = fit.filter(x => x.monthlyPence > 0).sort((a, b) => a.monthlyPence - b.monthlyPence)[0] ?? fit[0]; return p && ofPlan(p); };
  const per = plans.find(p => p.perSession);
  return ({ inperson: () => (per && ofPlan(per)) || pack('inperson') || byPlan('sessions', 'inperson'), video: () => pack('video') || byPlan('sessions', 'video'), group: () => pack('group') || said(null, 'Book in the app'),
    app: () => byPlan('programme'), nutrition: () => byPlan('nutrition') }[service.id]?.() ?? null);
}
/** The services on the page, each with its `cost`. */
const servicesOn = (db, coachId, page, prices) => servicesOf(page).filter(s => s.on).map(s => ({ ...s, cost: serviceCost(s, prices, typesFor(db, coachId)) }))
  .filter(s => s.id !== 'nutrition' || s.price !== 'auto' || s.cost);

/** Everything the public page shows, or a page with only the prices when nobody coaches here yet. */
export function sitePage(db, config) {
  const coachId = siteCoachId(db, config);
  const page = coachId ? saved(db, coachId) : EMPTY;
  const { portrait, photos } = coachId ? shown(db, coachId, page) : { portrait: null, photos: [] };
  const prices = pricesFor(db, coachId);
  const token = config.androidDownloadToken, apk = token ? apkInfo(config) : null;
  return {
    url: (config.siteUrl || config.publicUrl || '').replace(/\/$/, ''), deskUrl: `${String(config.publicUrl || '').replace(/\/$/, '')}/desk`,
    headline: page.headline, intro: page.intro, about: page.about, where: page.where, qualifications: page.qualifications, quotes: page.quotes,
    portrait: portrait && photoUrl(portrait), photos: photos.map(p => ({ url: photoUrl(p.media), alt: p.alt })),
    services: servicesOn(db, coachId, page, prices), questions: page.questions ?? QUESTIONS, instagram: page.instagram,
    prices, payments: !!config.payments,
    enquiry: coachId ? hooks('enquiryForm').map(([, fn]) => fn(db, coachId)).find(Boolean) ?? null : null,
    app: { ios: config.iosAppUrl ?? null, android: apk ? { url: `/android/${token}/jk-performance.apk`, help: `/android/${token}`, version: apk.version ?? null, bytes: apk.bytes } : null },
  };
}

/**
 * GET /api/site: "About JK" in the app, for a client their own coach and for a coach themselves. Only what the public page says, so
 * nothing private can slip in here; an empty part is empty, but for `about`, where the page has words of its own.
 * `cost.onPhones` false is a price a phone app may not show (docs/APP-STORE.md).
 */
function aboutCoach(_req, ctx) {
  const { db, config, user } = ctx, coachId = coachOf(user) ?? siteCoachId(db, config);
  const page = coachId ? saved(db, coachId) : EMPTY, photos = coachId ? shown(db, coachId, page).photos : [];
  const prices = pricesFor(db, coachId, user.role === 'client' ? user : undefined), avatar = coachId && coachSettings(db, coachId).avatarMediaId;
  const services = servicesOn(db, coachId, page, prices);
  return {
    name: coachId ? db.prepare('SELECT name FROM users WHERE id=?').get(coachId).name : '',
    // The photo clients already see beside their messages, whether or not it is on the public page.
    avatarUrl: avatar ? `/api/media/${avatar}` : null,
    headline: page.headline, intro: page.intro, about: aboutOf({ about: page.about, services }), where: page.where, qualifications: page.qualifications, quotes: page.quotes, instagram: page.instagram,
    photos: photos.map(p => ({ url: photoUrl(p.media), alt: p.alt })),
    services: services.map(({ id, title, text, cost }) => ({ id, title, text, cost })),
    questions: questionsOf({ questions: page.questions ?? QUESTIONS, prices }),
  };
}

// MARK: - The images, without what the camera wrote about where and when

/** Which way up the camera was held (EXIF tag 0x0112, 2 to 8), or 1. */
function turnOf(app1) {
  if (app1.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
  const t = app1.subarray(6), le = t.toString('latin1', 0, 2) === 'II', u16 = i => (le ? t.readUInt16LE(i) : t.readUInt16BE(i));
  try {
    const dir = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
    for (let i = 0; i < u16(dir); i++) if (u16(dir + 2 + 12 * i) === 0x0112) { const v = u16(dir + 10 + 12 * i); return v >= 2 && v <= 8 ? v : 1; }
  } catch { /* cut short: as if it said nothing */ }
  return 1;
}
/** An EXIF block that says that and nothing else. */
const turned = v => Buffer.concat([Buffer.from([0xff, 0xe1, 0, 34]), Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0', 'latin1'), Buffer.from([v, 0, 0, 0, 0, 0, 0])]);

/**
 * A JPEG or PNG without its metadata: EXIF holds the place a phone photo was taken. A JPEG keeps which way up
 * it goes, or it would lie on its side, and its colour profile. It ends where the first picture ends: some phones
 * append a second one, with notes of its own.
 */
export function withoutMetadata(b, ext) {
  const out = [];
  if (ext === 'png') {
    out.push(b.subarray(0, 8));
    for (let i = 8; i + 12 <= b.length;) {
      const end = i + 12 + b.readUInt32BE(i), type = b.toString('latin1', i + 4, i + 8);
      if (!['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'].includes(type)) out.push(b.subarray(i, end));
      if (type === 'IEND') break;
      i = end;
    }
    return Buffer.concat(out);
  }
  out.push(b.subarray(0, 2));
  let turn = 1;
  for (let i = 2; i + 2 <= b.length;) {
    // Picture data runs to the next real marker: not a stuffed 0xFF, not a restart. (A progressive JPEG has several runs.)
    if (b[i] !== 0xff || b[i + 1] === 0 || (b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) {
      let end = i;
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== undefined && b[end + 1] !== 0 && b[end + 1] !== 0xff && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
      out.push(b.subarray(i, end));
      i = end;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd9) { out.push(b.subarray(i, i + 2)); break; }
    if (i + 4 > b.length) break;
    const end = i + 2 + b.readUInt16BE(i + 2), seg = b.subarray(i, end);
    if (marker === 0xe1 && turn === 1) turn = turnOf(seg.subarray(4));
    // Kept: APP0 (JFIF), APP14 (Adobe's colour transform) and, of APP2, only the colour profile: "MPF" there lists the appended pictures.
    const app = marker >= 0xe0 && marker <= 0xef;
    if (app ? marker === 0xe0 || marker === 0xee || (marker === 0xe2 && seg.toString('latin1', 4, 15) === 'ICC_PROFILE') : marker !== 0xfe) out.push(seg);
    i = end;
  }
  if (turn > 1) out.splice(1, 0, turned(turn));
  return Buffer.concat(out);
}

/** The public page's photos, for anyone; and, for someone signed in, those of their own coach (About in the app). */
function photo(_req, ctx) {
  const main = siteCoachId(ctx.db, ctx.config), own = coachOf(ctx.user);
  const on = id => { if (!id) return []; const { portrait, photos } = shown(ctx.db, id, saved(ctx.db, id)); return [portrait, ...photos.map(p => p.media)]; };
  const pub = on(main).find(x => x?.id === ctx.params.id), m = pub ?? (own === main ? null : on(own).find(x => x?.id === ctx.params.id));
  let body;
  try { body = m && withoutMetadata(readFileSync(mediaFilePath(ctx.config, m)), m.ext); } catch { body = null; }
  if (!body) return raw(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, 'Not found');
  // An hour, not for ever: a photo taken off the page should go soon.
  return raw(200, { 'content-type': m.mime, 'content-length': String(body.length), 'cache-control': `${pub ? 'public' : 'private'}, max-age=3600`, 'x-content-type-options': 'nosniff' }, body);
}

// MARK: - The studio's editor

function out(ctx) {
  const { db, config, user } = ctx, page = saved(db, user.id), url = String(config.siteUrl || config.publicUrl || '').replace(/\/$/, '');
  const pic = m => ({ id: m.id, url: `/api/media/${m.id}` });
  const prices = pricesFor(db, user.id), types = typesFor(db, user.id);
  const { photos } = shown(db, user.id, page), face = ownImage(db, user.id, coachSettings(db, user.id).avatarMediaId);
  return {
    page: { ...page, services: servicesOf(page), questions: page.questions ?? QUESTIONS, photos: photos.map(p => ({ ...pic(p.media), alt: p.alt })) },
    hasPortrait: !!face, live: siteCoachId(db, config) === user.id, url, limits: { ...LIMITS, services: MAX_SERVICES }, priceChoices: priceChoices(prices, types),
    // What 'auto' stands for beside each of the first services today, and which parts are still the standard ones.
    autoPrices: Object.fromEntries(SERVICES.map(s => [s.id, serviceCost(s, prices, types)?.text ?? null])), usual: { questions: !page.questions, services: !Array.isArray(page.services) },
  };
}
/** What can stand beside a service, on sale now: [{value, label}]. A saved choice that isn't here any more shows nothing on the page. */
function priceChoices({ plans, packs }, types) {
  return [...plans.map(p => ({ value: `plan:${p.id}`, label: `${p.name}, ${p.priceText[0].toLowerCase()}${p.priceText.slice(1)}` })), ...packs.map(p => ({ value: `pack:${p.id}`, label: `${p.name}, ${money(nowPence(p))}` })),
    ...types.filter(t => t.active && t.pricePence).map(t => ({ value: `type:${t.id}`, label: `${t.name}, ${money(t.pricePence)} a session` }))];
}

function get(_req, ctx) { requireCoach(ctx); return out(ctx); }

const list = (v, name, max, fn) => { if (!Array.isArray(v) || v.length > max) fail(400, `${name} must be a list of up to ${max}`); return v.map((x, i) => fn(x ?? {}, `${name} ${i + 1}`)); };

/** The price a service points at: something of this coach's own, on sale or not (hidden, it comes back when that does). */
function priceRef(db, coachId, ref, serviceId, name) {
  if (ref === null || ref === '') return null;
  if (ref === 'auto' && isFirst(serviceId)) return ref;
  const [kind, id] = String(ref).split(':');
  const has = { plan: () => id !== 'none' && allPlansFor(db, coachId).some(p => p.id === id), pack: () => !!db.prepare('SELECT 1 FROM packages WHERE id=? AND coach_id=?').get(id ?? '', coachId), type: () => typesFor(db, coachId, { gone: true }).some(t => t.id === id) }[kind]?.();
  return has ? ref : fail(400, `${name} price isn't one of yours any more. Choose another, or none`);
}

/** PUT /api/coach/site: any of the page's parts. A part left out stays; an empty one comes off the page. */
function put(_req, ctx) {
  requireCoach(ctx);
  const { db, user, body: b } = ctx, page = saved(db, user.id);
  for (const [k, max] of Object.entries(LIMITS)) if (b[k] !== undefined) page[k] = str(b[k] ?? '', k, { max, min: 0 });
  if (b.portrait !== undefined) { if (typeof b.portrait !== 'boolean') fail(400, 'portrait must be true or false'); page.portrait = b.portrait; }
  if (b.qualifications !== undefined) page.qualifications = list(b.qualifications, 'qualifications', 8, (x, n) => str(typeof x === 'string' ? x : null, n, { max: 100 }));
  if (b.quotes !== undefined) page.quotes = list(b.quotes, 'quotes', 8, (x, n) => ({ text: str(x.text, `${n} text`, { max: 400 }), name: str(x.name, `${n} name`, { max: 60 }) }));
  if (b.questions !== undefined) page.questions = b.questions === null ? null : list(b.questions, 'questions', 12, (x, n) => ({ q: str(x.q, `${n} question`, { max: 120 }), a: str(x.a, `${n} answer`, { max: 700 }) }));
  // Saved as they were given: still the standard set, which keeps the answer about single sessions and any later wording.
  if (page.questions && sameSet(page.questions, QUESTIONS)) page.questions = null;
  if (b.services !== undefined) {
    // The whole list, in order: one left out is removed, one without an id is new. null puts the first ones back.
    const own = servicesOf(page);
    page.services = b.services === null ? null : list(b.services, 'services', MAX_SERVICES, (s, n) => {
      const was = own.find(x => x.id === s.id), id = was?.id ?? (isFirst(s.id) ? s.id : newId('sv'));
      return { id, on: s.on !== false, title: str(s.title, `${n} name`, { max: 40 }), text: str(s.text ?? '', `${n} text`, { max: 240, min: 0 }), price: priceRef(db, user.id, s.price === undefined ? was?.price ?? null : s.price, id, n) };
    });
    if (page.services && new Set(page.services.map(s => s.id)).size !== page.services.length) fail(400, 'The same service is there twice');
  }
  if (b.photos !== undefined) {
    page.photos = list(b.photos, 'photos', 8, (x, n) => {
      if (!ownImage(db, user.id, x.id)) fail(400, `${n} isn't one of your JPEG or PNG photos`);
      return { id: x.id, alt: str(x.alt ?? '', `${n} description`, { max: 140, min: 0 }) };
    });
  }
  if (b.instagram !== undefined) {
    const name = str(b.instagram ?? '', 'instagram', { max: 120, min: 0 }).replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?].*$/, '');
    if (name && !/^[A-Za-z0-9_.]{1,30}$/.test(name)) fail(400, 'That doesn’t look like an Instagram name');
    page.instagram = name;
  }
  setCoachPref(db, user.id, KEY, page);
  return out(ctx);
}

export function siteRoutes(r) {
  r.add('GET', '/api/coach/site', get);
  r.add('PUT', '/api/coach/site', put);
  r.add('GET', '/api/site', aboutCoach);
  r.add('GET', '/site/photo/:id', photo, { public: true });
}
