/**
 * Settings › Coaches: the main coach or a full admin adds the email of someone who
 * works with them. Whoever signs in with that email (Apple sharing their email, or
 * Google) becomes a full admin, who shares everything, or a coach who sees only
 * their own clients. Server: server/team.mjs.
 *
 * Every piece of data goes on the page through h() (textContent).
 */
import { api, avatar, busy, button, confirmBox, failed, fill, h, icon, registerSettingsSection, toast } from './core.js';
import { askCode } from './second.js';
import { emptyHero, menu, skeleton } from './ui.js';

const enc = encodeURIComponent;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function coachesSection(box) {
  const listBox = h('div', { class: 'team-list' }, skeleton('lines', { rows: 3 }));
  const email = h('input', { type: 'email', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    maxlength: '254', placeholder: 'name@example.com', 'aria-label': 'Coach’s email address' });
  const status = h('div', { role: 'status' });
  const pick = (value, title, line, checked) => h('label', { class: 'team-kind' }, h('input', { type: 'radio', name: 'team-kind', value, checked }),
    h('span', null, h('span', { class: 'strong' }, title), h('span', { class: 'muted' }, line)));
  const kinds = h('fieldset', { class: 'team-kinds' }, h('legend', null, 'What can they see?'),
    pick('coach', 'Their own clients', 'Their own clients and prices. They can’t see yours.', true),
    pick('admin', 'Full admin', 'Everything you can: every client here, prices, money, messages, the website and this list.', false));
  const wantsAdmin = () => kinds.querySelector('input:checked')?.value === 'admin';

  const draw = async () => {
    let team;
    try {
      team = await api('GET', '/api/coach/team');
    } catch (err) {
      fill(listBox, err.status === 403
        ? emptyHero({ icon: 'lock', title: 'The main coach looks after this.', line: err.message })
        : failed(err, draw));
      add.disabled = true; email.disabled = true; kinds.disabled = true;
      return;
    }
    add.disabled = false; email.disabled = false; kinds.disabled = false;
    const pending = team.emails.filter(e => !e.joined);
    fill(listBox,
      ...team.coaches.map(c => h('div', { class: 'team-row' },
        avatar(c.name, 32, { coach: true }),
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, c.name, c.you ? h('span', { class: 'muted' }, ', you') : null), h('div', { class: 'muted' }, c.email ?? ''),
          h('div', { class: 'muted' }, c.main ? `Main coach, ${plural(c.clients, 'client')}` : c.admin ? 'Full admin' : plural(c.clients, 'client'))),
        c.main || (c.you && !c.admin) ? null : h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `More for ${c.name}`, 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, [
          c.admin ? { label: c.you ? 'Become the main coach' : 'Make them the main coach', icon: 'groups', onclick: () => handOver(c, team.coaches.find(x => x.main)) } : { label: 'Make full admin', icon: 'groups', onclick: () => giveAdmin(c) },
          c.admin && !c.you ? { label: 'Take full admin away', icon: 'lock', onclick: () => takeAdmin(c) } : null,
          c.you ? null : { label: 'Remove', icon: 'delete', danger: true, onclick: () => remove(c) }].filter(Boolean), { label: c.name }) }, icon('more_horiz', 18)))),
      pending.length ? h('h3', { class: 'team-h' }, 'Waiting to sign in') : null,
      ...pending.map(e => h('div', { class: 'team-row' },
        h('span', { class: 'team-icon' }, icon('mail', 18)),
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, e.email),
          h('div', { class: 'muted' }, e.source === 'server' ? 'Set on the server' : `Becomes a ${e.admin ? 'full admin' : 'coach'} the first time they sign in with this email`)),
        e.source === 'settings' ? h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `Remove ${e.email}`, onclick: async () => {
          if (!await confirmBox(`Remove ${e.email}?`, { ok: 'Remove', danger: true, detail: 'They won’t become a coach if they sign in with it.' })) return;
          await busy(null, status, async () => { await api('DELETE', `/api/coach/team/${enc(e.email)}`); toast('Removed'); await draw(); });
        } }, icon('delete', 16)) : null)));
  };

  const handOver = async (c, main) => {
    const out = await askCode(c.you ? 'Become the main coach?' : `Make ${c.name} the main coach?`,
      `Clients see ${c.you ? 'your' : `${c.name}’s`} name as their coach, and new sign-ups go to ${c.you ? 'you' : 'them'}. ${main?.you ? 'You stay' : `${main?.name ?? 'The main coach'} stays`} a full admin and still ${main?.you ? 'see' : 'sees'} everything. You can change it back.`,
      c.you ? 'Become the main coach' : 'Make main coach', code => api('POST', `/api/coach/team/${enc(c.id)}/hand-over`, { code }));
    if (out) { toast(`${out.name} is now the main coach`); setTimeout(() => location.reload(), 1200); }
  };
  const giveAdmin = async c => {
    const out = await askCode(`Make ${c.name} a full admin?`, `They can see and change everything you can: every client here, prices, money, messages, the website and who coaches. ${c.clients ? `Their ${plural(c.clients, 'client')} and what they made join yours.` : 'What they made joins yours.'} Where you both have a price or setting, yours stays.`,
      'Make full admin', code => api('POST', `/api/coach/team/${enc(c.id)}/admin`, { admin: true, code }));
    if (out) { toast(`${out.name} is now a full admin`); draw(); }
  };
  const takeAdmin = async c => {
    if (!await confirmBox(`Take full admin away from ${c.name}?`, { ok: 'Take it away', danger: true, detail: 'They stay a coach, with no clients. Everything they worked on stays here.' })) return;
    await busy(null, status, async () => { await api('POST', `/api/coach/team/${enc(c.id)}/admin`, { admin: false }); toast(`${c.name} is no longer a full admin`); await draw(); });
  };
  const remove = async c => {
    const out = await askCode(`Remove ${c.name}?`, `${c.clients ? `${plural(c.clients, 'client')} and everything` : 'Everything'} they made here ${c.clients ? 'come' : 'comes'} to you. They are signed out everywhere and their account is deleted.`,
      'Remove', code => api('POST', `/api/coach/team/${enc(c.id)}/remove`, { code }), { danger: true });
    if (out) { toast(`${out.name} is no longer a coach`); draw(); }
  };

  const submit = async (promote = false) => {
    const value = email.value.trim();
    if (!value) { email.focus(); return; }
    const admin = wantsAdmin(), send = code => api('POST', '/api/coach/team', { email: value, promote: promote || admin, admin, ...(code ? { code } : {}) });
    try {
      const out = admin ? await askCode(`Give ${value} full admin?`, 'They will see and change everything you can, including clients, money and who coaches. If they use the app as a client now, that account becomes their admin account.', 'Add full admin', send) : await send();
      if (!out) return;
      email.value = '';
      toast(out.alreadyCoach ? `${value} is already here. Change what they can do in the list` : out.promoted ? `${out.email} is now a ${admin ? 'full admin' : 'coach'}` : `Added ${out.email}`);
      await draw();
    } catch (err) {
      if (err.status === 409 && !promote) {
        if (await confirmBox('Make this client a coach?', { ok: 'Make them a coach', detail: err.message })) return submit(true);
        return;
      }
      throw err;
    }
  };
  const add = button('Add', e => busy(e.currentTarget, status, () => submit()), { kind: 'primary', small: true });
  email.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } });

  box.append(
    h('p', { class: 'muted' }, 'Add the email of someone who works with you. They start when they sign in with it, in the app or here, and set up their own authenticator.'),
    h('form', { class: 'team-add', onsubmit: e => { e.preventDefault(); add.click(); } }, email, add),
    kinds,
    h('p', null, 'With Apple they must choose “Share My Email”, not “Hide My Email”. Google works with that exact address.'),
    status, listBox);
  await draw();
}

registerSettingsSection({ id: 'coaches', label: 'Coaches', icon: 'groups', order: 15, render: coachesSection });
