import { asset } from './siteassets.mjs';

/**
 * What every public page is made of ("Cast iron"): the document, the logo, the
 * header and foot, prices as big numbers, plates on a bar, and the enquiry form.
 * The home page is landing.mjs; the short pages are pages.mjs; the enquiry
 * page is features/leads.mjs. Looks live in server/site/*.css, and none of it
 * needs inline styles, so every page can refuse them.
 */
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const gbp = p => `£${(p / 100).toLocaleString('en-GB', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Fits a price to its column: how much room it takes, in digits (the pence are set small). */
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "three", then figures past ten. */
export const word = n => WORDS[n] ?? String(n);
export const digits = p => { const [a, b] = gbp(p).split('.'); return Math.min(9, Math.max(2, Math.ceil(a.replace(',', '').length + (a.includes(',') ? 0.4 : 0) + (b ? 1.1 : 0)))); };
export const num = p => { const [a, b] = gbp(p).split('.'); return `<span class="num n${digits(p)}">${a}${b ? `<sup>.${b}</sup>` : ''}</span>`; };

// The logo as outlines: "JK." in Inter Display ExtraBold, tracked -0.04em. The full stop is part of it.
const J = 'M272.9 738.5Q155.8 738.5 90.6 677.3Q25.4 616 25.4 501.7V448.5H189V503.2Q189 546.1 210.7 569.1Q232.4 592 270.5 592Q308.6 592 330.1 569.1Q351.6 546.1 351.6 503.2V0H527.3V506.1Q527.3 617.9 460.4 678.2Q393.6 738.5 272.9 738.5Z';
const K = 'M580.1 727.3V0H755.9V324.5Q780.8 293.2 806.2 261.7Q831.6 230.2 857 199L1019.6 0H1226.1L962.9 313.2L1236.4 727.3H1035.2L848.2 431.9L755.9 542.2V727.3Z';
export const mark = (c = '') => `<svg class="mark${c ? ` ${c}` : ''}" viewBox="25.4 0 1393.2 738.5" width="1393" height="738" aria-hidden="true"><path class="j" d="${J}"/><path class="k" d="${K}"/><circle class="dot" cx="1326.7" cy="644.6" r="92" fill="url(#chrome)"/></svg>`;
const DEFS = '<svg class="defs" width="0" height="0" aria-hidden="true"><defs><linearGradient id="chrome" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="130" y2="738"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".5" stop-color="#F1F1F1"/><stop offset=".8" stop-color="#BEBEBE"/><stop offset="1" stop-color="#DADADA"/></linearGradient></defs></svg>';
export const TICK = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 10.5l4.6 4.7L17 5.4" fill="none" stroke="currentColor" stroke-width="3"/></svg>';

export const plate = (label, c = '') => `<div class="pl${c ? ` ${c}` : ''}"><span>${esc(label)}</span></div>`;

/** The security policy of a public page: our own files, and nothing written into the page but `hashes`. */
export const csp = ({ scripts = "'none'", form = "'self'" } = {}) =>
  `default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; script-src ${scripts}; form-action ${form}; frame-ancestors 'none'; base-uri 'none'`;

/** A whole document. `head` holds what only that page needs; `title` and `description` are escaped here. */
export function doc({ title, description = '', css = [], head = '', body, robots = 'noindex' }) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>${description ? `<meta name="description" content="${esc(description)}">` : ''}<meta name="robots" content="${robots}"><meta name="theme-color" content="#0A0A0A"><meta name="format-detection" content="telephone=no">
<link rel="preload" href="${asset('jk-cast.woff2')}" as="font" type="font/woff2" crossorigin>${['cast.css', ...css].map(f => `<link rel="stylesheet" href="${asset(f)}">`).join('')}
<link rel="icon" href="${asset('icon.svg')}" type="image/svg+xml"><link rel="icon" href="${asset('icon-48.png')}" sizes="48x48" type="image/png"><link rel="apple-touch-icon" href="${asset('icon-180.png')}">
${head}</head><body>${DEFS}<a class="skip" href="#main">Skip to the page</a>
${body}</body></html>`;
}

/**
 * Cloudflare swaps addresses for "[email protected]" and a script that puts them back, which these pages'
 * security policy blocks, so nobody could read one, ours or one the trainer typed. Everything between
 * these comments is left alone: every public page puts its words inside them.
 */
export const plainMail = html => `<!--email_off-->${html}<!--/email_off-->`;
export const mailto = (c, button = '') => `<a${button ? ` class="${button}"` : ''} href="mailto:${esc(c.supportEmail)}">${button ? '<span>' : ''}${esc(c.supportEmail)}${button ? '</span>' : ''}</a>`;

/** The foot of every page. `extra` links go before the small print. */
export const foot = (extra = '') => `<div class="end"><a href="/" aria-label="JK Performance, home">${mark()}</a><p>trainwithjk.com</p><nav aria-label="Small print">${extra}<a href="/privacy">Privacy</a><a href="/support">Help</a></nav></div>`;

/** A short page: the logo, a title at poster scale, then whatever it has to say. `links: false` for pages nobody should wander from. */
export const shortPage = ({ title, body, css = [], links = true, robots, description, tone = '', head = '' }) => doc({ title: `${title} · JK Performance`, description, css: ['pages.css', ...css], robots, head,
  body: `<header class="head"><a class="home" href="/" aria-label="JK Performance, home">${mark()}</a>${links ? '<a class="in back" href="/">Back to the site</a>' : ''}</header>
<main id="main" class="short${tone ? ` ${tone}` : ''}">${plainMail(body)}</main><footer>${foot()}</footer>` });

/** A bar with plates on it, for a page with one thing to say: bare while there is nothing, loaded when something has arrived. */
export const bar = (labels = []) => `<div class="bar rest" aria-hidden="true"><i class="col in1"></i>${labels.map((l, i) => plate(l, i === labels.length - 1 ? 'st' : '')).join('')}${labels.length ? '<i class="col out"></i>' : ''}</div>`;

// MARK: - The enquiry form

const group = (name, type, legend, opts, chosen) => `<fieldset class="pick" id="f-${name}"><legend>${legend}</legend>${opts.map(([v, l, extra = '']) =>
  `<label><input type="${type}" name="${name}" value="${esc(v)}"${chosen(v) ? ' checked' : ''}${extra}><span>${esc(l)}</span></label>`).join('')}</fieldset>`;

/**
 * The form the trainer set up (features/leads.mjs says what it asks and checks what comes back).
 * `form`: slug, fields, interests [value, label, £ a month, {frequency: what it costs, in words}], experience, times, budget, consent.
 * `values` and `bad` (field names) bring back a form that needs fixing.
 */
export function enquiryForm(form, { values = {}, bad = [], ref = '', campaign = '', plates = {}, ask = true, check = true } = {}) {
  const v = k => esc(values[k] ?? ''), wrong = k => (bad.includes(k) ? ' aria-invalid="true" aria-describedby="form-errors"' : ''), has = k => form.fields.includes(k);
  const picked = new Set(values.times ?? []), interest = values.interest ?? '';
  const optional = ' <em>optional</em>';
  const wants = [['', 'Not sure yet'], ...form.interests].map(([k, l, , cost]) => [k, l, [['plates', plates[k]?.join('|')], ['costs', cost && Object.keys(cost).length ? JSON.stringify(cost) : '']].filter(([, x]) => x).map(([n, x]) => ` data-${n}="${esc(x)}"`).join('')]);
  const known = wants.some(([k]) => k === interest) ? interest : '';
  return `<form class="form" method="post" action="/enquire/${esc(form.slug)}"${check ? '' : ' novalidate'}>
<label for="f-name">Your name<input class="field" id="f-name" type="text" name="name" required maxlength="80" autocomplete="name" value="${v('name')}"${wrong('name')}></label>
<div class="two"><label for="f-email">Email<input class="field" id="f-email" type="email" name="email" required maxlength="190" autocomplete="email" value="${v('email')}"${wrong('email')}></label>
<label for="f-phone">Phone${optional}<input class="field" id="f-phone" type="tel" name="phone" maxlength="24" autocomplete="tel" value="${v('phone')}"${wrong('phone')}></label></div>
${ask && form.interests.length ? (wants.length <= 10 ? group('interest', 'radio', 'What are you interested in?', wants, k => k === known)
    : `<label for="f-interest">What are you interested in?<select class="field" id="f-interest" name="interest">${wants.map(([k, l, x]) => `<option value="${esc(k)}"${k === known ? ' selected' : ''}${x}>${esc(l)}</option>`).join('')}</select></label>`) : ''}
${has('goal') ? `<label for="f-goal">What would you like to change?${optional}<textarea class="field" id="f-goal" name="goal" rows="4" maxlength="1000">${v('goal')}</textarea></label>` : ''}
${has('experience') ? group('experience', 'radio', `Your training so far${optional}`, form.experience, k => values.experience === k) : ''}
${has('times') ? group('times', 'checkbox', `When suits you to train?${optional}`, form.times, k => picked.has(k)) : ''}
${has('budget') && form.budget.length ? group('budget', 'radio', `Budget${optional}`, form.budget, k => values.budget === k) : ''}
<div class="hp" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
${ref ? `<input type="hidden" name="ref" value="${esc(ref)}">` : ''}${campaign ? `<input type="hidden" name="campaign" value="${esc(campaign)}">` : ''}${values.term ? `<input type="hidden" name="term" value="${esc(values.term)}">` : ''}
<label class="consent" for="f-consent"><input type="checkbox" id="f-consent" name="consent" value="yes" required${values.consent ? ' checked' : ''}${wrong('consent')}><span>${esc(form.consent)}</span></label>
<button class="btn btn-ink lit send" type="submit"><span>Send enquiry</span></button>
${ref ? '<p class="aside">Referred by a friend? Your referral code is included, so they get the credit.</p>' : ''}</form>`;
}
