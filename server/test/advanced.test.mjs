/** Advanced tools (server/advanced.mjs): off by default, and what the hidden pages did by themselves stops with them. */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { makeWorld } from './helpers.mjs';
import { sendMessage } from '../messages.mjs';
import { notifyCoach } from '../notifications.mjs';
import { newId, nowIso, setCoachPref } from '../store.mjs';
import { addDays, londonDay, londonToUtc } from '../time.mjs';

let w;
before(async () => { w = await makeWorld({ simple: true }); setCoachPref(w.db, w.coach.id, 'outreach.quietHours', 'off'); setCoachPref(w.db, w.coach.id, 'outreach.dailyCap', 50); });
after(() => w.close());
beforeEach(() => setCoachPref(w.db, w.coach.id, 'desk.advanced', false));

const count = (sql, ...a) => w.db.prepare(sql).get(...a).n;
const sent = c => count('SELECT COUNT(*) n FROM messages WHERE client_id=? AND from_role=\'coach\'', c.id);
const set = on => w.ok('PUT', '/api/coach/advanced', { as: w.coach, body: { on } });
const today = londonDay();

function automation(trigger, steps = [{ id: 's1', type: 'action', action: 'message.send', params: { text: 'Hello from a robot' } }]) {
  const id = newId('au');
  w.db.prepare("INSERT INTO automations (id, coach_id, name, status, trigger, steps, settings, created_at, updated_at, live_at) VALUES (?,?,'Robot','live',?,?,?,?,?,?)")
    .run(id, w.coach.id, JSON.stringify(trigger), JSON.stringify(steps), JSON.stringify({ reentry: 'always' }), nowIso(), nowIso(), '2026-01-01T00:00:00Z');
  return id;
}
const runs = id => count('SELECT COUNT(*) n FROM automation_runs WHERE automation_id=?', id);

describe('the switch', () => {
  test('is off until a coach turns it on, names what is running, and is the coach\'s own', async () => {
    w.db.prepare('DELETE FROM coach_prefs WHERE key=?').run('desk.advanced');
    assert.deepEqual(await w.ok('GET', '/api/coach/advanced', { as: w.coach }), { on: false, running: [] });
    const id = automation({ type: 'event', event: 'message.received' });
    assert.deepEqual(await set(true), { on: true, running: ['1 automation'] });
    assert.equal((await w.ok('GET', '/api/coach/advanced', { as: w.user('Other', 'coach') })).on, false);
    assert.equal((await w.call('GET', '/api/coach/advanced', { as: w.client })).status, 403);
    assert.equal((await w.call('PUT', '/api/coach/advanced', { as: w.coach, body: { on: 'yes' } })).status, 400);
    w.db.prepare('DELETE FROM automations WHERE id=?').run(id);
  });
});

describe('while it is off', () => {
  test('automations neither start nor move on; turning it on drops what fell due meanwhile and starts fresh', async () => {
    const c = w.user('Auto', 'client', w.coach.id);
    const id = automation({ type: 'event', event: 'message.received' });
    const say = async () => { await w.ok('POST', '/api/messages', { as: c, body: { text: 'Hi' } }); await w.settle(); await w.tick('automations.advance', new Date()); await w.settle(); };
    await say();
    assert.deepEqual([runs(id), sent(c)], [0, 0]);
    // One already on its way when the switch went off.
    w.db.prepare("INSERT INTO automation_runs (id, automation_id, coach_id, client_id, status, step_index, next_at, started_at) VALUES ('ar_old',?,?,?,'active',0,?,?)")
      .run(id, w.coach.id, c.id, new Date(Date.now() - 3_600_000).toISOString(), nowIso());
    await w.tick('automations.advance', new Date());
    assert.equal(sent(c), 0);
    await set(true);
    assert.equal(w.db.prepare("SELECT status FROM automation_runs WHERE id='ar_old'").get().status, 'stopped');
    await w.tick('automations.advance', new Date());
    assert.equal(sent(c), 0);
    await say();
    assert.equal(sent(c), 1);
    w.db.prepare('DELETE FROM automations WHERE id=?').run(id);
  });

  test('a scheduled broadcast waits, and is cancelled rather than sent late; a message scheduled in a chat still goes', async () => {
    const c = w.user('Broad', 'client', w.coach.id);
    const add = (id, broadcast, at) => w.db.prepare('INSERT INTO scheduled_messages (id, coach_id, client_id, body, broadcast_id, send_at, created_at) VALUES (?,?,?,?,?,?,?)').run(id, w.coach.id, c.id, id, broadcast, at, nowIso());
    const { broadcast } = await w.ok('POST', '/api/broadcasts', { as: w.coach, body: { name: 'News', body: 'All', audience: { clientIds: [c.id] } } });
    const past = new Date(Date.now() - 60_000).toISOString();
    w.db.prepare("UPDATE broadcasts SET status='scheduled', send_at=? WHERE id=?").run(past, broadcast.id);
    add('sm_all', broadcast.id, past); add('sm_one', null, past);
    await w.tick('outreach.send', new Date());
    assert.deepEqual(w.db.prepare('SELECT text FROM messages WHERE client_id=?').all(c.id).map(m => m.text), ['sm_one']);
    assert.equal(w.db.prepare('SELECT status FROM broadcasts WHERE id=?').get(broadcast.id).status, 'scheduled');
    await set(true);
    await w.tick('outreach.send', new Date());
    assert.equal(sent(c), 1);
    assert.equal(w.db.prepare('SELECT status FROM broadcasts WHERE id=?').get(broadcast.id).status, 'cancelled');
  });

  test('nothing sends as an automation, campaign or broadcast, held messages included; the coach still can', () => {
    const c = w.user('Gate', 'client', w.coach.id);
    const send = via => sendMessage(w.db, w.config, { coachId: w.coach.id, clientId: c.id, text: 'x', via, now: londonToUtc(addDays(today, 1), '12:00') });
    for (const via of ['automation', 'campaign', 'broadcast']) assert.equal(send(via).skipped, 'advanced tools are off');
    for (const via of ['coachAction', 'scheduled', 'autoflow', 'dunning']) assert.ok(send(via).message, via);
  });

  test('the bell keeps quiet about hidden pages, not about people', () => {
    const tell = kind => !!notifyCoach(w.db, w.config, w.coach.id, { kind, title: kind });
    assert.deepEqual(['streak', 'task', 'automation', 'detractor', 'lead', 'voiceFlag'].map(tell), [false, false, false, false, true, true]);
  });

  test('campaigns stand still for this coach and move for one who has them on', async () => {
    const other = w.user('Keen', 'coach');
    setCoachPref(w.db, other.id, 'desk.advanced', true);
    // An invitation nobody answered for months: the sweep closes it (and could message whoever is next in line).
    const invite = coach => {
      const c = w.user('Invited', 'client', coach.id), cp = newId('cp'), e = newId('ce');
      w.db.prepare("INSERT INTO campaigns (id, coach_id, name, status, start_mode, length_days, created_at, updated_at) VALUES (?,?,'C','live','rolling',7,?,?)").run(cp, coach.id, nowIso(), nowIso());
      w.db.prepare("INSERT INTO campaign_enrolments (id, campaign_id, coach_id, client_id, status, invited_at) VALUES (?,?,?,?,'invited','2026-01-01T09:00:00Z')").run(e, cp, coach.id, c.id);
      return () => w.db.prepare('SELECT status FROM campaign_enrolments WHERE id=?').get(e).status;
    };
    const mine = invite(w.coach), theirs = invite(other);
    assert.ok((await w.ok('GET', '/api/coach/advanced', { as: w.coach })).running.includes('1 campaign'));
    await w.tick('campaigns.tick', new Date());
    assert.deepEqual([mine(), theirs()], ['invited', 'declined']);
  });

  test('search, Needs you and To do leave out what only hidden pages show, and bring it back', async () => {
    const c = w.user('Quill Findme', 'client', w.coach.id);
    w.db.prepare("INSERT INTO campaigns (id, coach_id, name, status, start_mode, length_days, created_at, updated_at) VALUES ('cp_f',?,'Findme Challenge','live','rolling',7,?,?)").run(w.coach.id, nowIso(), nowIso());
    const find = async () => (await w.ok('GET', '/api/search?q=Findme', { as: w.coach })).results.map(r => r.path);
    assert.deepEqual((await find()).filter(p => p.startsWith('/campaigns')), []);
    assert.ok((await find()).some(p => p.includes(c.id)));
    w.db.prepare("INSERT INTO ai_reviews (id, coach_id, client_id, surface, kind, intent, job, draft, rewrite, verdict, summary, issues, facts_used, provider, decision, created_at) VALUES ('ar_d',?,?,'message','draft','nudge','done','','Hi','ok','Draft ready','[]','[]','stub','pending',?)").run(w.coach.id, c.id, nowIso());
    const kinds = async () => (await w.ok('GET', '/api/inbox', { as: w.coach })).items.map(i => i.kind);
    assert.ok(!(await kinds()).includes('draft'));
    await set(true);
    assert.ok((await find()).some(p => p.startsWith('/campaigns')));
    assert.ok((await kinds()).includes('draft'));
  });

  test('no new referral offers while the page is hidden', async () => {
    const c = w.user('Ref', 'client', w.coach.id);
    w.db.prepare("INSERT INTO referral_settings (coach_id, active, reward_kind, reward_value, notify_referrer, reward_text, updated_at) VALUES (?,1,'credit',2000,1,'',?)").run(w.coach.id, nowIso());
    assert.equal((await w.ok('GET', '/api/referral/mine', { as: c })).active, false);
    await set(true);
    assert.equal((await w.ok('GET', '/api/referral/mine', { as: c })).active, true);
  });
});
