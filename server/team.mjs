import { requireCoach } from './access.mjs';
import { primaryCoachId } from './auth.mjs';
import { fail, str } from './http.mjs';
import { requireCode } from './second.mjs';
import { nowIso, tx } from './store.mjs';
import { closeStreamsOf } from './stream.mjs';

/**
 * Settings › Coaches. A coach runs their own clients, prices and money, and sees
 * nobody else's. The main coach also manages this list, and new sign-ups go to
 * them: the one it was handed to here, else PRIMARY_COACH_EMAIL's account, else
 * the first real coach. Never the demo coach, whose sign-in code is shared.
 *
 * - Add an email: whoever signs in with it (Apple, sharing it, or Google) becomes a
 *   coach. Someone using the app as a client is changed only with `promote: true`.
 * - Hand over: everything moves to another coach, who becomes the main coach.
 * - Remove a coach: everything moves to the main coach and the account goes.
 * The last two need a code from the authenticator app.
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireMainCoach(ctx) {
  requireCoach(ctx);
  if (ctx.user.is_demo) fail(403, 'The demo coach can’t change who coaches');
  if (primaryCoachId(ctx.db, ctx.config) !== ctx.user.id) fail(403, 'Only the main coach can change who coaches');
}

const coachByEmail = (db, email) => db.prepare("SELECT id, name FROM users WHERE role='coach' AND is_demo=0 AND lower(email)=?").get(email);
function otherCoach(ctx) {
  const c = ctx.db.prepare("SELECT * FROM users WHERE id=? AND role='coach' AND is_demo=0").get(ctx.params.id);
  if (!c) fail(404, 'Not found');
  if (c.id === ctx.user.id) fail(409, 'That’s you');
  return c;
}

/** Signing in stays each person's own: never moved with the work. Connected calendars too, being their private accounts. */
const PERSONAL = new Set(['sessions', 'link_codes', 'auth_handoffs', 'push_tokens', 'second_factors', 'second_tickets', 'calendar_sources', 'busy_blocks', 'calendar_prefs']);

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
      for (const c of columns) db.prepare(`UPDATE OR IGNORE ${t} SET ${c}=? WHERE ${c}=?`).run(to, from);
      if (columns.includes('coach_id') && columns.includes('client_id') && db.prepare(`SELECT 1 FROM ${t} WHERE coach_id=? AND client_id IS NOT NULL LIMIT 1`).get(from)) {
        fail(409, `Some records clash between the two coaches (${t.replaceAll('_', ' ')}), so nothing was moved. Contact support.`);
      }
    }
  });
}

function getTeam(_req, ctx) {
  requireMainCoach(ctx);
  const { db, config } = ctx;
  const coaches = db.prepare(`SELECT u.id, u.name, u.email,
      (SELECT COUNT(*) FROM users c WHERE c.coach_id = u.id AND c.role = 'client' AND c.is_demo = 0) AS clients
    FROM users u WHERE u.role = 'coach' AND u.is_demo = 0 ORDER BY u.created_at`).all()
    .map(c => ({ ...c, you: c.id === ctx.user.id, onServer: config.coachEmails.includes(String(c.email ?? '').toLowerCase()) }));
  const added = db.prepare('SELECT email, added_at FROM coach_emails ORDER BY added_at').all();
  const emails = [
    ...config.coachEmails.map(email => ({ email, source: 'server', addedAt: null })),
    ...added.filter(r => !config.coachEmails.includes(r.email)).map(r => ({ email: r.email, source: 'settings', addedAt: r.added_at })),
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
  db.prepare('INSERT OR IGNORE INTO coach_emails (email, added_by, added_at) VALUES (?,?,?)').run(email, ctx.user.id, nowIso());
  if (client) db.prepare("UPDATE users SET role='coach', coach_id=NULL WHERE id=?").run(client.id);
  return { email, promoted: !!client, alreadyCoach: !!coachByEmail(db, email) && !client, onServer: config.coachEmails.includes(email) };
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

/** POST /api/coach/team/:id/hand-over {code} */
function handOver(_req, ctx) {
  requireMainCoach(ctx);
  const to = otherCoach(ctx), { db } = ctx;
  requireCode(ctx, ctx.body.code);
  tx(db, () => {
    moveWork(db, ctx.user.id, to.id);
    db.prepare("INSERT INTO meta (key, value) VALUES ('main_coach', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(to.id);
  });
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
  r.add('POST', '/api/coach/team/:id/hand-over', handOver);
  r.add('POST', '/api/coach/team/:id/remove', removeCoach);
}
