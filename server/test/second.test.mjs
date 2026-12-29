/** The coach's second step at sign-in (server/second.mjs), over HTTP, with a real authenticator's arithmetic. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { issueSession, needsSecond } from '../auth.mjs';
import { loadConfig } from '../config.mjs';
import { qr } from '../qr.mjs';
import { resetLimits } from '../ratelimit.mjs';
import { base32, resetSecond, stepAt, totp } from '../second.mjs';
import { hash } from '../store.mjs';
import { makeWorld } from './helpers.mjs';

let w;
before(async () => { w = await makeWorld({ config: { dataDir: mkdtempSync(join(tmpdir(), 'jk-second-')) } }); w.config.secondStep = true; });
after(() => w.close());
beforeEach(() => resetLimits());

const bytesOf = key => { const bits = [...key.replaceAll(' ', '')].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
/** A code no earlier test used: the clock allows one step ahead, so forget the last used one. */
const codeFor = key => { w.db.prepare('UPDATE second_factors SET last_step=0').run(); return totp(bytesOf(key), stepAt()); };
const start = (sub = 'helper-coach', email = 'coach@example.com') => w.appleSignIn(sub, email);
const finish = (ticket, code) => w.call('POST', '/api/auth/second', { body: { ticket, code } });
let key, token, codes;

describe('second step', () => {
  test('is always on for a real server, and matches the published test values (RFC 6238)', () => {
    const live = loadConfig({ SUPPORT_EMAIL: 's@example.com' });
    assert.deepEqual([0, 1].map(is_demo => needsSecond(live, { role: 'coach', is_demo })), [true, false]);
    const k = Buffer.from('12345678901234567890');
    assert.deepEqual([59, 1111111109, 1111111111, 1234567890, 2000000000].map(t => totp(k, Math.floor(t / 30))), ['287082', '081804', '050471', '005924', '279037']);
    assert.equal(base32(k), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.equal(qr('otpauth://totp/x').length, 21);
  });

  test('a client signs in as before', async () => {
    const r = await w.appleSignIn('client-2', 'pat@example.com');
    assert.ok(r.token);
    assert.equal(r.second, undefined);
  });

  test('a coach gets a ticket and no session, sets up once, and gets ten backup codes', async () => {
    const r = await start();
    assert.equal(r.token, undefined);
    assert.equal(r.me, undefined);
    assert.match(r.second.setup.uri, /^otpauth:\/\/totp\/JK%20Performance%3A/);
    assert.equal((await w.call('GET', '/api/me', { token: r.second.ticket })).status, 401);
    key = r.second.setup.key;
    const other = await start(); // a second window, still open while the first finishes
    assert.equal((await finish(r.second.ticket, '000000')).status, 400);
    const done = await finish(r.second.ticket, codeFor(key));
    assert.equal(done.status, 200);
    ({ token, backupCodes: codes } = done.body);
    assert.equal(codes.length, 10);
    assert.equal((await w.call('GET', '/api/coach/clients', { token })).status, 200);
    assert.equal((await finish(r.second.ticket, codeFor(key))).status, 401, 'a ticket works once');
    assert.equal((await finish(other.second.ticket, totp(bytesOf(other.second.setup.key), stepAt()))).status, 401, 'nobody can swap the authenticator with an older ticket');
  });

  test('later sign-ins ask for a code, which never works twice', async () => {
    const a = await start(), b = await start();
    assert.equal(a.second.setup, null);
    const code = codeFor(key);
    assert.equal((await finish(a.second.ticket, code)).status, 200);
    assert.equal((await finish(b.second.ticket, code)).status, 400);
  });

  test('a backup code works once, however it is typed', async () => {
    assert.equal((await finish((await start()).second.ticket, codes[0].toLowerCase().replace('-', ' '))).status, 200);
    assert.equal((await finish((await start()).second.ticket, codes[0])).status, 400);
    assert.equal((await w.ok('GET', '/api/auth/security', { token })).backupLeft, 9);
  });

  test('guessing stops: five tries a ticket, ten in 15 minutes a coach', async () => {
    const { ticket } = (await start()).second;
    const seen = [];
    for (let i = 0; i < 6; i++) seen.push((await finish(ticket, '000000')).status);
    assert.deepEqual(seen, [400, 400, 400, 400, 400, 401]);
    const next = (await start()).second.ticket;
    for (let i = 0; i < 4; i++) await finish(next, '000000');
    assert.equal((await finish((await start()).second.ticket, codeFor(key))).status, 429);
  });

  test('a session without the second step opens nothing: from before it existed, or from when the coach was a client', async () => {
    assert.equal((await w.call('GET', '/api/me', { token: issueSession(w.db, w.coach.id, 'web') })).status, 401);
    const c = w.user('Promoted', 'client', w.coach.id);
    assert.equal((await w.call('GET', '/api/me', { token: c.token })).status, 200);
    w.db.prepare("UPDATE users SET role='coach', coach_id=NULL WHERE id=?").run(c.id);
    assert.equal((await w.call('GET', '/api/me', { token: c.token })).status, 401);
  });

  test('a sign-in code from the app still needs the second step in the browser', async () => {
    const { code } = await w.ok('POST', '/api/auth/link-code', { token });
    const r = await w.ok('POST', '/api/auth/link', { body: { code } });
    assert.equal(r.token, undefined);
    assert.ok(r.second.ticket);
  });

  test('sign out everywhere keeps only this one, and quiets the other phones', async () => {
    for (const t of ['this-phone', 'old-phone']) w.db.prepare('INSERT INTO push_tokens (token, user_id, env, created_at, updated_at) VALUES (?,?,\'production\',?,?)').run(t, w.coach.id, 'x', 'x');
    const other = (await finish((await start()).second.ticket, codeFor(key))).body.token;
    const s = await w.ok('GET', '/api/auth/security', { token });
    assert.ok(s.devices.length > 1);
    assert.equal(s.devices.filter(d => d.here).length, 1);
    await w.ok('DELETE', '/api/auth/sessions?push=this-phone', { token });
    assert.equal((await w.call('GET', '/api/me', { token: other })).status, 401);
    assert.equal((await w.call('GET', '/api/me', { token })).status, 200);
    assert.deepEqual(w.db.prepare('SELECT token FROM push_tokens WHERE user_id=?').all(w.coach.id).map(r => r.token), ['this-phone']);
  });

  test('new backup codes and a new authenticator both need a current code; a new one ends the old', async () => {
    assert.equal((await w.call('POST', '/api/auth/backup-codes', { token, body: { code: '000000' } })).status, 400);
    const fresh = (await w.ok('POST', '/api/auth/backup-codes', { token, body: { code: codeFor(key) } })).backupCodes;
    assert.equal((await w.call('POST', '/api/auth/backup-codes', { token, body: { code: codes[1] } })).status, 400, 'the old codes are gone');
    const { second } = await w.ok('POST', '/api/auth/second/replace', { token, body: { code: fresh[0] } });
    const old = key;
    const done = await finish(second.ticket, totp(bytesOf(second.setup.key), stepAt()));
    assert.equal(done.status, 200);
    key = second.setup.key;
    assert.equal((await w.call('GET', '/api/me', { token })).status, 401);
    token = done.body.token;
    assert.equal((await finish((await start()).second.ticket, codeFor(old))).status, 400);
    assert.equal((await finish((await start()).second.ticket, codeFor(key))).status, 200);
  });

  test('handing over the business needs a code', async () => {
    const to = w.user('Next', 'coach');
    w.db.prepare('UPDATE users SET admin=1 WHERE id=?').run(to.id);
    assert.equal((await w.call('POST', `/api/coach/team/${to.id}/hand-over`, { token, body: {} })).status, 400);
    assert.equal(w.db.prepare("SELECT 1 FROM meta WHERE key='main_coach'").get(), undefined);
  });

  test('the secret is not readable in the database, and a reset starts again', async () => {
    const row = w.db.prepare('SELECT * FROM second_factors WHERE user_id=?').get(w.coach.id);
    assert.ok(!JSON.stringify(row).includes(key.replaceAll(' ', '')) && !row.secret.includes(bytesOf(key).toString('base64').slice(0, 20)));
    assert.ok(!row.backup.includes(codes[2]));
    assert.equal(readFileSync(join(w.config.dataDir, 'secrets', 'sign-in.key')).length, 32);
    resetSecond(w.db, w.coach.id);
    assert.equal((await w.call('GET', '/api/me', { token })).status, 401);
    assert.ok((await start()).second.setup);
    assert.equal(w.db.prepare('SELECT COUNT(*) n FROM sessions WHERE hash=?').get(hash(token)).n, 0);
  });
});
