import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { requireCoach } from './access.mjs';
import { meOut } from './account.mjs';
import { issueSession, needsSecond, worksAs } from './auth.mjs';
import { fail } from './http.mjs';
import { qr } from './qr.mjs';
import { limit } from './ratelimit.mjs';
import { seal, unseal } from './secretbox.mjs';
import { afterCommit, hash, nowIso, secret, tx } from './store.mjs';
import { closeStreamsOf } from './stream.mjs';

/**
 * A coach's second step at sign-in: a six-digit code from an authenticator app
 * (TOTP, RFC 6238), or one of ten backup codes that each work once.
 *
 * After Apple, Google or a code, a coach gets a ticket and no session, so
 * nothing can be read until the second step passes. sessionUser also refuses a
 * coach's session that never passed it. The first sign-in sets the
 * authenticator up. It can be replaced (with a current code) but not turned off.
 * It is the person's own (`ctx.self`), whoever's work they share.
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TICKET_MINUTES = 15, TICKET_TRIES = 5, STEP_SECONDS = 30;
const START_AGAIN = 'That took too long. Sign in again.';
const WRONG = 'That code is not right. Codes change every 30 seconds, so try the one showing now.';

export function base32(bytes) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map(x => ALPHABET[parseInt(x.padEnd(5, '0'), 2)]).join('');
}

export function totp(key, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', key).update(counter).digest(), at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const stepAt = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/** The step whose code this is (now, or one either side for a slow clock), later than `after`; 0 when none. */
function matchingStep(key, code, after = 0) {
  const now = stepAt();
  for (const step of [now, now - 1, now + 1]) if (step > after && timingSafeEqual(Buffer.from(totp(key, step)), Buffer.from(code))) return step;
  return 0;
}

const factorOf = (db, userId) => db.prepare('SELECT * FROM second_factors WHERE user_id=?').get(userId);
const normal = v => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Ten attempts in 15 minutes per coach, right or wrong, however many tickets there are. */
const brake = userId => { if (!limit(`second:${userId}`, { max: 10, perMs: 15 * 60_000 })) fail(429, 'Too many tries. Wait 15 minutes and try again.'); };

/** Does this code pass? Uses it up: an authenticator code never works twice, nor does a backup code. */
function useCode(ctx, factor, given) {
  const code = normal(given);
  if (/^\d{6}$/.test(code)) {
    const step = matchingStep(unseal(ctx.config, factor.secret), code, factor.last_step);
    return !!step && ctx.db.prepare('UPDATE second_factors SET last_step=? WHERE user_id=? AND last_step<?').run(step, factor.user_id, step).changes === 1;
  }
  const left = JSON.parse(factor.backup), used = hash(code);
  if (!left.includes(used)) return false;
  ctx.db.prepare('UPDATE second_factors SET backup=? WHERE user_id=?').run(JSON.stringify(left.filter(h => h !== used)), factor.user_id);
  return true;
}

/** For the few things a signed-in coach must prove again. The demo coach has no code to give. */
export function requireCode(ctx, given) {
  if (!needsSecond(ctx.config, ctx.self)) return;
  brake(ctx.self.id);
  const factor = factorOf(ctx.db, ctx.self.id);
  if (!factor || !useCode(ctx, factor, given)) fail(400, WRONG);
}

function newBackupCodes() {
  const codes = Array.from({ length: 10 }, () => { const t = [...randomBytes(10)].map(b => ALPHABET[b % 32]).join(''); return `${t.slice(0, 5)}-${t.slice(5)}`; });
  return { codes, stored: JSON.stringify(codes.map(c => hash(normal(c)))) };
}

/** What an authenticator app needs: a QR code to scan, a link to open on the same phone, or a key to type. */
function setupOut(user, key) {
  const text = base32(key), who = encodeURIComponent(`JK Performance:${user.email ?? user.name}`);
  const uri = `otpauth://totp/${who}?secret=${text}&issuer=${encodeURIComponent('JK Performance')}`;
  const rows = qr(uri);
  return { key: text.match(/.{1,4}/g).join(' '), uri, qr: { size: rows.length, path: rows.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('') } };
}

function newTicket(ctx, user, kind, { setup = false, replacing = false } = {}) {
  const ticket = secret(), key = setup ? randomBytes(20) : null;
  ctx.db.prepare('DELETE FROM second_tickets WHERE expires_at<?').run(Date.now());
  ctx.db.prepare('INSERT INTO second_tickets (hash, user_id, kind, secret, replacing, expires_at) VALUES (?,?,?,?,?,?)')
    .run(hash(ticket), user.id, kind, key ? seal(ctx.config, key) : null, replacing ? 1 : 0, Date.now() + TICKET_MINUTES * 60_000);
  return { ticket, setup: key ? setupOut(user, key) : null };
}

/** The end of every way in: `{token, me}`, or for a coach `{second: {ticket, setup}}`, traded at POST /api/auth/second. */
export function finishSignIn(ctx, user, kind = 'app') {
  if (!needsSecond(ctx.config, user)) return { token: issueSession(ctx.db, user.id, kind), me: meOut(ctx.db, worksAs(ctx.db, ctx.config, user), user) };
  return { second: newTicket(ctx, user, kind, { setup: !factorOf(ctx.db, user.id) }) };
}

/** POST /api/auth/second {ticket, code}: `{token, me}`, with `backupCodes` (shown once) when the authenticator is new. */
function second(_req, ctx) {
  const { db } = ctx, id = hash(String(ctx.body.ticket ?? ''));
  const t = db.prepare('SELECT * FROM second_tickets WHERE hash=? AND expires_at>?').get(id, Date.now());
  const user = t && db.prepare("SELECT * FROM users WHERE id=? AND role='coach'").get(t.user_id);
  if (!user) fail(401, START_AGAIN);
  brake(user.id);
  // Counted before looking, outside the transaction below, so a wrong try is never rolled back.
  db.prepare('UPDATE second_tickets SET tries=tries+1 WHERE hash=?').run(id);
  if (t.tries >= TICKET_TRIES) { db.prepare('DELETE FROM second_tickets WHERE hash=?').run(id); fail(401, 'Too many tries. Sign in again.'); }
  return tx(db, () => {
    const factor = factorOf(db, user.id);
    let backup = null;
    if (t.secret) {
      // Set up on another device meanwhile: this ticket must not swap the authenticator.
      if (factor && !t.replacing) fail(401, START_AGAIN);
      const code = normal(ctx.body.code), step = /^\d{6}$/.test(code) ? matchingStep(unseal(ctx.config, t.secret), code) : 0;
      if (!step) fail(400, WRONG);
      backup = newBackupCodes();
      db.prepare(`INSERT INTO second_factors (user_id, secret, last_step, backup, created_at) VALUES (?,?,?,?,?)
        ON CONFLICT (user_id) DO UPDATE SET secret=excluded.secret, last_step=excluded.last_step, backup=excluded.backup, created_at=excluded.created_at`)
        .run(user.id, t.secret, step, backup.stored, nowIso());
    } else if (!factor || !useCode(ctx, factor, ctx.body.code)) fail(400, WRONG);
    db.prepare('DELETE FROM second_tickets WHERE hash=?').run(id);
    // A new authenticator means the old one may be in someone else's hands.
    if (t.replacing) signOutEverywhere(db, user.id);
    return { token: issueSession(db, user.id, t.kind, { second: true }), me: meOut(db, worksAs(db, ctx.config, user), user), ...(backup ? { backupCodes: backup.codes } : {}) };
  });
}

/** End every session but `keep` (a session hash), with the codes and tickets that could start another. */
function signOutEverywhere(db, userId, keep = '', keepPush = '') {
  const ended = db.prepare('DELETE FROM sessions WHERE user_id=? AND hash<>?').run(userId, keep).changes;
  for (const t of ['link_codes', 'auth_handoffs', 'second_tickets']) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(userId);
  db.prepare('DELETE FROM push_tokens WHERE user_id=? AND token NOT IN (?,?)').run(userId, keepPush, keepPush.toLowerCase());
  afterCommit(() => closeStreamsOf(userId));
  return ended;
}

/** Lost phone and backup codes (admin.mjs reset-2fa). */
export function resetSecond(db, userId) {
  tx(db, () => { signOutEverywhere(db, userId); db.prepare('DELETE FROM second_factors WHERE user_id=?').run(userId); });
}

/** GET /api/auth/security: `{required, since, backupLeft, devices: [{kind, signedInAt, here}]}`. */
function security(req, ctx) {
  requireCoach(ctx);
  const f = factorOf(ctx.db, ctx.self.id), here = currentHash(req);
  return {
    required: needsSecond(ctx.config, ctx.self), since: f?.created_at ?? null, backupLeft: f ? JSON.parse(f.backup).length : 0,
    devices: ctx.db.prepare('SELECT hash, kind, created_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC').all(ctx.self.id, Date.now())
      .map(s => ({ kind: s.kind, signedInAt: s.created_at, here: s.hash === here })),
  };
}
const currentHash = req => hash(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));

/** DELETE /api/auth/sessions?push=<this phone's token>: every other browser and phone is signed out, and hears nothing more. */
function endOthers(req, ctx) {
  requireCoach(ctx);
  if (ctx.self.is_demo) fail(403, 'The demo account is shared, so it stays signed in');
  return { ended: tx(ctx.db, () => signOutEverywhere(ctx.db, ctx.self.id, currentHash(req), String(ctx.query.push ?? ''))) };
}

function backupCodes(_req, ctx) {
  requireCoach(ctx);
  if (!needsSecond(ctx.config, ctx.self)) fail(409, 'This account signs in without a second step');
  requireCode(ctx, ctx.body.code);
  const b = newBackupCodes();
  ctx.db.prepare('UPDATE second_factors SET backup=? WHERE user_id=?').run(b.stored, ctx.self.id);
  return { backupCodes: b.codes };
}

/** A new authenticator: prove the old one, then finish at POST /api/auth/second as at sign-in. */
function replace(_req, ctx) {
  requireCoach(ctx);
  if (!needsSecond(ctx.config, ctx.self)) fail(409, 'This account signs in without a second step');
  requireCode(ctx, ctx.body.code);
  return { second: newTicket(ctx, ctx.self, ctx.self.session_kind, { setup: true, replacing: true }) };
}

export function secondRoutes(r) {
  r.add('POST', '/api/auth/second', second, { public: true });
  r.add('GET', '/api/auth/security', security);
  r.add('DELETE', '/api/auth/sessions', endOthers);
  r.add('POST', '/api/auth/backup-codes', backupCodes);
  r.add('POST', '/api/auth/second/replace', replace);
}
