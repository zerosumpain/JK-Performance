/*
 * Plans & prices (Business › Plans & prices): the coach sets each plan's
 * name, wording, prices, session credits and features for their own clients.
 * The iPhone and Android apps have the same editor (PlansEditorView); clients
 * see the result on the app's Plans and prices screen as soon as it is saved,
 * with no new version of the app. One-off session packs are under the plans.
 */
import {
  api, busy, button, card, chip, confirmBox, errorLine, eyebrow, field, fill, fmtMoney, h, icon, isSimple, link, loading,
  plans, route, setCrumbs, sheet, state, toast,
} from './core.js';
import { moneyTabs, packageSheet } from './f-billing.js';
import { pageHead } from './ui.js';

const FEATURE_ICON = {
  programme: 'dumbbell', messaging: 'bubble', habits: 'checklist', progress: 'chart', checkin: 'form',
  sessions: 'calendar', nutrition: 'fork', priority: 'bolt', guides: 'guides',
};
export const featureIcon = id => icon(FEATURE_ICON[id] || 'check', 18);

/** "Saves 15%" when the annual price beats twelve months. */
export function annualHint(monthly, annual) {
  if (!monthly || !annual) return '';
  const year = monthly * 12;
  const pct = Math.round((100 * (year - annual)) / year);
  return `12 × monthly is ${fmtMoney(year)}` + (pct > 0 ? ` · saves ${pct}%` : pct < 0 ? ` · costs ${-pct}% more` : '');
}

const pounds = pence => (pence / 100).toFixed(pence % 100 ? 2 : 0);
/** "59" or "59.50" → pence; NaN when it isn't a price. */
const toPence = text => {
  const t = String(text).trim().replace(/^£/, '').replace(/,/g, '');
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
};

const perSession = p => p.pricing === 'perSession';

function planCard(p, members, onEdit) {
  const free = p.id === 'none';
  return card({ class: 'pl-card' + (p.featured ? ' featured' : '') },
    h('div', { class: 'spread' },
      h('div', null,
        h('div', { class: 'row gap4' }, h('span', { class: 'strong' }, p.name), p.featured ? h('span', { class: 'pl-badge' }, 'Most popular') : null),
        h('div', { class: 'small muted' }, p.detail)),
      h('div', { class: 'pl-price' },
        free ? h('div', { class: 'pl-amount' }, 'Free') : perSession(p) ? [
          h('div', null, h('span', { class: 'pl-amount' }, fmtMoney(p.sessionPence)), h('span', { class: 'tiny faint' }, ' / session')),
          h('div', { class: 'tiny faint' }, `Billed monthly · up to ${p.maxPerWeek} a week`)] : [
          h('div', null, h('span', { class: 'pl-amount' }, fmtMoney(p.monthlyPence)), h('span', { class: 'tiny faint' }, ' / month')),
          h('div', { class: 'tiny faint' }, `${fmtMoney(p.annualPence)} / year`)])),
    h('div', { class: 'pl-meta' },
      chip(`${p.features.length} feature${p.features.length === 1 ? '' : 's'}`),
      p.credits ? chip(`${p.credits} session${p.credits === 1 ? '' : 's'} a month`) : null,
      members === null || members === undefined ? null : chip(`${members} member${members === 1 ? '' : 's'}`),
      free ? null : chip(!p.listed ? 'Not shown to clients' : p.soldOnPhones ? 'In the app' : 'Website and invoice only'),
      p.updatedAt ? h('span', { class: 'tiny faint' }, 'Changed by you') : h('span', { class: 'tiny faint' }, 'Default')),
    h('div', { class: 'row end' }, button(h('span', { class: 'row gap4' }, icon('pencil', 18), 'Edit'), () => onEdit(p), { small: true })));
}

const KIND = { any: 'any session', inperson: 'in person', video: 'video', group: 'group class' };

/** A one-off pack, with its switch for the app. */
function packCard(p, onEdit, onShow) {
  const box = h('input', { type: 'checkbox', checked: p.listed, 'aria-label': `Show ${p.name} in the app`, onchange: () => onShow(p, box) });
  return card({ class: 'pl-card' },
    h('div', { class: 'spread' },
      h('div', null, h('div', { class: 'strong' }, p.name), h('div', { class: 'small muted' }, p.description)),
      h('div', { class: 'pl-price' }, h('div', { class: 'pl-amount' }, fmtMoney(p.pricePence)), h('div', { class: 'tiny faint' }, 'One payment'))),
    h('div', { class: 'pl-meta' }, chip(`${p.sessions} session${p.sessions === 1 ? '' : 's'}, ${KIND[p.bookingKind]}`), chip(`Use within ${p.validDays} days`), chip(`${p.sold} sold`)),
    h('div', { class: 'spread' }, h('label', { class: 'row gap4 pl-check m0' }, box, 'Show in the app'),
      button(h('span', { class: 'row gap4' }, icon('pencil', 18), 'Edit'), () => onEdit(p), { small: true })));
}

/** What a client reads for this plan, drawn live from the form. */
function preview(p, features) {
  const free = p.id === 'none';
  const list = features.filter(f => p.features.includes(f.id));
  return h('div', { class: 'pl-preview' },
    h('div', { class: 'eyebrow m0' }, 'What clients see'),
    h('div', { class: 'row gap4' }, h('h3', { class: 'm0' }, p.name || '—'), p.featured && !free ? h('span', { class: 'pl-badge' }, 'Most popular') : null),
    free ? null : perSession(p) ? h('div', null,
      h('span', { class: 'pl-amount' }, Number.isNaN(p.sessionPence) ? '—' : fmtMoney(p.sessionPence)), h('span', { class: 'small faint' }, ' / session'),
      h('div', { class: 'tiny faint' }, `Monthly only · they pick 1 to ${p.maxPerWeek} days a week`)) : h('div', null,
      h('span', { class: 'pl-amount' }, Number.isNaN(p.monthlyPence) ? '—' : fmtMoney(p.monthlyPence)), h('span', { class: 'small faint' }, ' / month'),
      h('div', { class: 'tiny faint' }, Number.isNaN(p.annualPence) ? '' : `or ${fmtMoney(p.annualPence)} a year`)),
    h('p', { class: 'small muted' }, p.pitch),
    !free && p.credits ? h('div', { class: 'small' }, `${p.credits} session${p.credits === 1 ? '' : 's'} a month`) : null,
    h('div', { class: 'pl-feats' }, list.map(f => h('div', { class: 'pl-feat' }, h('span', { class: 'pl-ic' }, featureIcon(f.id)),
      h('div', null, h('div', { class: 'small strong' }, f.title), h('div', { class: 'tiny faint' }, f.detail))))));
}

function editPlan(p, features) {
  const free = p.id === 'none';
  const ps = perSession(p);
  return sheet(`Edit ${p.name}`, (body, close) => {
    const status = h('div');
    const input = (value, attrs = {}) => h('input', { value: value ?? '', ...attrs });
    const name = input(p.name, { maxlength: '30' });
    const detail = input(p.detail, { maxlength: '90' });
    const pitch = h('textarea', { maxlength: '400' }, p.pitch);
    const monthly = input(pounds(p.monthlyPence), { inputmode: 'decimal', 'aria-label': 'Monthly price in pounds' });
    const annual = input(pounds(p.annualPence), { inputmode: 'decimal', 'aria-label': 'Annual price in pounds' });
    const credits = input(String(p.credits), { type: 'number', min: '0', max: '31', step: '1' });
    const featured = h('input', { type: 'checkbox', checked: p.featured });
    const listed = h('input', { type: 'checkbox', checked: p.listed });
    // Per session: the price of one session and the most days a week a client can pick.
    const session = input(ps ? pounds(p.sessionPence) : '', { inputmode: 'decimal', 'aria-label': 'Price per session in pounds' });
    const maxWeek = h('select', { 'aria-label': 'Most sessions a week' }, [1, 2, 3, 4, 5].map(n => h('option', { value: String(n), selected: n === p.maxPerWeek }, String(n))));
    const hint = h('div', { class: 'tiny faint' });
    const boxes = features.map(f => ({ f, box: h('input', { type: 'checkbox', checked: p.features.includes(f.id), 'aria-label': f.title }) }));
    const side = h('div');

    const current = () => ({
      ...p, name: name.value.trim(), detail: detail.value.trim(), pitch: pitch.value.trim(),
      monthlyPence: free ? 0 : toPence(monthly.value), annualPence: free ? 0 : toPence(annual.value),
      credits: free || ps ? 0 : Number(credits.value), featured: !free && featured.checked, listed: free || listed.checked,
      ...(ps ? { sessionPence: toPence(session.value), maxPerWeek: Number(maxWeek.value) } : {}),
      features: boxes.filter(b => b.box.checked).map(b => b.f.id),
    });
    const redraw = () => {
      const c = current();
      hint.textContent = free ? '' : annualHint(c.monthlyPence, c.annualPence);
      fill(side, preview(c, features));
    };
    for (const el of [name, detail, pitch, monthly, annual, credits, featured, session, maxWeek, ...boxes.map(b => b.box)]) el.addEventListener('input', redraw);
    redraw();

    body.append(h('div', { class: 'pl-edit' },
      h('div', null,
        field('Name', name),
        field('Tagline', detail, 'One line under the name, e.g. “Programme + app messaging”.'),
        field('Pitch', pitch, 'Who it’s for, in a sentence or two. Shown on the plan’s page in the walkthrough.'),
        free ? h('p', { class: 'small muted' }, 'The free plan is always free, with no session credits.') : ps ? [
          h('div', { class: 'grid2' }, field('Price per session (£)', session), field('Most sessions a week', maxWeek)),
          h('p', { class: 'tiny faint' }, 'Clients pick how many sessions a week and which days. Each month they pay for the sessions those days give, charged on the 1st; the sessions are that month’s credits. It must include 1:1 sessions.'),
          h('label', { class: 'row gap4 pl-check' }, featured, 'Mark as “Most popular”'),
          h('p', { class: 'tiny faint' }, 'Existing subscribers keep the price they joined on; new prices apply to new subscriptions.'),
        ] : [
          h('div', { class: 'grid2' }, field('Monthly (£)', monthly), field('Annual (£)', annual)),
          hint,
          field('Session credits a month', credits, '1:1 sessions a client on this plan can book each calendar month.'),
          h('label', { class: 'row gap4 pl-check' }, featured, 'Mark as “Most popular”'),
          h('p', { class: 'tiny faint' }, 'Clients see a new price straight away. Existing subscribers keep the price they joined on; new prices apply to new subscriptions.'),
        ],
        free ? null : [
          h('label', { class: 'row gap4 pl-check' }, listed, 'Show to clients'),
          h('p', { class: 'tiny faint' }, 'Hidden plans can’t be joined; anyone already on one keeps it. The phone apps can only sell plans that include 1:1 sessions: Apple and Google want their own checkout for anything else.'),
        ],
        eyebrow('Included'),
        h('div', { class: 'pl-boxes' }, boxes.map(({ f, box }) => h('label', { class: 'pl-box' }, box, h('span', { class: 'pl-ic' }, featureIcon(f.id)),
          h('span', null, h('div', { class: 'small strong' }, f.title), h('div', { class: 'tiny faint' }, f.detail))))),
        status),
      side));

    const save = button('Save', async () => {
      const c = current();
      if (!free && (Number.isNaN(c.monthlyPence) || Number.isNaN(c.annualPence) || (ps && Number.isNaN(c.sessionPence)))) { fill(status, errorLine('Prices are in pounds, like 59 or 59.50.')); return; }
      const out = await busy(save, status, () => api('PUT', `/api/coach/plans/${p.id}`, {
        name: c.name, detail: c.detail, pitch: c.pitch, features: c.features,
        ...(free ? {} : ps ? { sessionPence: c.sessionPence, maxPerWeek: c.maxPerWeek, featured: c.featured, listed: c.listed }
          : { monthlyPence: c.monthlyPence, annualPence: c.annualPence, credits: c.credits, featured: c.featured, listed: c.listed }),
      }));
      if (out) close(out);
    }, { kind: 'primary' });
    return h('div', { class: 'row end' }, button('Cancel', () => close()), save);
  }, { wide: true });
}

route('/business/plans', async (el, _params, view) => {
  if (isSimple()) setCrumbs([{ label: 'Money', path: '/billing' }, { label: 'Plans & prices' }]);
  const body = h('div');
  el.append(
    pageHead({ eyebrow: 'Business', title: isSimple() ? 'Money' : 'Plans', accent: isSimple() ? null : '& prices', sub: 'What you sell and what it costs. The app shows changes as soon as you save them.',
      actions: isSimple() ? [] : [link('/billing', { class: 'btn' }, icon('receipt_long', 18), 'Billing'), link('/revenue', { class: 'btn' }, icon('trending_up', 18), 'Revenue')] }),
    isSimple() ? moneyTabs('plans') : null, body);

  const draw = async (force = false) => {
    fill(body, loading());
    try {
      const [{ plans: list, features }, biz, { packages }] = await Promise.all([plans(force), api('GET', '/api/coach/business').catch(() => null), api('GET', '/api/billing/packages')]);
      if (!view.fresh()) return;
      const members = id => (id === 'none' ? null : biz?.plans?.find(p => p.id === id)?.members ?? 0);
      const onEdit = async p => {
        const out = await editPlan(p, features);
        if (out) { state.plans = out; toast(`${out.plans.find(x => x.id === p.id).name} saved`); draw(); }
      };
      const showPack = async (p, box) => {
        const on = box.checked;
        const out = await busy(box, null, () => api('PUT', `/api/billing/packages/${p.id}`, { listed: on }));
        if (out) { p.listed = on; toast(on ? `${p.name} is in the app` : `${p.name} is hidden from the app`); } else box.checked = !on;
      };
      const reset = button('Reset to defaults', async () => {
        if (!(await confirmBox('Reset every plan to the defaults?', { ok: 'Reset', danger: true, detail: 'Names, wording, prices, credits and features all go back to how they started. Clients see the change straight away.' }))) return;
        const out = await busy(reset, null, () => api('POST', '/api/coach/plans/reset'));
        if (out) { state.plans = out; toast('Plans reset'); draw(); }
      }, { small: true });
      fill(body,
        eyebrow('Memberships'),
        h('div', { class: 'pl-list' }, list.map(p => planCard(p, members(p.id), onEdit))),
        h('div', { class: 'spread mt' }, eyebrow('One-off purchases'), button('New one-off', async () => { if (await packageSheet()) draw(); }, { small: true })),
        packages.some(p => p.active)
          ? h('div', { class: 'pl-list' }, packages.filter(p => p.active).map(p => packCard(p, async x => { if (await packageSheet(x)) draw(); }, showPack)))
          : h('p', { class: 'small muted' }, 'Session packs paid for once, with no subscription. Add one and clients can buy it in the app.'),
        h('div', { class: 'row end' }, reset));
    } catch (err) {
      if (view.fresh()) fill(body, errorLine(err), button('Try again', () => draw(true), { small: true }));
    }
  };
  await draw(true);
}, { nav: 'plans' });
