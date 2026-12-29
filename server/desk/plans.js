/*
 * Plans & prices (Money › Plans & prices): the coach's own list of plans. They
 * add, name, price, reorder, take off sale and delete them, and say what each
 * one includes; the website and the apps show it as soon as it is saved. What
 * a price or an allowance says comes from the server (server/prices.mjs), and
 * from plan-words.js while it is still being typed. One-off session packs are
 * under the plans.
 */
import {
  addTo, api, busy, button, confirmBox, failed, fault, field, fill, h, icon, isSimple, link, planPlates, route,
  sheet, state, switchRow, toast,
} from './core.js';
import { moneyTabs, packageSheet } from './f-billing.js';
import { packWords, typesPick } from './f-billing-common.js';
import { allowance, compared, lead, priceParts, priceWords } from './plan-words.js';
import { moneyInput, pageHead, rowList, segmentedNav, skeleton } from './ui.js';

const perSession = p => p.pricing === 'perSession', isFree = p => p.id === 'none', asYouGo = p => p.prices[0]?.every === 'adhoc';
const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;

// MARK: - The page

/** How a plan stands with the trainer: who is on it and where it is sold. */
const standing = p => (isFree(p) ? ['Everyone starts here'] : [
  p.inUse ? `${people(p.inUse)} on it` : 'Nobody on it yet',
  !p.listed ? 'Not on sale' : p.soldOnPhones ? 'On your website and in the app' : 'On your website, not in the app',
]);
const editBtn = (p, onEdit, cls = '') => h('button', { type: 'button', class: `btn ${cls}`, 'aria-label': `Edit ${p.name}`, onclick: () => onEdit(p) }, 'Edit');

/** A figure as large as its column can hold. */
const figure = t => h('div', { class: `num pl-big n${Math.min(9, t.length)}` }, t);
/** A plan's prices: the one it is known by drawn big, the others after it. */
function priceLines(prices, freqs) {
  const first = lead(prices, freqs), { big, per } = priceParts(first, freqs), rest = prices.filter(x => x !== first).map(x => priceWords(x, freqs));
  return [figure(big),
    per || rest.length ? h('p', { class: 'pl-per' }, h('b', null, per), rest.length ? ` or ${rest.join(' or ')}` : '') : first.every === 'adhoc' ? h('p', { class: 'pl-per' }, 'Each payment is agreed first') : null];
}
/** What a plan holds, in the order the website reads it: sessions, what is ticked, then the trainer's own words. */
const holds = (p, features, sessions) => [sessions, ...features.filter(f => p.features.includes(f.id) && !(sessions && f.id === 'sessions')).map(f => f.title), ...p.lines].filter(Boolean);
const ticks = list => h('ul', { class: 'pl-has' }, list.map(t => h('li', null, icon('check', 18), h('span', null, t))));

/** A plan as a column, the way the website shows it; the most popular one is the steel slab. */
const planCol = (p, { features, frequencies }, onEdit) => h('article', { class: `pl-col${p.featured ? ' steel' : ''}${p.listed ? '' : ' off'}` },
  h('h2', { class: 'pl-top' }, planPlates(p.id, p.name)),
  p.featured ? h('span', { class: 'pl-badge pl-tab' }, 'Most popular') : null,
  priceLines(p.prices, frequencies),
  p.detail ? h('p', { class: 'pl-say' }, p.detail) : null,
  ticks(holds(p, features, p.sessionsText)),
  h('p', { class: 'pl-stand' }, standing(p).join('. ')),
  editBtn(p, onEdit, p.featured ? 'ink' : ''));

/** A plan on one line: the free one, the one paid by the session, and all of them when there are too many for columns. */
function planLine(p, freqs, onEdit) {
  const first = isFree(p) || perSession(p) ? null : lead(p.prices, freqs), { big, per } = first ? priceParts(first, freqs) : {}, more = p.prices.length - 1;
  return h('article', { class: `pl-line${isFree(p) || p.listed ? '' : ' off'}` },
    h('div', { class: 'pl-line-name' }, h('h2', null, first ? planPlates(p.id, p.name) : p.name, p.featured ? h('span', { class: 'pl-badge' }, 'Most popular') : null), p.detail ? h('p', { class: 'muted m0' }, p.detail) : null),
    h('p', { class: 'muted m0 pl-stand' }, standing(p).join('. ')),
    h('div', { class: 'pl-line-price' }, isFree(p) ? h('b', { class: 'num' }, 'Free') : [h('b', { class: 'num' }, first ? big : priceParts({ every: 'adhoc', show: 'session', pence: p.sessionPence }, freqs).big),
      h('span', { class: 'muted' }, first ? [per || 'as you go', more > 0 ? `${more} more ${more === 1 ? 'price' : 'prices'}` : null].filter(Boolean).join(', ') : `a session, up to ${p.maxPerWeek} a week`)]),
    editBtn(p, onEdit, 'small'));
}

/** A one-off pack, with its switch for the website and the app. */
function packCol(p, onEdit, onShow) {
  return h('article', { class: 'pl-pack' },
    figure(priceParts({ every: 'adhoc', show: 'session', pence: p.pricePence }, []).big),
    h('h3', null, p.name),
    h('p', { class: 'muted m0' }, `${packWords(p)} ${p.sold} sold.`),
    switchRow('On sale', p.listed, (_on, box) => onShow(p, box), { detail: 'On your website and in the app' }),
    editBtn(p, onEdit, 'small'));
}

// MARK: - Changing one, or adding one

/** What someone reads for this plan on the website, drawn live from the form. */
function preview(p, { features, frequencies }) {
  const sold = isFree(p) ? null : !p.listed ? 'Not on sale: only the people already on it see it.' : p.features.includes('sessions') && !asYouGo(p) ? 'On your website and in the app.'
    : asYouGo(p) ? 'On your website. People ask you about it, and you agree each payment with them.'
      : 'On your website. Apple and Google only let the phone apps sell plans that include 1:1 sessions, so people ask you for this one.';
  return h('div', { class: 'pl-preview' },
    h('div', { class: 'ui-eyebrow' }, 'What people see'),
    h('div', { class: 'pl-top' }, h('h2', null, p.name || 'No name yet'), p.featured && !isFree(p) ? h('span', { class: 'pl-badge' }, 'Most popular') : null),
    isFree(p) ? figure('Free') : perSession(p) ? priceLines([{ every: 'adhoc', show: 'session', pence: p.sessionPence }], frequencies) : priceLines(p.prices, frequencies),
    p.pitch ? h('p', { class: 'muted m0' }, p.pitch) : null,
    ticks(holds(p, features, perSession(p) ? `Up to ${p.maxPerWeek} ${p.maxPerWeek === 1 ? 'session' : 'sessions'} a week` : allowance(p.credits, p.creditsPer))),
    sold ? h('p', { class: 'pl-where' }, icon(p.listed ? 'language' : 'visibility_off', 18), h('span', null, sold)) : null);
}

/** What a new plan starts as: a monthly price to fill in, and what most coaching has in it. */
const BLANK = { id: null, name: '', detail: '', pitch: '', prices: [{ every: 'month', pence: null }], credits: 0, creditsPer: 'month', creditTypes: null, featured: false, listed: true,
  pricing: 'monthly', features: ['programme', 'messaging', 'progress'], lines: [], inUse: 0 };
/** The next way to pay to offer: the ones people ask for first. */
const NEXT = ['month', 'year', 'quarter', 'week', 'once', 'fourWeeks', 'twoWeeks', 'halfYear'];

/** The form for one plan (null: a new one). Resolves with the server's new list, or undefined. */
function editPlan(plan, ctx) {
  const { features, frequencies, limits, types, canAddPerSession } = ctx, v = structuredClone(plan ?? BLANK), free = isFree(v);
  return sheet(plan ? `Edit ${plan.name}` : 'Add a plan', (body, close) => {
    const status = h('div', { role: 'status' }), side = h('div', { class: 'pl-side' }), cost = h('div'), inside = h('div', { class: 'pl-boxes' });
    const input = (key, attrs) => h('input', { value: v[key] ?? '', ...attrs, oninput: e => { v[key] = e.target.value; } });
    const name = input('name', { maxlength: '30', placeholder: 'What you call it' });

    // How they pay. What was typed for one way is kept while another is looked at.
    let how = perSession(v) ? 'session' : asYouGo(v) ? 'adhoc' : 'set', note = '';
    const set = how === 'set' ? v.prices : [{ every: 'month', pence: null }], own = how === 'adhoc' ? v.prices[0] : { every: 'adhoc', show: 'ask', pence: null };
    const fields = new Map(); // price → its box, for pointing at the one that is wrong
    const amount = (p, key, label) => { const el = moneyInput({ value: p[key] ?? null, label }); el.input.addEventListener('input', () => { p[key] = el.pence(); }); fields.set(p, el.input); return field(label, el); };
    const choice = (label, options, value, onPick) => field(label, h('select', { onchange: e => { onPick(e.target.value); drawCost(); } }, options.map(([k, l]) => h('option', { value: k, selected: k === value }, l))));

    const priceRow = p => {
      const taken = new Set(set.filter(x => x !== p).map(x => x.every)), says = h('p', { class: 'pl-hint muted', hidden: true });
      p.says = () => { const t = compared(p, set, frequencies); says.textContent = t && `${t}.`; says.hidden = !t; };
      return h('div', { class: 'pl-price' },
        h('div', { class: `pl-price-in${p.every === 'once' ? ' once' : ''}` },
          choice('How often', frequencies.filter(f => f.id !== 'adhoc' && !taken.has(f.id)).map(f => [f.id, f.label]), p.every, x => { p.every = x; if (x === 'once') p.lasts ??= { count: 12, unit: 'week' }; }),
          amount(p, 'pence', 'Price'),
          p.every === 'once' ? field('It lasts', h('div', { class: 'pl-lasts' },
            h('input', { type: 'number', min: '1', max: p.lasts.unit === 'week' ? '104' : '24', step: '1', value: String(p.lasts.count ?? ''), 'aria-label': 'How long it lasts', oninput: e => { p.lasts.count = Number(e.target.value); } }),
            h('select', { 'aria-label': 'Weeks or months', onchange: e => { p.lasts.unit = e.target.value; } }, [['week', 'weeks'], ['month', 'months']].map(([k, l]) => h('option', { value: k, selected: k === p.lasts.unit }, l))))) : null),
        set.length > 1 ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove the ${frequencies.find(f => f.id === p.every).label.toLowerCase()} price`, onclick: () => { set.splice(set.indexOf(p), 1); drawCost(); } }, icon('close', 18)) : null,
        p.every === 'once' ? h('p', { class: 'pl-hint muted' }, 'Paid once. It ends by itself, and nothing else is taken.') : says);
    };
    function drawCost() {
      fields.clear();
      const next = NEXT.find(x => !set.some(p => p.every === x));
      if (how === 'set') v.prices = set;
      if (how === 'adhoc') v.prices = [own];
      v.pricing = how === 'session' ? 'perSession' : 'monthly';
      if (how === 'session') { v.prices = []; v.sessionPence ??= null; v.maxPerWeek ??= 3; if (!v.features.includes('sessions')) v.features.push('sessions'); }
      const ways = [['set', 'A set price'], ['adhoc', 'As you go'], ...(!plan && canAddPerSession ? [['session', 'By the session']] : [])];
      const seg = plan && perSession(plan) ? null : segmentedNav(ways, how, x => { how = x; drawCost(); cost.querySelector('.ui-seg .sel')?.focus(); }, { label: 'How they pay' });
      fill(cost, h('h3', { class: 'pl-inc' }, 'What it costs'), seg,
        how === 'set' ? [set.map(priceRow), next ? button(h('span', { class: 'row gap4' }, icon('add', 18), 'Add another way to pay'), () => { set.push({ every: next, pence: null, ...(next === 'once' ? { lasts: { count: 12, unit: 'week' } } : {}) }); drawCost(); fields.get(set.at(-1))?.focus(); }, { small: true }) : null]
          : how === 'adhoc' ? [h('p', { class: 'pl-hint muted' }, 'You agree each payment with them, then send an invoice or record it here. Nothing is taken by itself.'),
            h('div', { class: 'grid2' }, choice('What people see', [['ask', '“Enquire”'], ['from', 'A price it starts from'], ['session', 'A price for each session']], own.show, x => { own.show = x; }), own.show === 'ask' ? null : amount(own, 'pence', 'Price'))]
            : [h('p', { class: 'pl-hint muted' }, 'They pick the days they train. On the 1st of each month they pay for the sessions those days give.'),
              h('div', { class: 'grid2' }, amount(v, 'sessionPence', 'Price for one session'), choice('Most days a week', [1, 2, 3, 4, 5].map(n => [String(n), String(n)]), String(v.maxPerWeek), x => { v.maxPerWeek = Number(x); }))],
        plan?.inUse ? h('p', { class: 'pl-hint muted' }, 'People already on it keep the price they joined on. A new price is for whoever joins next.') : null);
      drawInside();
      redraw();
    }

    // What is in it: the parts the app gives them, sessions with how many, and the trainer's own lines.
    const wholePlan = () => how === 'set' && set.length === 1 && set[0].every === 'once';
    const count = h('input', { type: 'number', min: '0', max: '200', step: '1', value: String(v.credits), oninput: e => { v.credits = Math.round(Number(e.target.value)); } });
    function sessionsIn() {
      if (v.creditsPer === 'plan' && !wholePlan()) { v.creditsPer = 'month'; note = 'This now counts by the month, because the plan no longer has just one payment. Check the number.'; }
      const pers = [['week', 'a week'], ['month', 'a month'], ...(wholePlan() ? [['plan', 'in the whole plan']] : [])];
      return h('div', { class: 'pl-sess' },
        h('div', { class: 'grid2' }, field('How many', count), field('How often', h('select', { onchange: e => { v.creditsPer = e.target.value; note = ''; redraw(); } }, pers.map(([k, l]) => h('option', { value: k, selected: k === v.creditsPer }, l))))),
        note ? h('p', { class: 'pl-hint strong' }, note) : how === 'adhoc' ? h('p', { class: 'pl-hint muted' }, 'Leave it at 0 if you charge for each one.') : null,
        types.filter(t => t.active).length > 1 || v.creditTypes ? h('div', { class: 'field' }, h('label', null, 'Which sessions'), typesPick(types, v.creditTypes, x => { v.creditTypes = x; redraw(); })) : null);
    }
    function drawInside() {
      fill(inside, features.map(f => {
        const must = f.id === 'sessions' && how === 'session', on = v.features.includes(f.id);
        const box = h('input', { type: 'checkbox', checked: on, disabled: must, onchange: e => {
          v.features = features.map(x => x.id).filter(id => (id === f.id ? e.target.checked : v.features.includes(id)));
          if (f.id !== 'sessions' || free) return;
          v.credits = e.target.checked && how === 'set' ? 4 : 0; count.value = String(v.credits); note = '';
          drawInside();
          inside.querySelector('[data-f=sessions]')?.focus();
        }, 'data-f': f.id });
        return [h('label', { class: 'pl-box' }, box, h('span', null, h('span', { class: 'strong' }, f.title), h('span', { class: 'muted' }, f.detail))), f.id === 'sessions' && on && !free && how !== 'session' ? sessionsIn() : null];
      }));
    }
    const lines = rowList(v.lines, x => { const el = h('input', { value: x ?? '', maxlength: String(limits.line), placeholder: 'A plan for race day', 'aria-label': 'In your own words' }); return { el, read: () => el.value.trim() }; },
      { add: 'Add another line', first: 'Add a line of your own', max: limits.lines });

    const what = () => ({
      name: v.name.trim(), detail: v.detail.trim(), pitch: v.pitch.trim(), features: v.features, lines: lines.read(),
      ...(free ? {} : { featured: v.featured, listed: v.listed }),
      ...(free ? {} : how === 'session' ? { sessionPence: v.sessionPence, maxPerWeek: v.maxPerWeek } : {
        prices: v.prices.map(p => ({ every: p.every, ...(p.every === 'adhoc' ? { show: p.show } : {}), ...(p.show === 'ask' ? {} : { pence: p.pence }), ...(p.every === 'once' ? { lasts: p.lasts } : {}) })),
        credits: v.credits, creditsPer: v.creditsPer, creditTypes: v.creditTypes }),
    });
    /** What is not finished yet: [what to do about it, where], or null. */
    function unfinished(x) {
      if (!x.name) return ['Give the plan a name.', name];
      for (const [p, key] of how === 'session' ? [[v, 'sessionPence']] : free ? [] : v.prices.filter(p => p.show !== 'ask').map(p => [p, 'pence'])) {
        const least = how === 'session' ? 100 : 30, most = how === 'session' ? 50_000 : 1_000_000;
        if (!Number.isFinite(p[key]) || p[key] === null) return ['Put in a price in pounds, like 59 or 59.50.', fields.get(p)];
        if (p[key] < least || p[key] > most) return [`A price can be from ${priceWords({ every: 'adhoc', show: 'from', pence: least }, []).slice(5)} to ${priceWords({ every: 'adhoc', show: 'from', pence: most }, []).slice(5)}.`, fields.get(p)];
        const longest = p.lasts?.unit === 'month' ? 24 : 104;
        if (p.every === 'once' && !(Number.isInteger(p.lasts.count) && p.lasts.count >= 1 && p.lasts.count <= longest)) return [`Say how long it lasts, from 1 to ${longest} ${p.lasts.unit}s.`, cost.querySelector('.pl-lasts input')];
      }
      if (!x.features.length && !x.lines.length) return ['Say what the plan includes: tick something, or write a line of your own.', inside.querySelector('input')];
      if (!free && how !== 'session' && x.features.includes('sessions')) {
        if (how === 'set' && !(x.credits > 0)) return ['Say how many 1:1 sessions are in it, or untick them.', count];
        const most = x.creditsPer === 'plan' ? 200 : 31;
        if (!(x.credits >= 0 && x.credits <= most)) return [`It can be up to ${most} sessions.`, count];
      }
      return null;
    }

    function redraw() {
      for (const p of set) p.says?.();
      fill(side, preview({ ...v, name: v.name.trim(), pitch: v.pitch.trim(), lines: lines.read() }, ctx));
    }
    for (const type of ['input', 'change', 'ui-change']) body.addEventListener(type, redraw);

    addTo(body, h('div', { class: 'pl-edit' },
      h('div', null,
        field('Name', name),
        field('In a few words', input('detail', { maxlength: '90', placeholder: 'A plan and weekly feedback' }), 'Beside the name in the app.'),
        field('Who it’s for', h('textarea', { maxlength: '400', oninput: e => { v.pitch = e.target.value; } }, v.pitch), 'A sentence or two, under the price on your website.'),
        free ? h('p', { class: 'muted pl-hint' }, 'This is what someone has before they join. It is always free.') : cost,
        h('h3', { class: 'pl-inc' }, 'What’s in it'), inside,
        h('h3', { class: 'pl-inc' }, 'In your own words'), h('p', { class: 'pl-hint muted' }, 'Anything else they get, one thing on each line.'), lines.el,
        free ? null : h('div', { class: 'pl-boxes pl-sold' },
          switchRow('On sale', v.listed, on => { v.listed = on; }, { detail: 'Off: nobody new can join, and people already on it keep it.' }),
          switchRow('Mark it “Most popular”', v.featured, on => { v.featured = on; }, { detail: 'One plan at a time can have the mark.' })),
        status),
      side));
    if (free) drawInside();
    drawCost();
    const was = JSON.stringify(what());
    close.changed = () => JSON.stringify(what()) !== was;
    if (!plan) requestAnimationFrame(() => name.focus());

    const send = (method, path, x) => api(method, path, x).catch(err => { throw err.status === 404 ? new Error('This plan has been deleted since you opened it. Close this and look at the page again.') : err; });
    const save = button(plan ? 'Save' : 'Add the plan', async () => {
      const x = what(), wrong = unfinished(x);
      if (wrong) { fault(status, ...wrong); return; }
      const out = await busy(save, status, () => (plan ? send('PUT', `/api/coach/plans/${encodeURIComponent(plan.id)}`, x) : send('POST', '/api/coach/plans', { ...x, ...(how === 'session' ? { pricing: 'perSession' } : {}) })));
      if (out) close({ ...out, said: plan ? `${x.name} saved` : `${x.name} added` });
    }, { kind: 'primary' });
    const del = plan && !free ? h('button', { type: 'button', class: 'btn text danger', onclick: async () => { const out = await deletePlan(plan, del); if (out) close(out); } }, 'Delete') : null;
    return h('div', { class: 'spread' }, del ?? h('span'), h('div', { class: 'row' }, button('Cancel', () => close.leave()), save));
  }, { wide: true });
}

/** Delete a plan nobody is on; for one that somebody is on, say who, and offer to stop selling it. Resolves with the new list, or nothing. */
async function deletePlan(plan, btn) {
  const path = `/api/coach/plans/${encodeURIComponent(plan.id)}`;
  if (plan.canDelete && !(await confirmBox(`Delete ${plan.name}?`, { ok: 'Delete', danger: true, detail: 'It goes from your website and the app straight away. Your past payments keep its name.' }))) return null;
  btn.disabled = true;
  try {
    return { ...await api('DELETE', path), said: `${plan.name} deleted` };
  } catch (err) {
    if (err.status !== 409) { toast(err.message, { error: true }); return null; }
    if (!plan.listed) { await confirmBox('This one has to stay for now', { ok: 'OK', cancel: 'Close', detail: err.message.replace(/ Stop selling it.*$/, ' It is already off sale, so nobody new can join. You can delete it when nobody is on it.') }); return null; }
    if (!(await confirmBox(`Stop selling ${plan.name}?`, { ok: 'Stop selling it', detail: err.message.replace(/ Stop selling it instead: they/, ' It can’t be deleted while it’s in use. If you stop selling it, they') }))) return null;
    try { return { ...await api('PUT', path, { listed: false }), said: `${plan.name} is off sale` }; } catch (e) { toast(e.message, { error: true }); return null; }
  } finally { btn.disabled = false; }
}

/** The order plans are read in, everywhere. The free one keeps its place. */
function orderSheet(list) {
  const own = list.filter(p => !isFree(p));
  return sheet('Change the order', (body, close) => {
    const status = h('div', { role: 'status' }), box = h('ul', { class: 'pl-order' }), was = own.map(p => p.id).join();
    const move = (i, d) => { own.splice(i + d, 0, own.splice(i, 1)[0]); draw(); const at = box.children[i + d]; (at.querySelector(`[data-d="${d}"]:not(:disabled)`) ?? at.querySelector('button:not(:disabled)')).focus(); };
    const arrow = (p, i, d) => h('button', { type: 'button', class: 'icon-btn', 'data-d': String(d), 'aria-label': `Move ${p.name} ${d < 0 ? 'up' : 'down'}`, disabled: !own[i + d], onclick: () => move(i, d) }, icon(d < 0 ? 'arrow_upward' : 'arrow_downward', 18));
    const draw = () => fill(box, own.map((p, i) => h('li', null, h('span', { class: 'grow' }, h('span', { class: 'ui-name' }, p.name), h('span', { class: 'muted' }, p.priceText)), arrow(p, i, -1), arrow(p, i, 1))));
    close.changed = () => own.map(p => p.id).join() !== was;
    draw();
    body.append(h('p', { class: 'muted m0' }, 'Your website, the app and the enquiry form read them from the top.'), box, status);
    const save = button('Save', async () => {
      const ids = own.map(p => p.id);
      ids.splice(list.findIndex(isFree), 0, 'none');
      const out = await busy(save, status, () => api('PUT', '/api/coach/plans/order', { ids }));
      if (out) close({ ...out, said: 'New order saved' });
    }, { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close.leave()), save);
  });
}

// MARK: - Route

route('/business/plans', async (el, _params, view) => {
  const body = h('div');
  addTo(el,
    pageHead({ eyebrow: 'Business', title: isSimple() ? 'Money' : 'Plans & prices', sub: 'What you sell and what it costs. Your website and the app change as soon as you save.',
      actions: isSimple() ? [] : [link('/billing', { class: 'btn' }, icon('receipt_long', 18), 'Billing'), link('/revenue', { class: 'btn' }, icon('trending_up', 18), 'Revenue')] }),
    isSimple() ? moneyTabs('plans') : null, body);

  const draw = async () => {
    fill(body, h('div', { class: 'pl-cols' }, [0, 1, 2].map(() => h('div', { class: 'pl-col' }, skeleton('card', { rows: 6 })))));
    try {
      const [ctx, { packages }, { types }] = await Promise.all([api('GET', '/api/coach/plans'), api('GET', '/api/billing/packages'), api('GET', '/api/session-types')]);
      if (view.fresh()) show({ ...ctx, types }, packages);
    } catch (err) {
      if (view.fresh()) fill(body, failed(err, () => draw()));
    }
  };
  /** `out` is the server's new list with what to say about it. A client's plan is shown by name all over the studio, so those are read again. */
  const saved = out => { if (!out) return; state.plans = null; state.clients = null; toast(out.said); if (view.fresh()) draw(); };

  function show(ctx, packages) {
    state.plans = { plans: ctx.plans, features: ctx.features };
    const list = ctx.plans, ladder = list.filter(p => !isFree(p) && !perSession(p)), rest = [...list.filter(perSession), ...list.filter(isFree)], freqs = ctx.frequencies;
    const onEdit = async p => saved(await editPlan(p, ctx));
    const showPack = async (p, box) => {
      const on = box.checked;
      const out = await busy(box, null, () => api('PUT', `/api/billing/packages/${p.id}`, { listed: on }));
      if (out) { p.listed = on; toast(on ? `${p.name} is on sale` : `${p.name} is off sale`); } else box.checked = !on;
    };
    const reset = button('Put the first plans back', async () => {
      if (!(await confirmBox('Put the first plans back?', { ok: 'Put them back', danger: true, detail: 'Your plans go back to the ones you started with: names, wording, prices and all. A plan you added goes, unless somebody is on it: then they keep it and it comes off sale.' }))) return;
      const out = await busy(reset, null, () => api('POST', '/api/coach/plans/reset'));
      if (out) saved({ ...out, said: 'The first plans are back' });
    }, { small: true });
    const line = p => planLine(p, freqs, onEdit);
    addTo(fill(body),
      // Columns while they fit side by side; more plans than that are read as a list.
      ladder.length && ladder.length <= 4 ? h('div', { class: 'pl-cols' }, ladder.map(p => planCol(p, ctx, onEdit))) : null,
      h('div', { class: 'pl-lines' }, ladder.length > 4 ? ladder.map(line) : null, rest.map(line)),
      h('div', { class: 'pl-more' },
        h('button', { type: 'button', class: 'add-row', disabled: !ctx.canAdd, onclick: async () => saved(await editPlan(null, ctx)) }, icon('add', 18), ctx.canAdd ? 'Add a plan' : `You have ${ctx.limits.plans} plans, which is the most, with the free one`),
        list.length > 2 ? h('button', { type: 'button', class: 'add-row', onclick: async () => saved(await orderSheet(list)) }, 'Change the order') : null),
      h('div', { class: 'pl-once' }, h('h2', null, 'Packs'), h('p', { class: 'muted m0' }, 'Sessions paid for once, up front, with nothing to cancel.')),
      packages.some(p => p.active) ? h('div', { class: 'pl-packs' }, packages.filter(p => p.active).map(p => packCol(p, async x => { if (await packageSheet(x)) draw(); }, showPack))) : null,
      h('button', { type: 'button', class: 'add-row', onclick: async () => { if (await packageSheet()) draw(); } }, icon('add', 18), 'Add a pack'),
      h('div', { class: 'pl-reset' }, h('p', { class: 'muted m0' }, 'Want to start again? This puts your plans back to how they began.'), reset));
  }
  await draw();
}, { nav: 'plans' });
