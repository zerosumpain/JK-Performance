/**
 * Settings › Coaches: the main coach adds the email of someone who coaches with
 * them. Whoever signs in with that email (Apple sharing their email, or Google)
 * becomes a coach and sees only their own clients. Server: server/team.mjs.
 *
 * Every piece of data goes on the page through h() (textContent).
 */
import { api, avatar, busy, button, confirmBox, fill, h, icon, registerSettingsSection, toast } from './core.js';
import { askCode } from './second.js';
import { emptyHero, menu, skeleton } from './ui.js';

const enc = encodeURIComponent;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function coachesSection(box) {
  const listBox = h('div', { class: 'team-list' }, skeleton('lines', { rows: 3 }));
  const email = h('input', { type: 'email', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    maxlength: '254', placeholder: 'name@example.com', 'aria-label': 'Coach’s email address' });
  const status = h('div', { role: 'status' });

  const draw = async () => {
    let team;
    try {
      team = await api('GET', '/api/coach/team');
    } catch (err) {
      fill(listBox, err.status === 403
        ? emptyHero({ icon: 'lock', title: 'The main coach looks after this.', line: err.message })
        : h('p', { class: 'error', role: 'alert' }, err.message));
      add.disabled = true; email.disabled = true;
      return;
    }
    const pending = team.emails.filter(e => !e.joined);
    fill(listBox,
      h('h3', { class: 'team-h' }, 'Coaches'),
      ...team.coaches.map(c => h('div', { class: 'team-row' },
        avatar(c.name, 32, { coach: true }),
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, c.name, c.you ? h('span', { class: 'muted' }, ' · you') : null), h('div', { class: 'small muted' }, c.email ?? '')),
        h('span', { class: 'small muted t-num' }, plural(c.clients, 'client')),
        c.you ? null : h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `More for ${c.name}`, 'aria-haspopup': 'menu', onclick: e => menu(e.currentTarget, [
          { label: 'Hand everything over', icon: 'groups', onclick: () => handOver(c) }, { label: 'Remove', icon: 'delete', danger: true, onclick: () => remove(c) }], { label: c.name }) }, icon('more_horiz', 18)))),
      pending.length ? h('h3', { class: 'team-h' }, 'Waiting to sign in') : null,
      ...pending.map(e => h('div', { class: 'team-row' },
        h('span', { class: 'team-icon' }, icon('mail', 18)),
        h('div', { class: 'grow' }, h('div', { class: 'strong' }, e.email),
          h('div', { class: 'small muted' }, e.source === 'server' ? 'Set on the server' : 'Becomes a coach the first time they sign in with this email')),
        e.source === 'settings' ? h('button', { type: 'button', class: 'ui-icon-btn small', 'aria-label': `Remove ${e.email}`, onclick: async () => {
          if (!await confirmBox(`Remove ${e.email}?`, { ok: 'Remove', danger: true, detail: 'They won’t become a coach if they sign in with it.' })) return;
          await busy(null, status, async () => { await api('DELETE', `/api/coach/team/${enc(e.email)}`); toast('Removed'); await draw(); });
        } }, icon('delete', 16)) : null)));
  };

  const handOver = async c => {
    const out = await askCode(`Hand everything over to ${c.name}?`, `They get all your clients, workouts, prices, invoices and messages, and become the main coach: new sign-ups go to them. You stay a coach, with no clients. Only ${c.name} can give it back. Calendars you connected and your own sign-in stay yours.`,
      'Hand over', code => api('POST', `/api/coach/team/${enc(c.id)}/hand-over`, { code }), { danger: true });
    if (out) { toast(`${out.name} is now the main coach`); setTimeout(() => location.reload(), 1200); }
  };
  const remove = async c => {
    const out = await askCode(`Remove ${c.name}?`, `${c.clients ? `${plural(c.clients, 'client')} and everything` : 'Everything'} they made here ${c.clients ? 'come' : 'comes'} to you. They are signed out everywhere and their account is deleted.`,
      'Remove', code => api('POST', `/api/coach/team/${enc(c.id)}/remove`, { code }), { danger: true });
    if (out) { toast(`${out.name} is no longer a coach`); draw(); }
  };

  const submit = async (promote = false) => {
    const value = email.value.trim();
    if (!value) { email.focus(); return; }
    try {
      const out = await api('POST', '/api/coach/team', { email: value, promote });
      email.value = '';
      toast(out.promoted ? `${out.email} is now a coach` : out.alreadyCoach ? `${out.email} is already a coach` : `Added ${out.email}`);
      await draw();
    } catch (err) {
      if (err.status === 409 && !promote) {
        if (await confirmBox('Make this client a coach?', { ok: 'Make them a coach', detail: err.message })) return submit(true);
        return;
      }
      throw err;
    }
  };
  const add = button('Add coach', e => busy(e.currentTarget, status, () => submit()), { kind: 'primary', small: true });
  email.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } });

  box.append(
    h('h2', { class: 'team-title' }, 'Coaches'),
    h('p', { class: 'muted' }, 'Add the email of someone who coaches with you. When they sign in with it, in the app or here, they become a coach with their own clients and prices, and can’t see yours. New sign-ups still come to you.'),
    h('form', { class: 'team-add', onsubmit: e => { e.preventDefault(); add.click(); } }, email, add),
    h('p', { class: 'small muted' }, 'With Apple they must choose “Share My Email”, not “Hide My Email”. Google works with that exact address.'),
    status, listBox);
  await draw();
}

registerSettingsSection({ id: 'coaches', label: 'Coaches', icon: 'groups', order: 15, render: coachesSection });
