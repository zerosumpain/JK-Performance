/**
 * A coach's second step (server/second.mjs): the code screen after Apple, Google or
 * a sign-in code, and Settings › Sign-in, which looks after it.
 */
import { api, busy, button, card, confirmBox, errorLine, field, fill, fmtRelative, h, icon, registerSettingsSection, setToken, sheet, svgEl, toast } from './core.js';

const codeInput = (backup = true) => h('input', { type: 'text', inputmode: backup ? 'text' : 'numeric', autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', maxlength: '14', class: 'sec-code' });
const digits = input => input.value.trim();

/** The ten backup codes, shown once. `onDone` runs when the coach says they are kept. */
function backupCodes(codes, onDone, doneLabel) {
  const text = `JK Performance backup codes\n\n${codes.join('\n')}\n\nEach works once, if you don’t have your authenticator app.\n`;
  const copy = button('Copy', async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Couldn’t copy. Write them down instead.', { error: true }); } });
  const save = h('a', { class: 'btn', href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'jk-performance-backup-codes.txt' }, 'Download');
  return h('div', { class: 'sec' },
    h('h2', { class: 'sec-h' }, 'Keep these somewhere safe'),
    h('p', { class: 'muted m0' }, 'If you lose your phone, each of these signs you in once. You won’t see them again.'),
    h('ul', { class: 'sec-codes' }, codes.map(c => h('li', null, c))),
    h('div', { class: 'row wrap' }, copy, save),
    button(doneLabel, onDone, { kind: 'primary' }));
}

/** `second` is what the server answered; `done(out)` gets `{token, me}` once the codes are kept. */
export function secondStep(second, done, { onCancel, cancelLabel = 'Start again', doneLabel = 'I’ve saved them, continue' } = {}) {
  const box = h('div'), { ticket, setup } = second;
  const status = h('div', { role: 'status' }), input = codeInput(!setup);
  const go = h('button', { class: 'btn primary', type: 'submit' }, setup ? 'Finish' : 'Sign in');
  const form = h('form', { class: 'sec', onsubmit: async e => {
    e.preventDefault();
    if (!digits(input)) { input.focus(); return; }
    go.disabled = true; fill(status);
    try {
      const out = await api('POST', '/api/auth/second', { ticket, code: digits(input) });
      if (out.backupCodes) fill(box, backupCodes(out.backupCodes, () => done(out), doneLabel)); else done(out);
    } catch (err) {
      input.value = ''; input.focus();
      fill(status, errorLine(err));
    } finally { go.disabled = false; }
  } },
  setup ? [
    h('h2', { class: 'sec-h' }, 'Set up your sign-in code'),
    h('p', { class: 'muted m0' }, 'You look after people’s health details and payments, so signing in on a new device takes a code as well.'),
    h('ol', { class: 'sec-steps' },
      h('li', null, 'Open an authenticator app on your phone. Google Authenticator, Microsoft Authenticator and the iPhone’s Passwords app all work.'),
      h('li', null, 'Scan this with it.')),
    qrPicture(setup.qr),
    h('p', { class: 'small m0' }, h('a', { href: setup.uri }, 'On this phone? Add it here')),
    h('details', { class: 'small' }, h('summary', null, 'Can’t scan it? Type this key'), h('code', { class: 'sec-key' }, setup.key)),
    field('The 6-digit code it shows', input),
  ] : [
    h('h2', { class: 'sec-h' }, 'Enter your code'),
    h('p', { class: 'muted m0' }, 'The 6-digit code for JK Performance in your authenticator app, or one of your backup codes.'),
    field('Code', input),
  ],
  status, go, onCancel ? button(cancelLabel, onCancel) : null);
  box.append(form);
  queueMicrotask(() => { if (!setup) input.focus(); });
  return box;
}

function qrPicture({ size, path }) {
  const svg = svgEl('svg', { viewBox: `-4 -4 ${size + 8} ${size + 8}`, class: 'sec-qr', role: 'img', 'aria-label': 'QR code for your authenticator app', 'shape-rendering': 'crispEdges' });
  // Scanners want dark on light with a margin, whatever the theme.
  svg.append(svgEl('rect', { x: -4, y: -4, width: size + 8, height: size + 8, fill: 'white' }), svgEl('path', { d: path, fill: 'black' }));
  return svg;
}

/** Ask for a current code before something that matters. Runs `run(code)`; resolves its answer, or undefined if dismissed. */
export function askCode(title, detail, ok, run, { danger = false } = {}) {
  return sheet(title, (body, close) => {
    const input = codeInput(), status = h('div', { role: 'status' });
    const send = async () => { const out = await busy(yes, status, () => run(digits(input))); if (out) close(out); };
    const yes = button(ok, send, { kind: danger ? 'danger-fill' : 'primary' });
    body.append(h('p', { class: 'muted m0' }, detail), h('form', { onsubmit: e => { e.preventDefault(); send(); } }, field('Code from your authenticator app', input)), status);
    queueMicrotask(() => input.focus());
    return h('div', { class: 'row end' }, button('Cancel', () => close()), yes);
  });
}

const showCodes = codes => sheet('New backup codes', (body, close) => { body.append(backupCodes(codes, () => close(), 'I’ve saved them')); });

async function signInSection(box) {
  const list = h('div'), status = h('div', { role: 'status' });
  const draw = async () => {
    const s = await api('GET', '/api/auth/security');
    const others = s.devices.filter(d => !d.here).length;
    const row = (glyph, title, detail, act) => h('div', { class: 'sec-row' }, icon(glyph, 20), h('div', { class: 'grow' }, h('div', { class: 'strong' }, title), h('div', { class: 'small muted' }, detail)), act);
    const newCodes = async () => {
      const out = await askCode('Make new backup codes?', 'The old ones stop working.', 'Make new codes', code => api('POST', '/api/auth/backup-codes', { code }));
      if (out) { await showCodes(out.backupCodes); draw(); }
    };
    const newPhone = async () => {
      const out = await askCode('Use a different authenticator?', 'For a new phone. Every other browser and phone is signed out. Lost the old one? Use a backup code here.', 'Continue', code => api('POST', '/api/auth/second/replace', { code }));
      if (!out) return;
      await sheet('Set up the new one', (body, close) => { body.append(secondStep(out.second, done => { setToken(done.token); close(); }, { onCancel: () => close(), cancelLabel: 'Cancel', doneLabel: 'I’ve saved them' })); });
      draw();
    };
    fill(list,
      card(null, s.required
        ? [row('shield', 'Sign-in code is on', `Asked for on every new device. Set up ${fmtRelative(s.since)}.`, button('Change phone', newPhone, { small: true })),
          row('key', `${s.backupLeft} backup code${s.backupLeft === 1 ? '' : 's'} left`, 'For when you don’t have your phone.', button('New codes', newCodes, { small: true }))]
        : row('shield', 'No sign-in code on the demo account', 'Real coaches enter a code from their phone on every new device.', null)),
      h('h3', { class: 'set-h' }, 'Where you’re signed in'),
      card(null, s.devices.slice(0, 8).map(d => row(d.kind === 'web' ? 'desktop_windows' : 'smartphone', d.kind === 'web' ? 'Website' : 'Phone app', `${d.here ? 'This one · signed in' : 'Signed in'} ${fmtRelative(d.signedInAt)}`, null)),
        s.devices.length > 8 ? h('p', { class: 'small muted' }, `And ${s.devices.length - 8} more.`) : null),
      others && s.required ? button('Sign out everywhere else', async e => {
        if (!await confirmBox('Sign out everywhere else?', { ok: 'Sign out', danger: true, detail: 'Every other browser and phone needs signing in again, with a code. This one stays signed in.' })) return;
        const out = await busy(e.target, status, () => api('DELETE', '/api/auth/sessions'));
        if (out) { toast('Signed out everywhere else'); draw(); }
      }) : null);
  };
  box.append(h('h2', { class: 'set-h' }, 'Sign-in'), list, status);
  await draw();
}
registerSettingsSection({ id: 'sign-in', label: 'Sign-in', icon: 'shield', order: 14, render: signInSection });
