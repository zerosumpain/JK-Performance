import { requireCoach } from './access.mjs';
import { primaryCoachId } from './auth.mjs';
import { fail, str } from './http.mjs';
import { requireCode } from './second.mjs';
import { nowIso, tx } from './store.mjs';
import { closeStreamsOf } from './stream.mjs';

/**
 * Settings › Coaches. Two kinds of coach work beside the main coach:
 * - A coach runs their own clients, prices and money, and sees nobody else's.
 * - A full admin shares the main coach's work: the same clients, prices, money, messages and website, and this list.
 *   They sign in as themselves, with their own authenticator (auth.mjs worksAs).
 *
 * The main coach is who clients see and new sign-ups go to: the one it was handed to here, else PRIMARY_COACH_EMAIL's
 * account, else the first real coach. Never the demo coach, whose sign-in code is shared.
 *
 * - Add an email: whoever signs in with it (Apple, sharing it, or Google) becomes a coach, or an admin with `admin: true`.
 *   Someone using the app as a client is changed only with `promote: true`.
 * - Admin on or off: turned on, what they had joins the main coach's; turned off, they are a coach with no clients.
 * - Hand over, to an admin: everything moves to them and they become the main coach. The old one stays an admin.
 * - Remove a coach: everything moves to the main coach and the account goes.
 * Giving admin and the last two need a code from the authenticator app.
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireMainCoach(ctx) {
  requireCoach(ctx);
  if (ctx.user.is_demo) fail(403, 'The demo coach can’t change who coaches');
  if (primaryCoachId(ctx.db, ctx.config) !== ctx.user.id) fail(403, 'Only the main coach and full admins can change who coaches');
}

const coachByEmail = (db, email) => db.prepare("SELECT id, name FROM users WHERE role='coach' AND is_demo=0 AND lower(email)=?").get(email);
function otherCoach(ctx) {
  const c = ctx.db.prepare("SELECT * FROM users WHERE id=? AND role='coach' AND is_demo=0").get(ctx.params.id);
  if (!c) fail(404, 'Not found');
  if (c.id === ctx.self.id) fail(409, 'That’s you');
  if (c.id === ctx.user.id) fail(409, `${c.name} is the main coach. Take over as main coach first`);
  return c;
}

/** Signing in stays each person's own: never moved with the work. Connected calendars too, being their private accounts. */
const PERSONAL = new Set(['sessions', 'link_codes', 'auth_handoffs', 'push_tokens', 'second_factors', 'second_tickets', 'calendar_sources', 'busy_blocks', 'calendar_prefs']);

/** Someone may have been a client before they coached: that history is about them, so it is never handed to anyone. */
const AS_CLIENT = new Set(['client_id', 'user_id']);

/**
 * Give everything one coach has to another: every column that points at the
 * coach's account, in every table. Where the other coach already has their own
 * (a price list, a preference), theirs stays. Refused if a client's record
 * could not move, such as two invoices with the same number.
 */
export function moveWork(db, from, to) {
  tx(db, () => {
    // A tag both coaches use becomes the one tag.
    db.prepare(`UPDATE OR IGNORE client_tags SET tag_id=(SELECT b.id FROM tags a JOIN tags b ON lower(b.name)=lower(a.name) AND b.coach_id=? WHERE a.id=client_tags.tag_id)
      WHERE tag_id IN (SELECT a.id FROM tags a JOIN tags b ON lower(b.name)=lower(a.name) AND b.coach_id=? WHERE a.coach_id=?)`).run(to, to, from);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name).filter(t => !PERSONAL.has(t));
    for (const t of tables) {
      const columns = db.prepare(`PRAGMA foreign_key_list(${t})`).all().filter(k => k.table === 'users').map(k => k.from);
      for (const c of columns.filter(x => !AS_CLIENT.has(x))) db.prepare(`UPDATE OR IGNORE ${t} SET ${c}=? WHERE ${c}=?`).run(to, from);
      if (columns.includes('coach_id') && columns.includes('client_id') && db.prepare(`SELECT 1 FROM ${t} WHERE coach_id=? AND client_id IS NOT NULL LIMIT 1`).get(from)) {
        fail(409, `Some records clash between the two coaches (${t.replaceAll('_', ' ')}), so nothing was moved. Contact support.`);
      }
    }
  });
}

/** What could not move because the main coach has their own goes, as it would with the account, so an admin holds no work. */
function clearWork(db, id) {
  for (const { name: t } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (PERSONAL.has(t) || t === 'users') continue;
    if (db.prepare(`PRAGMA foreign_key_list(${t})`).all().some(k => k.from === 'coach_id' && k.on_delete === 'CASCADE')) db.prepare(`DELETE FROM ${t} WHERE coach_id=?`).run(id);
  }
}

/** A coach becomes an admin: what they had joins the main coach's work. */
function makeAdmin(db, id, main) {
  tx(db, () => {
    moveWork(db, id, main);
    clearWork(db, id);
    db.prepare('UPDATE users SET admin=1 WHERE id=?').run(id);
  });
}

function getTeam(_req, ctx) {
  requireMainCoach(ctx);
  const { db, config } = ctx;
  const coaches = db.prepare(`SELECT u.id, u.name, u.email, u.admin,
      (SELECT COUNT(*) FROM users c WHERE c.coach_id = u.id AND c.role = 'client' AND c.is_demo = 0) AS clients
    FROM users u WHERE u.role = 'coach' AND u.is_demo = 0 ORDER BY u.created_at`).all()
    .map(c => ({ ...c, admin: !!c.admin || c.id === ctx.user.id, main: c.id === ctx.user.id, you: c.id === ctx.self.id, onServer: config.coachEmails.includes(String(c.email ?? '').toLowerCase()) }));
  const added = db.prepare('SELECT email, added_at, admin FROM coach_emails ORDER BY added_at').all();
  const emails = [
    ...config.coachEmails.map(email => ({ email, source: 'server', addedAt: null, admin: false })),
    ...added.filter(r => !config.coachEmails.includes(r.email)).map(r => ({ email: r.email, source: 'settings', addedAt: r.added_at, admin: !!r.admin })),
  ].map(e => ({ ...e, joined: !!coachByEmail(db, e.email) }));
  return { coaches, emails };
}

function addCoach(_req, ctx) {
  requireMainCoach(ctx);
  const { db, config } = ctx;
  const email = str(ctx.body.email, 'email', { max: 254 }).toLowerCase();
  if (!EMAIL.test(email)) fail(400, 'That doesn’t look like an email address');
  const client = db.prepare("SELECT id, name FROM users WHERE role='client' AND is_demo=0 AND lower(email)=?").get(email);
  if (client && ctx.body.promote !== true) {
    fail(409, `${client.name} already uses the app as a client with that email. Adding them turns that account into a coach account.`);
  }
  const was = coachByEmail(db, email), admin = ctx.body.admin === true, onServer = config.coachEmails.includes(email);
  if (was) return { email, promoted: false, alreadyCoach: true, admin: false, onServer };
  if (admin) requireCode(ctx, ctx.body.code);
  tx(db, () => {
    db.prepare('INSERT INTO coach_emails (email, added_by, added_at, admin) VALUES (?,?,?,?) ON CONFLICT(email) DO UPDATE SET admin=excluded.admin').run(email, ctx.self.id, nowIso(), admin ? 1 : 0);
    if (client) db.prepare("UPDATE users SET role='coach', coach_id=NULL, admin=? WHERE id=?").run(admin ? 1 : 0, client.id);
  });
  return { email, promoted: !!client, alreadyCoach: false, admin, onServer };
}

function removeEmail(_req, ctx) {
  requireMainCoach(ctx);
  const { db, config } = ctx;
  const email = String(ctx.params.email ?? '').toLowerCase();
  if (config.coachEmails.includes(email)) fail(409, 'That email is set on the server (COACH_EMAILS), so it can’t be removed here');
  const coach = coachByEmail(db, email);
  if (coach) fail(409, `${coach.name} has already joined as a coach. Remove them from the list of coaches instead.`);
  if (!db.prepare('DELETE FROM coach_emails WHERE email=?').run(email).changes) fail(404, 'Not found');
  return { ok: true };
}

/** POST /api/coach/team/:id/admin {admin, code}. The code is only for giving it. */
function setAdmin(_req, ctx) {
  requireMainCoach(ctx);
  const c = otherCoach(ctx), { db } = ctx, admin = ctx.body.admin === true, email = String(c.email ?? '').toLowerCase();
  if (admin) requireCode(ctx, ctx.body.code);
  tx(db, () => {
    if (admin) makeAdmin(db, c.id, ctx.user.id); else db.prepare('UPDATE users SET admin=0 WHERE id=?').run(c.id);
    db.prepare('UPDATE coach_emails SET admin=? WHERE email=?').run(admin ? 1 : 0, email);
  });
  closeStreamsOf(c.id);
  return { ok: true, name: c.name, admin };
}

/** POST /api/coach/team/:id/hand-over {code}. An admin may name themselves, to take over. */
function handOver(_req, ctx) {
  requireMainCoach(ctx);
  const { db, user: from, self } = ctx, taking = ctx.params.id === self.id && self.id !== from.id;
  const to = taking ? db.prepare('SELECT * FROM users WHERE id=?').get(self.id) : otherCoach(ctx);
  if (!to.admin) fail(409, `Make ${to.name} a full admin first, then hand over to them`);
  requireCode(ctx, ctx.body.code);
  tx(db, () => {
    clearWork(db, to.id);
    moveWork(db, from.id, to.id);
    // The portrait, reply times, switches and calendar link are part of the work, though they sit on the account.
    db.prepare('UPDATE users SET admin=1, coach_settings=NULL, cal_feed_hash=NULL WHERE id=?').run(from.id);
    db.prepare('UPDATE users SET coach_settings=?, cal_feed_hash=? WHERE id=?').run(from.coach_settings, from.cal_feed_hash, to.id);
    db.prepare("INSERT INTO meta (key, value) VALUES ('main_coach', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(to.id);
  });
  for (const id of [from.id, to.id]) closeStreamsOf(id);
  return { ok: true, name: to.name };
}

/** POST /api/coach/team/:id/remove {code} */
function removeCoach(_req, ctx) {
  requireMainCoach(ctx);
  const gone = otherCoach(ctx), { db, config } = ctx, email = String(gone.email ?? '').toLowerCase();
  // They would be a coach again at their next sign-in.
  if (config.coachEmails.includes(email)) fail(409, `${gone.name}'s email is set on the server (COACH_EMAILS). Take it out there first.`);
  requireCode(ctx, ctx.body.code);
  tx(db, () => {
    moveWork(db, gone.id, ctx.user.id);
    db.prepare('DELETE FROM coach_emails WHERE email=?').run(email);
    db.prepare('DELETE FROM users WHERE id=?').run(gone.id);
  });
  closeStreamsOf(gone.id);
  return { ok: true, name: gone.name };
}

export function teamRoutes(r) {
  r.add('GET', '/api/coach/team', getTeam);
  r.add('POST', '/api/coach/team', addCoach);
  r.add('DELETE', '/api/coach/team/:email', removeEmail);
  r.add('POST', '/api/coach/team/:id/admin', setAdmin);
  r.add('POST', '/api/coach/team/:id/hand-over', handOver);
  r.add('POST', '/api/coach/team/:id/remove', removeCoach);
}
