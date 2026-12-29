/**
 * A coach's own session types and programmes in use: their bookable times, the waitlist, an exercise of their own, and
 * what a programme says about itself (docs/API.md "Session types" and "Programmes").
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, londonDay, londonToUtc } from '../time.mjs';
import { makeWorld } from './helpers.mjs';

let w, other, sam, kim;
const as = (who, method, path, body) => w.ok(method, path, { as: who, body });
const said = async (who, method, path, body) => { const r = await w.call(method, path, { as: who, body }); return [r.status, r.body.error]; };
const D = addDays(londonDay(), 5), at = t => londonToUtc(D, t).toISOString();
const client = async (n, plan = 'none') => { const c = await w.signIn(`use-${n}`, `use-${n}@example.com`, { givenName: n, familyName: 'Test' }); w.db.prepare('UPDATE users SET coach_id=?, plan=? WHERE id=?').run(w.coach.id, plan, c.id); return c; };
before(async () => {
  w = await makeWorld({ config: { gateServices: false } });
  other = await w.signIn('use-coach2', 'coach2@example.com', { givenName: 'Other', familyName: 'Coach' });
  [sam, kim] = [await client('Sam'), await client('Kim')];
});
after(() => w.close());

describe('session types in use', () => {
  const rules = async () => (await as(w.coach, 'GET', '/api/availability')).rules;
  const add = async body => (await as(w.coach, 'POST', '/api/coach/session-types', body)).added;
  const change = (id, body) => as(w.coach, 'PUT', `/api/coach/session-types/${id}`, body);
  const daily = (typeId, start, end, more = {}) => [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, start, end, typeId, ...more }));

  test('hours nobody has saved are as long as, and where, the coach says', async () => {
    await change('inperson', { minutes: 45, place: 'Riverside Gym' });
    assert.deepEqual((await rules()).map(r => [r.typeId, r.slotMinutes, r.location])[0], ['inperson', 45, 'Riverside Gym']);
    await change('inperson', { minutes: 60, place: '' });
  });

  test('saved hours follow a type\'s length and place, a window set by hand does not', async () => {
    const id = await add({ name: 'Rehab', kind: 'inperson', minutes: 30, place: 'Clinic' });
    await as(w.coach, 'PUT', '/api/availability', { rules: [{ weekday: 1, start: '07:00', end: '09:00', typeId: id }, { weekday: 2, start: '07:00', end: '09:00', typeId: id, slotMinutes: 20, location: 'At home' }] });
    await change(id, { minutes: 40, place: 'New clinic' });
    assert.deepEqual((await rules()).map(r => [r.slotMinutes, r.location]), [[40, 'New clinic'], [20, 'At home']]);
    // Hours that are all in one place take the new one, whatever they said before.
    await as(w.coach, 'PUT', '/api/availability', { rules: [{ weekday: 1, start: '07:00', end: '09:00', typeId: id, location: 'Studio 9' }] });
    await change(id, { place: 'The barn' });
    assert.equal((await rules())[0].location, 'The barn');
    // How it happens can change while nobody has booked it, and its hours go along; a group has none.
    await change(id, { kind: 'video' });
    assert.deepEqual((await rules()).map(r => [r.kind, r.typeId]), [['video', id]]);
    await change(id, { kind: 'group' });
    assert.equal((await rules()).length, 0);
    await as(w.coach, 'DELETE', `/api/coach/session-types/${id}`);
  });

  test('deleting an unused type takes its hours, and only its hours', async () => {
    const id = await add({ name: 'Mistake', kind: 'inperson', minutes: 60 });
    await as(w.coach, 'PUT', '/api/availability', { rules: [...daily('inperson', '07:00', '12:00', { slotMinutes: 60 }), ...daily(id, '07:00', '12:00')] });
    await as(w.coach, 'DELETE', `/api/coach/session-types/${id}`);
    assert.deepEqual([...new Set((await rules()).map(r => r.typeId))], ['inperson']);
  });

  test('the waitlist waits for a type: that type, or a time it can be booked too, and nothing else', async () => {
    const massage = await add({ name: 'Sports massage', kind: 'inperson', minutes: 45 }), long = await add({ name: 'Assessment', kind: 'inperson', minutes: 90 });
    await as(w.coach, 'PUT', '/api/availability', { rules: [...daily('inperson', '07:00', '10:00', { slotMinutes: 60 }), ...daily(massage, '07:00', '10:00'), ...daily(long, '14:00', '17:00')] });
    const wait = async (who, body) => (await as(who, 'POST', '/api/waitlist', { fromDay: D, toDay: D, ...body })).item;
    const m = await wait(kim, { typeId: massage }), l = await wait(kim, { typeId: long }), any = await wait(kim, { kind: 'any' });
    assert.deepEqual([m.kind, m.typeId, m.typeName, any.typeId, any.typeName], ['inperson', massage, 'Sports massage', null, null]);
    assert.equal((await said(kim, 'POST', '/api/waitlist', { fromDay: D, toDay: D, typeId: 'group' }))[0], 400);
    // An hour in person goes at 07:00: a massage starts then as well, an assessment never does.
    const b = await as(sam, 'POST', '/api/bookings', { start: at('07:00'), typeId: 'inperson' });
    await w.settle();
    await as(w.coach, 'DELETE', `/api/bookings/${b.id}`);
    await w.settle();
    const items = async who => new Map((await as(who, 'GET', '/api/waitlist')).items.map(i => [i.id, i]));
    let now = await items(w.coach);
    assert.deepEqual([now.get(m.id).matchStart, now.get(l.id).matchStart, now.get(any.id).matchStart], [at('07:00'), null, at('07:00')]);
    await as(w.coach, 'POST', `/api/waitlist/${m.id}/offer`, { start: at('07:00') });
    assert.match(w.db.prepare('SELECT text FROM messages WHERE client_id=? ORDER BY rowid DESC LIMIT 1').get(kim.id).text, /a time for Sports massage has opened on/);
    // Someone is waiting for it, so it can be switched off and renamed, not lost.
    assert.match((await said(w.coach, 'DELETE', `/api/coach/session-types/${long}`))[1], /used by the waitlist/);
    await change(long, { name: 'Full assessment' });
    now = await items(w.coach);
    assert.equal(now.get(l.id).typeName, 'Full assessment');
    // With another coach since: their types are not this one's, so it is any in-person time again.
    w.db.prepare('UPDATE users SET coach_id=? WHERE id=?').run(other.id, kim.id);
    const theirs = (await items(other)).get(l.id);
    assert.deepEqual([theirs.typeId, theirs.typeName, theirs.kind], [null, null, 'inperson']);
    w.db.prepare('UPDATE users SET coach_id=? WHERE id=?').run(w.coach.id, kim.id);
  });
});

describe('programmes', () => {
  const lib = async (who, q = '') => (await as(who, 'GET', `/api/exercises?q=${encodeURIComponent(q)}`)).exercises;

  test('an exercise of the coach\'s own: theirs to rename and take out, nobody else\'s to see, and never lost from a workout', async () => {
    const ex = await as(w.coach, 'POST', '/api/exercises', { name: 'Sandbag to shoulder', category: 'Conditioning' });
    assert.deepEqual([ex.equipment, ex.pattern, ex.videoUrl, ex.own], ['', '', null, true]);
    assert.equal((await lib(w.coach, 'sandbag')).length, 1);
    assert.equal((await lib(sam, 'sandbag')).length, 1, 'their client can log it');
    assert.equal((await lib(other, 'sandbag')).length, 0);
    assert.equal((await said(other, 'PUT', `/api/exercises/${ex.id}`, { name: 'Mine' }))[0], 404);
    assert.equal((await said(other, 'POST', '/api/programs', { name: 'Theirs', workouts: [{ dayOffset: 0, title: 'A', items: [{ exerciseId: ex.id, sets: 1, reps: '1' }] }] }))[0], 400);
    assert.deepEqual(await said(w.coach, 'POST', '/api/exercises', { name: 'back squat', category: 'Legs' }), [409, 'Back Squat is already in the library']);
    assert.equal((await said(w.coach, 'POST', '/api/exercises', { name: 'Odd', category: 'Legs', videoUrl: 'javascript:alert(1)' }))[0], 400);
    assert.equal((await said(w.coach, 'DELETE', '/api/exercises/ex_back-squat'))[0], 404, 'the ones everyone starts with stay');
    const p = await as(w.coach, 'POST', '/api/programs', { name: 'Odd objects', weeks: 1, workouts: [{ dayOffset: 0, title: 'A', items: [{ exerciseId: ex.id, sets: 3, reps: '5' }] }] });
    await as(w.coach, 'POST', `/api/programs/${p.id}/assign`, { clientId: sam.id, startDate: londonDay(), publish: true });
    await as(w.coach, 'PUT', `/api/exercises/${ex.id}`, { name: 'Sandbag over shoulder' });
    await as(w.coach, 'DELETE', `/api/exercises/${ex.id}`);
    assert.equal((await lib(w.coach, 'sandbag')).length, 0);
    const mine = (await as(sam, 'GET', '/api/workouts')).workouts[0], full = await as(w.coach, 'GET', `/api/workouts/${mine.id}`);
    assert.equal(full.items[0].exercise.name, 'Sandbag over shoulder');
    await as(w.coach, 'PUT', `/api/workouts/${mine.id}`, { ...full, items: full.items.map(i => ({ ...i, exerciseId: i.exercise.id, sets: 4 })) });
    assert.equal((await as(w.coach, 'PUT', `/api/programs/${p.id}`, { ...p, name: 'Odder objects' })).workouts[0].items.length, 1);
  });

  test('it says how long it is and how often it trains from what is in it', async () => {
    const workout = dayOffset => ({ dayOffset, title: `Day ${dayOffset + 1}`, items: [] });
    const p = await as(w.coach, 'POST', '/api/programs', { name: 'Grew', weeks: 1, daysPerWeek: 3, workouts: [0, 0, 1, 2, 3, 4, 700].map(workout) });
    assert.deepEqual([p.weeks, p.daysPerWeek], [101, 5], 'two in one day is one day; its last workout is in week 101');
    const blank = await as(w.coach, 'POST', '/api/programs', { name: 'Not written yet', weeks: 104, daysPerWeek: 6, workouts: [] });
    assert.deepEqual([blank.weeks, blank.daysPerWeek], [104, 6]);
  });

  test('it says what gives it by itself, and automatic steps that lost theirs say so in words', async () => {
    const p = await as(w.coach, 'POST', '/api/programs', { name: 'First block', weeks: 1, workouts: [] });
    const flow = await as(w.coach, 'POST', '/api/autoflows', { name: 'Welcome', trigger: 'manual', active: true, steps: [{ day: 2, action: 'program', programId: p.id }] });
    const list = async () => (await as(w.coach, 'GET', '/api/programs')).programs;
    assert.deepEqual((await list()).find(x => x.id === p.id).usedBy, ['Welcome']);
    await as(w.coach, 'DELETE', `/api/programs/${p.id}`);
    const now = (await as(w.coach, 'GET', '/api/autoflows')).autoflows.find(f => f.id === flow.id);
    assert.equal(now.steps[0].label, 'Programme · one you have deleted');
    assert.deepEqual(await said(w.coach, 'PUT', `/api/autoflows/${flow.id}`, { name: 'Welcome', trigger: 'manual', active: true, steps: now.steps }), [400, 'Day 2: choose a programme. The one it had is gone']);
  });
});
