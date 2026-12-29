import { createHash } from 'node:crypto';
import { asset } from './siteassets.mjs';
import { DEFAULT_PLANS, FEATURES, nowPence } from './plans.mjs';
import { frequency, PER_WORDS } from './prices.mjs';
import { QUESTIONS } from './site.mjs';
import { csp, digits, doc, enquiryForm, esc, foot, gbp, mailto, mark, num, plainMail, plate, TICK, word } from './sitekit.mjs';

/**
 * The home page (/), drawn from sitePage() and nothing else: every price, plan,
 * pack and offer is the one the app shows, and whatever the trainer has not
 * filled in is left out. ("Cast iron": the logo is a weight plate, and coaching
 * is loading a bar.)
 *
 * It is complete without a script: how often to pay is a row of radios, questions
 * are <details>, the form posts. home.js and intro.js add only movement, and
 * the page is finished at every moment without them.
 */
const DEFAULT_HEADLINE = 'Train with JK.';
// Asked as the page is made: site.mjs, where the questions are, imports this file too.
const isRenewal = x => QUESTIONS.includes(x) && /renew until/.test(x.a);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = d => { const [, m, day] = d.split('-').map(Number); return `${day} ${MONTHS[m - 1]}`; };
const paras = t => t.split(/\n+/).map(s => s.trim()).filter(Boolean).map(s => `<p>${esc(s)}</p>`).join('');
const button = (href, label, c = '', extra = '') => `<a class="btn${c ? ` ${c}` : ''}" href="${esc(href)}"${extra}><span>${label}</span></a>`;

/** Our own pictures: AVIF where it is understood, WebP where it is not. */
const plateImg = (name, sizes, { lazy = false } = {}) => `<picture><source type="image/avif" srcset="${[720, 1100, 1400].map(n => `${asset(`${name}-${n}.avif`)} ${n}w`).join(',')}" sizes="${sizes}"><img src="${asset(`${name}-1400.webp`)}" srcset="${asset(`${name}-720.webp`)} 720w,${asset(`${name}-1400.webp`)} 1400w" sizes="${sizes}" width="1400" height="1400" alt=""${lazy ? ' loading="lazy" decoding="async"' : ' fetchpriority="high"'}></picture>`;
const bigPlate = (sizes, o) => `${plateImg('plate', sizes, o)}<div class="turn">${plateImg('plate-letters', sizes, o)}</div>`;

// MARK: - Words that depend on what is on sale

/** "in person and by video": the ways the trainer has switched on. */
function ways(s) {
  const on = new Set(s.services.map(x => x.id)), w = [on.has('inperson') && 'in person', on.has('video') && 'by video'].filter(Boolean);
  return w.length ? w.join(' and ') : '';
}
/** The standard plan words speak of "your coach"; this page is the coach speaking. Words the trainer wrote are never touched. */
const mine = t => t.replace(/a plan that is written for them, with a coach a message away/, 'a plan that is written for them, with me a message away').replace(/\byour coach\b/g, 'me');
const pitchOf = p => (DEFAULT_PLANS.some(d => d.pitch === p.pitch) ? mine(p.pitch) : p.pitch);
const hasOf = p => p.has.map(t => (t === 'Message your coach' ? 'Message me' : t.replace(/^(\d+ sessions?) with JK\b/, '$1 with me')));

const defaultIntro = s => `One to one coaching${ways(s) ? `, ${ways(s)}` : ''}. Your plan, your sessions and your messages with me, in one app.`;

/** A default set of questions gains the one about single sessions while they are on sale. */
export function questionsOf(s) {
  if (s.questions !== QUESTIONS) return s.questions;
  const { plans, packs } = s.prices, per = plans.find(p => p.perSession), pays = f => plans.some(p => p.prices.some(f)), ends = 'A plan with one payment ends by itself, and nothing else is taken.';
  // The answer about cancelling says what is true of what is on sale: a plan that renews, one that ends by itself, or neither (then it isn't asked).
  const list = QUESTIONS.flatMap(x => (!isRenewal(x) ? [x] : per || pays(p => p.monthlyPence > 0) ? [pays(p => p.every === 'once') ? { ...x, a: `${x.a} ${ends}` } : x]
    : pays(p => p.every === 'once') ? [{ q: 'Do I need to cancel?', a: `No. ${ends}` }] : []));
  if (!per) return list;
  const days = per.maxPerWeek === 1 ? 'one day' : `up to ${word(per.maxPerWeek)} days`;
  const q = { q: 'Can I just book sessions?', a: `Yes, at ${gbp(per.sessionPence)} a session. Pick ${days} a week, and each month you pay for the sessions those days give you.${packs.length ? ' Or buy a pack, with no membership.' : ''}` };
  return [...list.slice(0, 2), q, ...list.slice(2)];
}

// MARK: - Prices

const SHORT = Object.fromEntries(FEATURES.map(f => [f.id, f.short]));
const MOST = 9; // plates a bar has room for
/** The plates a plan puts on the bar: what it has that the one before it hasn't. A line in the trainer's own words is a plate too, and says so when it fits. */
const platesOf = p => [...p.adds.map(f => (f !== 'sessions' ? SHORT[f] ?? f : p.perSession || !p.credits ? '1:1 sessions' : p.on && p.moreSessions < p.credits ? `${p.moreSessions} more ${p.moreSessions === 1 ? 'session' : 'sessions'}` : `${plural(p.credits, 'session')} ${PER_WORDS[p.creditsPer]}`))
  .sort((a, b) => /sessions?/.test(b) - /sessions?/.test(a)), ...p.lines.map(t => (t.length <= 16 ? t.replace(/[.]$/, '') : ''))].slice(0, MOST);
/** Each plate with its label at a size that stays on it: a phone's plates are the short ones (home.css has the same sizes), so a long line there is set smaller, or the plate goes without. */
const STEP = [60, 60, 60, 60, 40, 40, 32, 26, 23, 20];
function drawnPlates(labels, tone) {
  return labels.map((t, i) => {
    const room = (350 - i * STEP[labels.length]) * 0.6 - 8, long = ems(t);
    return plate(long * 13 > room ? '' : t, [tone, long * 15 > room && 'sm-l'].filter(Boolean).join(' '));
  }).join('');
}
/** Everything someone on this plan has, for the bar beside the form: a richer plan keeps the plates of the one it builds on. */
const allPlates = (p, plans) => [...(p.on ? allPlates(plans.find(x => x.id === p.on), plans).filter(t => !/sessions?$/.test(t)) : []), ...platesOf(p).map(t => (/session/.test(t) && p.credits ? plural(p.credits, 'session') : t))];

const until = o => (o?.endsOn ? ` Until ${longDay(o.endsOn)}.` : '');
/** Where "choose this" goes: the form's own page, with the choice and how often they would pay made already. */
const chooseHref = (s, interest, term) => (s.enquiry ? `/enquire/${s.enquiry.slug}?interest=${encodeURIComponent(interest)}&term=${term}` : '#enquire');

/** One price: the figure, what it is for, and the plan's other prices in words beside it. */
function costOf(p, x) {
  const others = p.prices.filter(o => o !== x), or = others.length > 2 ? `and ${word(others.length)} other ways to pay` : others.map(o => `or ${o.text}`).join(' ');
  const [unit, note] = x.every !== 'adhoc' ? [x.per, x.every === 'once' ? 'paid once, then it ends' : ''] : x.show === 'from' ? ['and up', 'paid as you go'] : x.show === 'session' ? [x.per, 'paid as you go'] : ['', 'Ask me for a price'];
  const deal = x.offer ? `<p class="deal">${esc(x.offer.name)}: ${x.every === 'once' ? x.offer.text : `${gbp(x.offer.pence)} for your ${frequency(x.every)?.first ?? 'first payment'}, then ${gbp(x.pence)}`}.${until(x.offer)}</p>` : '';
  return `<div class="t t-${x.every}${x.every === p.lead ? ' lead' : ''}"><p class="cost">${x.pence ? num(x.pence) : `<span class="num says">${esc(x.text)}</span>`}<span>${unit}<small>${[note, or].filter(Boolean).join(', ')}</small></span></p>${deal}</div>`;
}

function planColumn(s, p, i, all) {
  const wide = all.length > 3 && all.length % 2 === 1 && i === all.length - 1; // two by two, and one left over: it takes the whole row
  const plates = platesOf(p), saves = p.prices.filter(x => x.saving);
  // One more plate slides on for a way of paying that costs less: what it saves.
  const save = saves.length ? `<div class="pl sv${p.featured ? '' : ' st'}">${saves.map((x, k) => `<span class="t-${x.every}${k === saves.length - 1 ? ' lead' : ''}">Save ${x.every === 'year' ? gbp(x.saving.pence) : `${x.saving.pct}%`}</span>`).join('')}</div>` : '';
  // p-: it has this price, so shows it when it is asked for; a plan without it goes on showing its own first one. s-: and that one saves.
  const has = [...p.prices.map(x => ` p-${x.every}`), ...saves.map(x => ` s-${x.every}`)].join('');
  return `<article class="plan${p.featured ? ' top' : ''}${wide ? ' wide' : ''}${has}" id="plan-${esc(p.id)}">
<div class="bar c${plates.length}" aria-hidden="true">${i === 0 ? '<i class="col in1"></i>' : ''}${drawnPlates(plates, p.featured && 'st')}${save}${i === all.length - 1 ? '<i class="col out"></i>' : ''}</div>
<div class="plate"><header><h3 class="cast">${esc(p.name)}</h3>${p.featured ? '<b class="pop">Most popular</b>' : ''}</header>
${p.prices.map(x => costOf(p, x)).join('')}
${p.pitch ? `<p class="for">${esc(pitchOf(p))}</p>` : ''}
<ul>${hasOf(p).map((x, k) => `<li${k === 0 && p.on ? ' class="all"' : ''}>${TICK}<span>${esc(x)}</span></li>`).join('')}</ul>
${button(chooseHref(s, `plan:${p.id}`, p.lead), `${p.prices[0]?.show === 'ask' ? 'Ask about' : 'Choose'} ${esc(p.name)}`, p.featured ? 'btn-ink lit' : '', ` data-want="plan:${esc(p.id)}"`)}</div></article>`;
}

/** A figure's width in ems of the price lettering: how far each character of it goes (measured from the font). */
const DIGIT = [0.732, 0.372, 0.582, 0.632, 0.662, 0.632, 0.662, 0.572, 0.632, 0.652];
function wide(pence) {
  const [pounds, rest = ''] = gbp(pence).slice(1).split('.');
  return 0.692 + [...pounds].reduce((w, c) => w + (DIGIT[c] ?? 0.192), 0) + (rest ? 0.125 + [...rest].reduce((w, c) => w + DIGIT[c] * 0.49, 0) : 0);
}
/** The size a figure needs: by how many characters it has, or the next that is wide enough where its digits are wide ones ("£240"). Each holds --m × .6 ems (home.css). */
const HOLDS = { 3: 2.1, 4: 2.4, 5: 3, 6: 3.66, 7: 4.02, 8: 4.62, 9: 5.22 };
const sizeOf = pence => { let n = Math.max(3, digits(pence)); while (n < 9 && HOLDS[n] < wide(pence)) n++; return n; };

/** How often to show the prices: only the ways that change something, so none when every plan has one price. `size` is what the widest figure that way needs. */
function termsFor(s, monthly) {
  const shown = (p, every) => p.prices.find(x => x.every === every) ?? p.prices.find(x => x.every === p.lead);
  const size = every => Math.max(3, ...monthly.map(p => shown(p, every)?.pence).filter(Boolean).map(sizeOf));
  const list = s.prices.frequencies.filter(f => monthly.some(p => p.prices.length > 1 && p.prices.some(x => x.every === f.id)));
  const first = (list.find(f => f.id === 'month') ?? list.find(f => monthly.some(p => p.prices.length > 1 && p.lead === f.id)))?.id ?? null;
  return { first, size: size(first), list: list.map(f => {
    const off = monthly.flatMap(p => (p.prices.length > 1 ? p.prices.filter(x => x.every === f.id).map(x => x.saving?.pct ?? 0) : [])), best = Math.max(0, ...off);
    return { ...f, size: size(f.id), save: best && list.length <= 3 ? `, save ${off.every(x => x === best) ? '' : 'up to '}${best}%` : '' };
  }) };
}
const termSwitch = ({ list, first }) => (list.length < 2 ? '' : `<fieldset class="term${list.length > 2 ? ' lots' : ''}"><legend class="vh">Show prices</legend>${list.map(f => `<label><input class="m${f.size}" type="radio" name="term" value="${f.id}"${f.id === first ? ' checked' : ''}><span>${f.label}${f.save}</span></label>`).join('')}</fieldset>`);

const WITH = { programme: 'your programme', messaging: 'messages', habits: 'daily habits', progress: 'progress', checkin: 'a weekly check-in', nutrition: 'nutrition coaching', priority: 'priority support', guides: 'guides' };
function perSessionRow(s, p) {
  const extras = p.features.filter(f => f !== 'sessions').map(f => WITH[f]).filter(Boolean), and = extras.length ? `${extras.slice(0, -1).join(', ')}${extras.length > 1 ? ' and ' : ''}${extras.at(-1)} included.` : '';
  return `<div class="row"><h3 class="cast">${esc(p.name)}</h3><p>${esc(pitchOf(p))} ${p.maxPerWeek > 1 ? `Up to ${word(p.maxPerWeek)} days a week.` : 'One day a week.'}${and ? ` ${and[0].toUpperCase()}${and.slice(1)}` : ''}${p.lines.map(t => ` ${esc(t.replace(/[.]$/, ''))}.`).join('')}</p>
<div class="amt">${num(p.sessionPence)}<small>a session, billed monthly</small></div>${button(chooseHref(s, `plan:${p.id}`, 'session'), `Choose this<span class="vh">: ${esc(p.name)}</span>`, p.featured ? 'btn-steel lit' : '', ` data-want="plan:${esc(p.id)}"`)}</div>`;
}

const packLine = p => `${plural(p.sessions, 'session')}${p.countsFor ? ` ${p.countsFor}` : ''}. Use ${p.sessions === 1 ? 'it' : 'them'} within ${p.validDays} days.`;
function packItem(s, p) {
  const now = nowPence(p);
  return `<li>${num(now)}<b>${esc(p.name)}</b>${now < p.pricePence ? `<p class="off">${esc(p.offer.name)}, usually <s>${gbp(p.pricePence)}</s>.${until(p.offer)}</p>` : ''}${p.description ? `<p>${esc(p.description)}</p>` : ''}<p>${esc(packLine(p))}</p>
<a href="${esc(chooseHref(s, `pack:${p.id}`, 'pack'))}" data-want="pack:${esc(p.id)}">Ask for this<span class="vh">: ${esc(p.name)}</span></a></li>`;
}

function prices(s) {
  const { plans, packs, free } = s.prices, monthly = plans.filter(p => !p.perSession), per = plans.filter(p => p.perSession);
  if (!plans.length && !packs.length) return '';
  const terms = termsFor(s, monthly);
  const stacked = monthly.length > 1 && monthly.slice(1).every(p => p.on), app = s.app.ios || s.app.android;
  const items = packs.length + 1, pays = f => monthly.some(p => p.prices.some(f)), renews = per.length || pays(x => x.monthlyPence > 0), ends = pays(x => x.every === 'once');
  const byCard = plans.filter(p => p.buyable);
  // True of what is on sale: plans that renew, ones that end by themselves, ones paid for as you go, or a mix.
  const stop = renews ? `Change or cancel whenever you like.${ends ? ' A plan with one payment ends by itself.' : ''}` : ends ? 'Nothing renews: a plan with one payment ends by itself.' : pays(x => x.show === 'session') ? 'Pay for each session as you go. Nothing renews, so there is nothing to cancel.' : 'We agree each payment before you make it.';
  return `<section class="prices" id="prices"><div class="hd"><h2 class="cast land">Prices.</h2>${termSwitch(terms)}</div>
${plans.length ? `<p class="sub">${stacked ? 'Each plan includes the one before it. ' : ''}${stop}</p>` : ''}
${monthly.length ? `<div class="load ${monthly.length > 3 ? 'many' : `k${monthly.length}`}${monthly.some(p => p.name.length > 16) ? ' tall' : ''} m${terms.size}">${monthly.map((p, i) => planColumn(s, p, i, monthly)).join('\n')}</div>` : ''}
${per.map(p => perSessionRow(s, p)).join('')}
${packs.length ? `<h3 class="cast mini">Buy once</h3>` : ''}
<ul class="packs rule${packs.length ? '' : ' alone'} x${Math.min(items, 9)}">${packs.map(p => packItem(s, p)).join('')}<li class="free"><span class="num n4">Free</span><b>Just looking</b><p>${esc(free.pitch || free.detail)}</p>${app ? '<a href="#client">Get the app</a>' : '<a href="#enquire">Ask me about it</a>'}</li></ul>
${s.payments && byCard.length + packs.length ? `<p class="how">Pay by card${byCard.every(p => p.soldOnPhones) ? ' in the app when you join' : ''}. Stripe takes the payment, so your card details never reach me.</p>` : ''}</section>`;
}

// MARK: - The other sections

/** How wide a line sets, in ems of the poster lettering (measured from the font, a little over rather than under). */
const ems = t => [...t].reduce((w, c) => w + (/[mwMW@%—]/.test(c) ? 1.02 : /[A-Z0-9&+=$£<>#~?€]/.test(c) ? 0.74 : /[iIjl.,:;'’!|]/.test(c) ? 0.25 : /[frtJ1\-()"“”*/ ]/.test(c) ? 0.42 : 0.66), 0);
/** A short headline on two lines as even as its words allow, so it can be set as large as the logo it stands in for. */
function inTwo(t) {
  const words = t.split(/\s+/), cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
  return cuts.sort((a, b) => Math.max(...a.map(ems)) - Math.max(...b.map(ems)))[0] ?? [t];
}

function hero(s, sells) {
  const intro = s.intro || defaultIntro(s), own = s.headline && s.headline !== DEFAULT_HEADLINE ? s.headline : null;
  const lines = own && own.length <= 18 ? inTwo(own) : null;
  const size = lines ? ` own s e${Math.min(26, Math.max(3, Math.ceil(2 * Math.max(...lines.map(ems)))))}` : own ? (own.length <= 36 ? ' own m' : ' own l') : '';
  return `<section class="hero${size}${intro.length > 130 ? ' talk' : ''}" id="top">
<div class="disc" aria-hidden="true"><div class="heft"><div class="roll">${bigPlate('(max-width:820px) min(132vw,72vh),min(72vw,112vh)')}<b></b></div></div></div>
<div class="lock">${own ? `<h1 class="cast"><span>${lines ? lines.map(l => `<b>${esc(l)}</b>`).join(' ') : esc(own)}</span></h1>` : `<h1><span class="vh">Train with JK.</span><span class="cast tw" aria-hidden="true"><i>Train with</i></span>${mark('big')}</h1>`}</div>
<div class="sill${sells ? '' : ' one'}"><p>${esc(intro)}</p>${sells ? '<a href="#prices" class="blk">See prices</a>' : ''}<a href="#enquire" class="blk go lit"><span>Enquire</span></a></div>
</section>`;
}

function services(s) {
  const list = s.services;
  return `<section class="say" id="coaching"><h2 class="cast"><span>I write your training,</span> <span>coach you through it,</span> <span>and change it when life gets in the way.</span></h2>
${list.length ? `<ul class="rack rule">${list.map(x => { const p = x.cost; return `<li><h3 class="cast">${esc(x.title)}</h3><p>${esc(x.text)}</p>${p ? `<div class="amt">${p.pence ? num(p.pence) : ''}<small>${esc(p.per)}</small></div>` : '<div></div>'}</li>`; }).join('')}</ul>` : ''}</section>`;
}

const collar = c => `<i class="col ${c}"></i>`;
const three = plate('Strength', 'a') + plate('Food', 'b') + plate('Sleep', 'c');
const METHOD = `<section class="method" id="method"><h2 class="vh">How it works: Plan, Act, Review</h2>
<article class="step s1"><div class="tx"><h3 class="cast">Plan.</h3><p>We sit down and decide what matters this season. A few plain sentences and three priorities. Everything you do after that has a reason.</p></div>
<div class="bar" aria-hidden="true">${collar('in1')}${three}</div></article>
<article class="step s2"><div class="tx"><h3 class="cast">Act.</h3><p>Open the app and do today’s session, one exercise at a time, with my cues beside each lift. Log the sets. Tick off the habits in between.</p></div>
<div class="bar" aria-hidden="true">${collar('in1')}${three}${collar('out')}</div></article>
<article class="step s3"><div class="tx"><h3 class="cast">Review.</h3><p>You look back first: how it felt, what you kept, what slipped. Then we agree a few commitments, and those shape the week ahead.</p></div>
<div class="bar" aria-hidden="true">${collar('in1')}${three}${plate('Next week', 'd st')}${collar('out')}</div></article></section>`;

/** What the trainer wrote about themselves, or what is said until they do. The app's About JK says the same (site.mjs). */
export const aboutOf = s => s.about || `I coach people one to one${ways(s) ? `, ${ways(s)}` : ''}. I write the plan, I coach you through the sessions, and then we look honestly at how it went and set the next week.\nYou don’t need to be fit to start. Tell me where you are now and we begin there.`;

function me(s) {
  const about = paras(aboutOf(s));
  const facts = [...(s.where ? [`<li><b>Where I coach</b><span>${esc(s.where)}</span></li>`] : []), ...s.qualifications.map(q => `<li>${esc(q)}</li>`)];
  return `<section class="me${s.about.length > 420 ? ' much' : ''}" id="jk"><div class="tx"><h2 class="cast land">I’m JK.</h2>${about}${facts.length ? `<ul class="facts">${facts.join('')}</ul>` : ''}${button('#enquire', 'Tell me about you', 'btn-ink lit')}</div>
${s.portrait ? `<div class="face"><img src="${esc(s.portrait)}" width="1024" height="1024" alt="JK" loading="lazy" decoding="async"></div>` : `<div class="stand" aria-hidden="true">${bigPlate('min(96vw,860px)', { lazy: true })}</div>`}</section>`;
}

const photos = s => (s.photos.length ? `<section aria-label="Photos"><ul class="shots x${s.photos.length}">${s.photos.map(p => `<li><img src="${esc(p.url)}" alt="${esc(p.alt)}" loading="lazy" decoding="async"></li>`).join('')}</ul></section>` : '');
const quotes = s => (s.quotes.length ? `<section class="words" id="clients"><h2 class="cast land">In their words.</h2><ul class="x${Math.min(s.quotes.length, 9)}">${s.quotes.map(q => `<li class="rule"><blockquote>“${esc(q.text.replace(/^["“”']+|["“”']+$/g, ''))}”</blockquote><cite>${esc(q.name)}</cite></li>`).join('')}</ul></section>` : '');

const phone = (f, title, line, alt) => `<figure class="ph"><div class="body"><i></i><picture><source type="image/avif" srcset="${asset(`app-${f}.avif`)}"><img src="${asset(`app-${f}.webp`)}" width="640" height="1385" alt="${alt}" loading="lazy" decoding="async"></picture></div><figcaption><b>${title}</b>${line}</figcaption></figure>`;
/** Which phones it can be had on today, in words that are true today. */
const onPhones = ({ ios, android }) => (ios && android ? 'For iPhone and Android, and it works with no signal.' : `It works with no signal. ${android ? 'On Android now, iPhone coming soon' : ios ? 'On iPhone now, Android coming soon' : 'Coming soon to iPhone and Android'}.`);
const APP = s => `<section class="app" id="app"><div class="hd"><h2 class="cast land">All of it on your phone.</h2><p>Your workouts, your sessions and a direct line to me. ${onPhones(s.app)}</p></div>
<div class="phones" tabindex="0" role="group" aria-label="Screens from the app">${phone('plan', 'Plan', 'What we agreed, in plain words', 'The Plan screen: this season’s direction and what matters most')}
${phone('workout', 'Train', 'Every set, rep and load, with my cue', 'A workout: goblet squat, three sets of eight, with a cue from JK')}
${phone('jk', 'Ask', 'One thread, straight to me', 'Messages with JK')}
${phone('review', 'Review', 'My feedback, and the week ahead', 'The Review screen: feedback from JK and the week ahead')}</div><p class="note">Screens show a made-up client.</p></section>`;

const ask = s => { const list = questionsOf(s); return list.length ? `<section class="ask" id="questions"><h2 class="cast land">Questions.</h2><p class="else">Something else?${button('#enquire', 'Ask me')}</p><div class="rule">${list.map(({ q, a }, i) => `<details${i === 0 ? ' open' : ''}><summary><span>${esc(q)}</span><i aria-hidden="true"></i></summary>${paras(a)}</details>`).join('')}</div></section>` : ''; };

function enquire(s, config) {
  const f = s.enquiry;
  const interestPlates = Object.fromEntries([
    ...s.prices.plans.map(p => [`plan:${p.id}`, allPlates(p, s.prices.plans)]),
    ...s.prices.packs.map(p => [`pack:${p.id}`, Array.from({ length: Math.min(p.sessions, 10) }, (_, i) => `${i + 1}`)])]);
  return `<section class="enq" id="enquire"><div class="tx"><h2 class="cast land">Tell me what you want to change.</h2>
${f?.intro && f.ownIntro ? `<p class="lead">${esc(f.intro)}</p>` : ''}<ol class="rule"><li><b>You ${f ? 'send this' : 'write to me'}.</b> It comes straight to me.</li><li><b>I read it and reply.</b> We find a time to talk.</li><li><b>You decide.</b> Nothing to pay until you do.</li></ol>${f ? '<div class="rig" aria-hidden="true" hidden></div>' : ''}</div>
${f ? `<div><p class="chose" id="chose" role="status"></p>${f.demo ? '<p class="banner">This is a demo. It shows the form but does not take enquiries.</p><br>' : ''}${enquiryForm(f, { plates: interestPlates })}</div>`
    : `<div class="mailme"><p>Send me an email. Say where you are now, what you want to change and when you can train.</p>${mailto(config, 'btn btn-ink lit')}</div>`}</section>`;
}

function footer(s) {
  const { ios, android } = s.app;
  const get = [ios ? button(ios, 'Download for iPhone', 'btn-steel') : button('/ios', 'iPhone, coming soon'),
    android ? button(android.url, 'Download for Android', 'btn-steel', ' rel="nofollow" download') : '<span class="btn soon">Android, coming soon</span>'].join('');
  const how = ios && android ? 'Download it and sign in there.' : ios || android ? `Download it for ${ios ? 'iPhone' : 'Android'} and sign in there. The ${ios ? 'Android' : 'iPhone'} app is on its way.` : 'The downloads will be here as soon as they’re ready.';
  const meta = android ? `<p class="meta">Android: ${android.version ? `version ${esc(android.version)}, ` : ''}${(android.bytes / 1048576).toFixed(1)} MB. <a href="${esc(android.help)}" rel="nofollow">How to install it</a></p>` : '';
  const insta = s.instagram ? `<a href="https://www.instagram.com/${esc(s.instagram)}/" rel="noopener me">Instagram</a>` : '';
  return `<footer id="signin"><div class="gate"><h2 class="cast">Already training with me?</h2><div class="doors"><div id="client"><b class="cast">Clients</b><span>Everything is in the app. ${how}</span><p>${get}</p>${meta}</div><div><b class="cast">Coach</b><span>The studio, for running the coaching.</span><p>${button(s.deskUrl, 'Coach sign in')}</p></div></div></div>${foot(insta)}</footer>`;
}

// MARK: - What search engines and share previews read

function jsonLd(s, description) {
  const org = `${s.url}/#jk`, offers = [
    // One payment has no unit; "from" is a least price; "ask me" is not an offer with a price, so it isn't one here.
    ...s.prices.plans.flatMap(p => (p.perSession ? [[p.name, p.sessionPence, 'session']] : p.prices.filter(x => x.pence).map(x => [p.name, x.pence, x.show === 'session' ? 'session' : frequency(x.every).per?.replace(/^(an?|every) /, '') ?? null, x.show === 'from'])))
      .map(([name, pence, unitText, from]) => { const price = (pence / 100).toFixed(2); return { '@type': 'Offer', name, priceCurrency: 'GBP', ...(from ? { priceSpecification: { '@type': 'PriceSpecification', minPrice: price, priceCurrency: 'GBP' } }
        : { price, ...(unitText ? { priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'GBP', unitText } } : {}) }) }; }),
    ...s.prices.packs.map(p => ({ '@type': 'Offer', name: p.name, price: (p.pricePence / 100).toFixed(2), priceCurrency: 'GBP' }))];
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [
    { '@type': 'Organization', '@id': org, name: 'JK Performance', url: `${s.url}/`, logo: `${s.url}${asset('icon-512.png')}`, image: `${s.url}${asset('share.jpg')}`, ...(s.instagram ? { sameAs: [`https://www.instagram.com/${s.instagram}/`] } : {}) },
    { '@type': 'WebSite', '@id': `${s.url}/#site`, url: `${s.url}/`, name: 'JK Performance', inLanguage: 'en-GB', publisher: { '@id': org } },
    { '@type': 'Service', name: 'One to one coaching', serviceType: 'Personal training', description, provider: { '@id': org }, ...(s.where ? { areaServed: s.where } : {}), ...(offers.length ? { offers } : {}) },
  ] }).replace(/</g, '\\u003c');
}

/** {html, csp} for `s` = sitePage(db, config). */
export function landingPage(s, config) {
  const own = s.headline && s.headline !== DEFAULT_HEADLINE, title = own ? `${s.headline.replace(/[.!?]$/, '')}. JK Performance` : 'Train with JK. One to one coaching';
  const intro = s.intro || `One to one coaching with JK${ways(s) ? `, ${ways(s)}` : ''}, with your plan, sessions and messages in one app. See what is included and what it costs.`;
  const description = intro.length > 165 ? `${intro.slice(0, 160).replace(/\s+\S*$/, '')}…` : intro;
  const ld = jsonLd(s, description), share = `${s.url}${asset('share.jpg')}`, sells = s.prices.plans.length + s.prices.packs.length > 0;
  const meta = [['og:type', 'website'], ['og:site_name', 'JK Performance'], ['og:locale', 'en_GB'], ['og:url', `${s.url}/`], ['og:title', title], ['og:description', description], ['og:image', share], ['og:image:width', '1200'], ['og:image:height', '630'], ['og:image:alt', 'The JK. logo beside a cast iron weight plate']];
  const html = doc({
    title, description, css: ['home.css'], robots: 'index,follow,max-image-preview:large',
    head: `<link rel="canonical" href="${esc(s.url)}/">${meta.map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join('')}<meta name="twitter:card" content="summary_large_image">
<script src="${asset('intro.js')}"></script><script type="module" src="${asset('home.js')}"></script><script type="application/ld+json">${ld}</script>`,
    body: `<header class="head"><a class="home" href="#top" aria-label="JK Performance, top of the page">${mark()}</a>
<nav aria-label="Page"><a href="#coaching">Coaching</a><a href="#method">Method</a><a href="#app">The app</a>${sells ? '<a href="#prices">Prices</a>' : ''}${s.questions.length ? '<a href="#questions">Questions</a>' : ''}</nav>
<a class="in" href="#signin">Sign in</a><a class="btn btn-steel sm lit" href="#enquire"><span>Enquire</span></a></header>
<main id="main">${plainMail([hero(s, sells), services(s), METHOD, me(s), photos(s), quotes(s), APP(s), prices(s), ask(s), enquire(s, config)].join('\n'))}</main>
${footer(s)}`,
  });
  return { html, csp: csp({ scripts: `'self' 'sha256-${createHash('sha256').update(ld).digest('base64')}'` }) };
}
