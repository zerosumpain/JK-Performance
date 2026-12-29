import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import '../features.mjs';
import { createApp } from '../app.mjs';
import { issueSession, upsertIdentityUser } from '../auth.mjs';
import { seedCatalogue } from '../catalogue.mjs';
import { notify } from '../push.mjs';
import { stepAt, totp } from '../second.mjs';
import { nowIso, openStore } from '../store.mjs';

/** Two people with full admin over one business, and another coach who sees only their own. */
let server, base, db;
const sent = [];
const config = {
  dataDir: mkdtempSync(join(tmpdir(), 'jk-admins-')), appleAudience: 'com.jkperformance.app', secondStep: true,
  coachEmails: ['owner@example.com'], primaryCoachEmail: 'owner@example.com', supportEmail: 's@example.com', publicUrl: 'https://jk.example.com', gateServices: false, payments: false,
  demoCode: null, demoCoachCode: null, googleClientIds: [], appleServicesId: null, androidDownloadToken: null, fetchImpl: fetch,
  pushTransport: async (device, payload) => { sent.push([device.token, payload.aps.alert.title]); return { status: 200 }; },
};
const call = async (token, method, path, body) => {
  const res = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const get = async (token, path) => (await call(token, 'GET', path)).body;
const n = (sql, ...a) => db.prepare(sql).get(...a).n;
const unbase32 = text => { const bits = [...text.replace(/ /g, '')].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };

/** Signs in the whole way: a one-time code stands in for Google, then the authenticator. Gives the session and backup codes. */
async function signIn(id) {
  const { hash } = await import('../store.mjs');
  db.prepare('INSERT INTO link_codes (hash, user_id, expires_at, created_at) VALUES (?,?,?,?)').run(hash('AAAABBBB'), id, Date.now() + 60_000, nowIso());
  const { second } = (await call(null, 'POST', '/api/auth/link', { code: 'AAAA-BBBB' })).body;
  const out = await call(null, 'POST', '/api/auth/second', { ticket: second.ticket, code: totp(unbase32(second.setup.key), stepAt()) });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  return { token: out.body.token, me: out.body.me, codes: [...out.body.backupCodes] };
}

let owner, jo, pat, client, joId, patId;
before(async () => {
  db = openStore(':memory:');
  seedCatalogue(db);
  server = createApp(db, config);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const main = upsertIdentityUser(db, config, 'google', { sub: 'g-owner', email: 'owner@example.com' }, { givenName: 'Olive', familyName: 'Owner' });
  owner = { id: main.id, ...await signIn(main.id) };
  const ann = upsertIdentityUser(db, config, 'google', { sub: 'g-ann', email: 'ann@example.com' }, { givenName: 'Ann' });
  client = { id: ann.id, token: issueSession(db, ann.id) };
});
after(() => server.close());

test('giving full admin needs the authenticator; adding an ordinary coach does not', async () => {
  const no = await call(owner.token, 'POST', '/api/coach/team', { email: 'jo@example.com', admin: true });
  assert.equal(no.status, 400);
  assert.equal(n('SELECT COUNT(*) n FROM coach_emails'), 0);
  const yes = await call(owner.token, 'POST', '/api/coach/team', { email: 'jo@example.com', admin: true, code: owner.codes.pop() });
  assert.deepEqual([yes.status, yes.body.admin], [200, true]);
  assert.equal((await call(owner.token, 'POST', '/api/coach/team', { email: 'pat@example.com' })).body.admin, false);
  assert.deepEqual((await get(owner.token, '/api/coach/team')).emails.map(e => [e.email, e.admin]), [['owner@example.com', false], ['jo@example.com', true], ['pat@example.com', false]]);
});

test('an admin signs in as themselves and works on the same business', async () => {
  const row = upsertIdentityUser(db, config, 'google', { sub: 'g-jo', email: 'jo@example.com' }, { givenName: 'Jo' });
  joId = row.id;
  jo = await signIn(joId);
  assert.deepEqual([jo.me.id, jo.me.name, jo.me.personName, jo.me.email], [owner.id, 'Olive Owner', 'Jo', 'jo@example.com']);
  const names = async t => (await get(t, '/api/coach/clients')).clients.map(c => c.id);
  assert.deepEqual(await names(jo.token), [client.id]);
  assert.deepEqual(await names(jo.token), await names(owner.token));
  assert.equal((await call(jo.token, 'POST', '/api/messages', { clientId: client.id, text: 'Hello from Jo' })).status, 200);
  assert.equal(n('SELECT COUNT(*) n FROM messages WHERE text=? AND from_id=?', 'Hello from Jo', owner.id), 1);
  const team = await get(jo.token, '/api/coach/team');
  assert.deepEqual(team.coaches.map(c => [c.name, c.main, c.admin, c.you]), [['Olive Owner', true, true, false], ['Jo', false, true, true]]);
});

test('sign-in, authenticator, devices and one-time codes stay each person\'s own', async () => {
  const mine = await get(jo.token, '/api/auth/security'), theirs = await get(owner.token, '/api/auth/security');
  assert.deepEqual([mine.devices.length, theirs.devices.length], [1, 1]);
  assert.equal((await call(jo.token, 'POST', '/api/auth/backup-codes', { code: owner.codes.at(-1) })).status, 400, 'another person\'s code is no use');
  const fresh = await call(jo.token, 'POST', '/api/auth/backup-codes', { code: jo.codes.pop() });
  assert.equal(fresh.status, 200);
  jo.codes = fresh.body.backupCodes;
  await call(jo.token, 'POST', '/api/auth/link-code', {});
  assert.equal(n('SELECT COUNT(*) n FROM link_codes WHERE user_id=?', joId), 1);
  await call(jo.token, 'DELETE', '/api/auth/web-sessions');
  assert.equal((await call(owner.token, 'GET', '/api/me')).status, 200, 'the owner is still signed in');
  assert.equal((await call(jo.token, 'GET', '/api/me')).status, 401);
  // Back in with their own backup code.
  const { hash } = await import('../store.mjs');
  db.prepare('INSERT INTO link_codes (hash, user_id, expires_at, created_at) VALUES (?,?,?,?)').run(hash('CCCCDDDD'), joId, Date.now() + 60_000, nowIso());
  const { second } = (await call(null, 'POST', '/api/auth/link', { code: 'CCCCDDDD' })).body;
  assert.equal(second.setup, null);
  const back = await call(null, 'POST', '/api/auth/second', { ticket: second.ticket, code: jo.codes.pop() });
  assert.equal(back.status, 200);
  jo.token = back.body.token;
});

test('a client\'s message reaches both phones, and a client hears once', async () => {
  const phone = (t, who) => call(who, 'PUT', '/api/push/token', { token: t.repeat(64), platform: 'ios' });
  await phone('a', owner.token); await phone('b', jo.token); await phone('c', client.token);
  sent.length = 0;
  notify(db, config, owner.id, { title: 'Ann', body: 'Hi', kind: 'message' });
  notify(db, config, client.id, { title: 'JK', body: 'Hi', kind: 'message' });
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(sent.map(([t, title]) => [t[0], title]), [['a', 'Ann'], ['b', 'Ann'], ['c', 'JK']]);
});

test('an ordinary coach sees none of it and cannot change who coaches', async () => {
  patId = upsertIdentityUser(db, config, 'google', { sub: 'g-pat', email: 'pat@example.com' }, { givenName: 'Pat' }).id;
  pat = await signIn(patId);
  assert.equal(pat.me.id, patId);
  assert.deepEqual((await get(pat.token, '/api/coach/clients')).clients, []);
  assert.equal((await call(pat.token, 'GET', `/api/messages?clientId=${client.id}`)).status, 404);
  for (const [method, path, body] of [['GET', '/api/coach/team'], ['POST', '/api/coach/team', { email: 'x@example.com', admin: true, code: pat.codes[0] }],
    ['POST', `/api/coach/team/${patId}/admin`, { admin: true, code: pat.codes[0] }], ['POST', `/api/coach/team/${patId}/hand-over`, { code: pat.codes[0] }], ['POST', `/api/coach/team/${joId}/remove`, { code: pat.codes[0] }]]) {
    assert.equal((await call(pat.token, method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.equal(n('SELECT admin n FROM users WHERE id=?', patId), 0);
});

test('nobody removes the main coach or changes themselves', async () => {
  for (const what of ['remove', 'admin']) {
    assert.equal((await call(jo.token, 'POST', `/api/coach/team/${owner.id}/${what}`, { code: jo.codes[0] })).status, 409);
    assert.equal((await call(jo.token, 'POST', `/api/coach/team/${joId}/${what}`, { code: jo.codes[0] })).status, 409);
  }
  assert.equal(n('SELECT COUNT(*) n FROM users WHERE id IN (?,?)', owner.id, joId), 2);
});

test('an admin takes over as the coach clients see; both keep everything, and it goes back the same way', async () => {
  db.prepare('UPDATE users SET coach_settings=? WHERE id=?').run('{"voiceNotes":true,"replyExpectation":{"standard":"By tonight","priority":"Now"}}', owner.id);
  db.prepare("INSERT INTO tags (id, coach_id, name, created_at) VALUES ('t_vip', ?, 'VIP', ?)").run(owner.id, nowIso());
  assert.equal((await call(jo.token, 'POST', `/api/coach/team/${joId}/hand-over`, {})).status, 400, 'needs the code');
  assert.equal((await call(jo.token, 'POST', `/api/coach/team/${joId}/hand-over`, { code: jo.codes.pop() })).status, 200);
  assert.equal(db.prepare('SELECT coach_id FROM users WHERE id=?').get(client.id).coach_id, joId);
  assert.equal(n('SELECT COUNT(*) n FROM tags WHERE coach_id=?', joId), 1);
  assert.equal((await get(client.token, '/api/me')).coach.name, 'Jo');
  assert.equal((await get(client.token, '/api/me')).coach.replyExpectation.standard, 'By tonight');
  const me = await get(owner.token, '/api/me');
  assert.deepEqual([me.id, me.personName, me.email], [joId, 'Olive Owner', 'owner@example.com']);
  assert.deepEqual((await get(owner.token, '/api/coach/clients')).clients.map(c => c.id), [client.id]);
  assert.equal(upsertIdentityUser(db, config, 'google', { sub: 'g-new', email: 'new@example.com' }, {}).coach_id, joId, 'new sign-ups follow');
  assert.equal((await call(owner.token, 'POST', `/api/coach/team/${owner.id}/hand-over`, { code: owner.codes.pop() })).status, 200);
  assert.equal((await get(client.token, '/api/me')).coach.name, 'Olive Owner');
  assert.equal(n('SELECT COUNT(*) n FROM tags WHERE coach_id=?', owner.id), 1);
  assert.equal((await get(jo.token, '/api/coach/clients')).clients.length, 2);
});

test('admin off: a coach with no clients. Admin on: their clients join the main coach\'s', async () => {
  assert.equal((await call(owner.token, 'POST', `/api/coach/team/${joId}/admin`, { admin: false })).status, 200);
  assert.equal((await get(jo.token, '/api/me')).id, joId);
  assert.deepEqual((await get(jo.token, '/api/coach/clients')).clients, []);
  assert.equal((await call(jo.token, 'GET', '/api/coach/team')).status, 403);
  db.prepare("INSERT INTO users (id, name, role, coach_id, created_at) VALUES ('u_kit','Kit','client',?,?)").run(patId, nowIso());
  assert.equal((await call(owner.token, 'POST', `/api/coach/team/${patId}/admin`, { admin: true })).status, 400, 'needs the code');
  assert.equal((await call(owner.token, 'POST', `/api/coach/team/${patId}/admin`, { admin: true, code: owner.codes.pop() })).status, 200);
  assert.equal(db.prepare("SELECT coach_id FROM users WHERE id='u_kit'").get().coach_id, owner.id);
  assert.ok((await get(pat.token, '/api/coach/clients')).clients.some(c => c.id === 'u_kit'));
});

test('an admin deleting their account takes nothing of the business with it', async () => {
  const before = n('SELECT COUNT(*) n FROM users WHERE coach_id=?', owner.id);
  assert.equal((await call(pat.token, 'DELETE', '/api/me')).status, 200);
  assert.equal(n('SELECT COUNT(*) n FROM users WHERE id=?', patId), 0);
  assert.equal(n('SELECT COUNT(*) n FROM users WHERE id=?', owner.id), 1);
  assert.equal(n('SELECT COUNT(*) n FROM users WHERE coach_id=?', owner.id), before);
  assert.equal((await call(owner.token, 'DELETE', '/api/me')).status, 409, 'the main coach has clients');
});
