import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import '../features.mjs'; // loads every feature, so every table that names a coach is here
import { createApp } from '../app.mjs';
import { issueSession, upsertIdentityUser } from '../auth.mjs';
import { seedCatalogue } from '../catalogue.mjs';
import { nowIso, openStore } from '../store.mjs';

let server, base, db;
const config = {
  dataDir: mkdtempSync(join(tmpdir(), 'jk-team-')), appleAudience: 'com.jkperformance.app',
  coachEmails: ['server-coach@example.com'], primaryCoachEmail: 'jk@example.com',
  supportEmail: 's@example.com', publicUrl: 'https://jk.example.com', gateServices: false, payments: false,
  demoCode: null, demoCoachCode: null, googleClientIds: [], appleServicesId: null, androidDownloadToken: null, fetchImpl: fetch,
};
const user = (id, name, email, role, { coachId = null, demo = 0 } = {}) => {
  db.prepare('INSERT INTO users (id, email, name, role, coach_id, is_demo, created_at) VALUES (?,?,?,?,?,?,?)').run(id, email, name, role, coachId, demo, nowIso());
  return issueSession(db, id, 'web');
};
const call = async (token, method, path, body) => {
  const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const role = email => ({ ...db.prepare('SELECT role, coach_id FROM users WHERE lower(email)=?').get(email) });

let jk, other, demo, client;
before(async () => {
  db = openStore(':memory:');
  seedCatalogue(db);
  server = createApp(db, config);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  jk = user('u_jk', 'Coach JK', 'jk@example.com', 'coach');
  other = user('u_other', 'Other Coach', 'other@example.com', 'coach');
  demo = user('u_demo', 'Demo Coach', 'demo@example.com', 'coach', { demo: 1 });
  client = user('u_ann', 'Ann Lee', 'ann@example.com', 'client', { coachId: 'u_jk' });
});
after(() => server.close());

test('only the main coach manages the coach list; never the demo coach or a client', async () => {
  for (const [token, msg] of [[other, /main coach/], [demo, /demo coach/], [client, /Coaches only/]]) {
    const res = await call(token, 'POST', '/api/coach/team', { email: 'x@example.com' });
    assert.equal(res.status, 403);
    assert.match(res.body.error, msg);
  }
  assert.equal((await call(other, 'GET', '/api/coach/team')).status, 403);
});

test('an added email becomes a coach at its first sign-in', async () => {
  assert.equal((await call(jk, 'POST', '/api/coach/team', { email: 'not an email' })).status, 400);
  const added = await call(jk, 'POST', '/api/coach/team', { email: '  Sarah@Example.com ' });
  assert.equal(added.status, 200);
  assert.deepEqual(added.body, { email: 'sarah@example.com', promoted: false, alreadyCoach: false, admin: false, onServer: false });

  let team = (await call(jk, 'GET', '/api/coach/team')).body;
  assert.deepEqual(team.emails.map(e => [e.email, e.source, e.joined]), [['server-coach@example.com', 'server', false], ['sarah@example.com', 'settings', false]]);
  assert.deepEqual(team.coaches.map(c => [c.name, c.clients, c.you]), [['Coach JK', 1, true], ['Other Coach', 0, false]]);

  const sarah = upsertIdentityUser(db, config, 'google', { sub: 'g-sarah', email: 'sarah@example.com' }, { givenName: 'Sarah', familyName: 'Hill' });
  assert.equal(sarah.role, 'coach');
  assert.equal(sarah.coach_id, null);
  team = (await call(jk, 'GET', '/api/coach/team')).body;
  assert.equal(team.emails.find(e => e.email === 'sarah@example.com').joined, true);
  // A new client still belongs to the main coach.
  const ben = upsertIdentityUser(db, config, 'google', { sub: 'g-ben', email: 'ben@example.com' }, {});
  assert.equal(ben.coach_id, 'u_jk');
});

test('an existing client becomes a coach only when the main coach confirms', async () => {
  const asked = await call(jk, 'POST', '/api/coach/team', { email: 'ann@example.com' });
  assert.equal(asked.status, 409);
  assert.match(asked.body.error, /Ann Lee already uses the app as a client/);
  assert.deepEqual(role('ann@example.com'), { role: 'client', coach_id: 'u_jk' });
  const done = await call(jk, 'POST', '/api/coach/team', { email: 'ann@example.com', promote: true });
  assert.equal(done.body.promoted, true);
  assert.deepEqual(role('ann@example.com'), { role: 'coach', coach_id: null });
});

test('an email someone has joined with is not removed by itself', async () => {
  await call(jk, 'POST', '/api/coach/team', { email: 'later@example.com' });
  assert.equal((await call(jk, 'DELETE', `/api/coach/team/${encodeURIComponent('later@example.com')}`)).status, 200);
  assert.equal((await call(jk, 'DELETE', '/api/coach/team/later%40example.com')).status, 404);
  assert.equal((await call(jk, 'DELETE', '/api/coach/team/server-coach%40example.com')).status, 409);
  assert.equal((await call(jk, 'DELETE', '/api/coach/team/sarah%40example.com')).status, 409);
  // Removed: signing in with it later makes a client, not a coach.
  assert.equal(upsertIdentityUser(db, config, 'google', { sub: 'g-later', email: 'later@example.com' }, {}).role, 'client');
});

const n = (sql, ...a) => db.prepare(sql).get(...a).n;
function work(coachId, clientName) {
  const c = `u_${clientName}`, at = nowIso();
  db.prepare("INSERT INTO users (id, name, role, coach_id, created_at) VALUES (?,?,'client',?,?)").run(c, clientName, coachId, at);
  db.prepare("INSERT INTO messages (id, client_id, from_id, from_role, text, at) VALUES (?,?,?,'coach','Hi',?)").run(`m_${c}`, c, coachId, at);
  db.prepare("INSERT INTO client_notes (id, client_id, coach_id, body, created_at, updated_at) VALUES (?,?,?,'Knee',?,?)").run(`n_${c}`, c, coachId, at, at);
  db.prepare('INSERT INTO tags (id, coach_id, name, created_at) VALUES (?,?,?,?)').run(`t_${c}`, coachId, 'VIP', at);
  db.prepare('INSERT INTO client_tags (client_id, tag_id, added_at) VALUES (?,?,?)').run(c, `t_${c}`, at);
  return c;
}

test('removing a coach moves their clients and work to the main coach and ends their access', async () => {
  const sam = work('u_other', 'sam'), kim = work('u_jk', 'kim');
  assert.equal((await call(other, 'POST', '/api/coach/team/u_jk/remove', {})).status, 403);
  assert.equal((await call(jk, 'POST', '/api/coach/team/u_jk/remove', {})).status, 409);
  assert.equal((await call(jk, 'POST', '/api/coach/team/u_demo/remove', {})).status, 404);
  assert.equal((await call(jk, 'POST', '/api/coach/team/u_other/remove', {})).status, 200);
  assert.equal(db.prepare('SELECT coach_id FROM users WHERE id=?').get(sam).coach_id, 'u_jk');
  assert.equal(n("SELECT COUNT(*) n FROM messages WHERE client_id=? AND from_id='u_jk'", sam), 1);
  assert.equal(n("SELECT COUNT(*) n FROM client_notes WHERE client_id=? AND coach_id='u_jk'", sam), 1);
  // Both had a VIP tag: one tag now, on both people.
  assert.equal(n("SELECT COUNT(*) n FROM client_tags ct JOIN tags t ON t.id=ct.tag_id AND t.coach_id='u_jk' WHERE ct.client_id IN (?,?)", sam, kim), 2);
  assert.equal(n("SELECT COUNT(*) n FROM users WHERE id='u_other'"), 0);
  assert.equal((await call(other, 'GET', '/api/me')).status, 401);
});

test('handing over moves everything, makes them the main coach, and never moves a sign-in', async () => {
  const lee = db.prepare("SELECT id FROM users WHERE email='sarah@example.com'").get().id;
  const token = issueSession(db, lee, 'web');
  db.prepare("INSERT INTO push_tokens (token, user_id, env, created_at, updated_at) VALUES ('phone-of-jk','u_jk','production',?,?)").run(nowIso(), nowIso());
  const clients = n("SELECT COUNT(*) n FROM users WHERE coach_id='u_jk'");
  assert.ok(clients > 1);
  const early = await call(jk, 'POST', `/api/coach/team/${lee}/hand-over`, {});
  assert.equal(early.status, 409);
  assert.match(early.body.error, /full admin first/);
  assert.equal((await call(jk, 'POST', `/api/coach/team/${lee}/admin`, { admin: true })).status, 200);
  assert.equal((await call(jk, 'POST', `/api/coach/team/${lee}/hand-over`, {})).status, 200);
  assert.equal(n('SELECT COUNT(*) n FROM users WHERE coach_id=?', lee), clients);
  assert.equal(n("SELECT COUNT(*) n FROM push_tokens WHERE user_id='u_jk'"), 1);
  // The old main coach stays a full admin: the same work, their own sign-in.
  const old = (await call(jk, 'GET', '/api/me')).body;
  assert.deepEqual([old.id, old.email, old.personName], [lee, 'jk@example.com', 'Coach JK']);
  assert.equal((await call(token, 'GET', '/api/me')).body.id, lee);
  assert.equal((await call(jk, 'GET', '/api/coach/team')).status, 200);
  assert.equal((await call(token, 'GET', '/api/coach/team')).status, 200);
  // PRIMARY_COACH_EMAIL still names the old one: the handover wins for new sign-ups.
  assert.equal(upsertIdentityUser(db, config, 'google', { sub: 'g-new', email: 'new@example.com' }, {}).coach_id, lee);
});

test('nothing half-moves: two invoices with one number refuse the removal and leave everything as it was', async () => {
  const main = db.prepare("SELECT value FROM meta WHERE key='main_coach'").get().value, token = issueSession(db, main, 'web');
  user('u_twin', 'Twin Coach', 'twin@example.com', 'coach');
  const zed = work('u_twin', 'zed');
  const columns = db.prepare('PRAGMA table_info(invoices)').all();
  for (const [id, coach, client] of [['i_a', main, 'u_sam'], ['i_b', 'u_twin', zed]]) {
    const row = Object.fromEntries(columns.filter(c => c.notnull && c.dflt_value === null).map(c => [c.name, /INT/i.test(c.type) ? 0 : nowIso()]));
    Object.assign(row, { id, coach_id: coach, client_id: client, number: 'JK-1' });
    db.prepare(`INSERT INTO invoices (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
  }
  const res = await call(token, 'POST', '/api/coach/team/u_twin/remove', {});
  assert.equal(res.status, 409);
  assert.match(res.body.error, /nothing was moved/);
  assert.equal(db.prepare('SELECT coach_id FROM users WHERE id=?').get(zed).coach_id, 'u_twin');
});
