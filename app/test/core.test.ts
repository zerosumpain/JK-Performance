import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daySample, sleepByNight } from '../src/lib/health-core';
import { OutboxCore, type Write } from '../src/lib/outbox-core';
import { tickHabit, withTicks } from '../src/lib/habits';
import { pence, preview } from '../src/lib/coach';
import type { Message, Week, Workout } from '../src/lib/types';
import { includes, offerLine, onOffer, yearlySaving, type Plan } from '../src/lib/plans';
import { countLabel, defaults, isDone, nextSet, prescription, setPath, withPending } from '../src/lib/workout';

const set = (n: number, reps: number): Write => ({ method: 'PUT', path: `/api/workouts/w/items/i/sets/${n}`, body: { load: '20', reps } });
const refuse = (status: number) => Object.assign(new Error('no'), { status });
function phone(text: string | null = null) {
  const disk = { text }, sent: Write[] = [];
  let answer: (w: Write) => void = () => {};
  const box = () => new OutboxCore({ read: () => disk.text, write: t => { disk.text = t; } }, async w => { answer(w); sent.push(w); });
  return { disk, sent, box, on: (f: typeof answer) => { answer = f; } };
}

test('offline sets survive a restart and go in order once there is signal', async () => {
  const p = phone(); p.on(() => { throw new Error('offline'); });
  const a = p.box(); a.adopt('sam');
  a.enqueue(set(1, 8)); a.enqueue(set(2, 8)); await a.flush();
  assert.equal(a.count(), 2);
  const b = p.box(); b.adopt('sam'); p.on(() => {});
  await b.flush();
  assert.deepEqual(p.sent.map(w => w.path.at(-1)), ['1', '2']);
  assert.equal(b.count(), 0);
  assert.equal(p.box().count(), 0);
});
test('a set is on disk before it is sent, so closing the app mid-send keeps it', () => {
  const p = phone(); const slow = new OutboxCore({ read: () => p.disk.text, write: t => { p.disk.text = t; } }, () => new Promise(() => {}));
  slow.adopt('sam'); slow.enqueue(set(1, 8)); void slow.flush();
  assert.equal(p.box().count(), 1);
});
test('a newer write to the same set replaces the older one and moves to the end', () => {
  const box = phone().box();
  box.enqueue(set(1, 8)); box.enqueue(set(2, 8)); box.enqueue(set(1, 10));
  assert.deepEqual(box.writes.map(w => [w.path.at(-1), (w.body as { reps: number }).reps]), [['2', 8], ['1', 10]]);
});
test('5xx, 429 and 401 are kept; a refusal is dropped with a reason and the rest still go', async () => {
  for (const status of [500, 503, 429, 408, 401]) { const p = phone(); p.on(() => { throw refuse(status); }); const b = p.box(); b.enqueue(set(1, 8)); await b.flush(); assert.equal(b.count(), 1, String(status)); }
  const p = phone(); p.on(w => { if (w.path.endsWith('/1')) throw refuse(404); });
  const b = p.box(); b.enqueue(set(1, 8)); b.enqueue(set(2, 8)); await b.flush();
  assert.equal(b.count(), 0); assert.equal(p.sent.length, 1); assert.match(b.lastError!, /couldn't be saved/);
});
test('a set changed while its old value is being sent is still sent', async () => {
  const p = phone(); const b = p.box(); let once = true;
  p.on(() => { if (once) { once = false; b.enqueue(set(1, 12)); } });
  b.enqueue(set(1, 8)); await b.flush();
  assert.deepEqual(p.sent.map(w => (w.body as { reps: number }).reps), [8, 12]);
});
test("someone else signing in never sends the last person's sets; damaged storage starts empty", () => {
  const p = phone(); const b = p.box(); b.adopt('sam'); b.enqueue(set(1, 8)); b.adopt('sam'); assert.equal(b.count(), 1);
  b.adopt('priya'); assert.equal(b.count(), 0);
  assert.equal(phone('{oops').box().count(), 0);
});

const workout = { id: 'w', items: [{ id: 'i', order: 0, sets: 2, reps: '8-10', load: '20 kg', exercise: { id: 'e', name: 'Squat' }, rpe: null, note: null, previous: null, logged: [] }] } as unknown as Workout;
test('the saved workout shows what is still waiting to be sent', () => {
  const w = withPending(workout, [set(1, 8), { method: 'PUT', path: setPath('other', 'i', 2), body: { load: '', reps: 1 } }]);
  assert.equal(nextSet(w.items[0]), 2);
  assert.ok(isDone(withPending(w, [set(2, 9)]).items[0]));
  assert.equal(withPending(w, [{ method: 'DELETE', path: setPath('w', 'i', 1) }]).items[0].logged.length, 0);
  assert.ok(withPending(workout, [{ method: 'POST', path: '/api/workouts/w/complete' }]).completedAt);
});
test('the next set starts from the last one, or from what JK wrote', () => {
  assert.deepEqual(defaults(workout.items[0]), { load: '20', reps: '8' });
  assert.deepEqual(defaults(withPending(workout, [{ ...set(1, 9), body: { load: '22.5', reps: 9 } }]).items[0]), { load: '22.5', reps: '9' });
  assert.equal(prescription(workout.items[0]), 'Two sets of 8-10 at 20 kg');
});

test('two trackers recording the same night count once, on the day it ends', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
  const [night, ...rest] = sleepByNight([{ start: at(24, 23), end: at(25, 6) }, { start: at(25, 1), end: at(25, 7) }, { start: at(20, 1), end: at(20, 7) }], at(23, 0));
  assert.equal(rest.length, 0);
  assert.equal(night.id, 'sleep-2026-12-25');
  assert.equal(night.value, 480);
  assert.equal(daySample('steps', at(25, 13), 1234.567).value, 1234.57);
});
test('carries and holds are not counted in reps', () => {
  const label = (reps: string) => countLabel({ ...workout.items[0], reps });
  assert.deepEqual(['8-10', '40 m', '30 sec', '45s', '2 min', '8 each side'].map(label), ['Reps', 'Metres', 'Seconds', 'Seconds', 'Minutes', 'Reps']);
});
test('a habit ticked with no signal stays ticked, on its own day only', () => {
  const week = (date: string) => ({ date, today: { habits: [
    { id: 'walk', name: 'Walk', kind: 'check', doneToday: false, progress: 0.5, week: [true, false, null, null, null, null, null] },
    { id: 'water', name: 'Water', kind: 'count', target: 8, value: 3, doneToday: false, week: [null, null, null, null, null, null, null] },
  ] } }) as unknown as Week;
  const wed = week('2026-12-23'), [walk, water] = wed.today!.habits!;
  const box = phone().box();
  for (const w of [tickHabit(walk, wed.date, true), tickHabit(water, wed.date, true)]) box.enqueue(w);
  const [a, b] = withTicks(wed, box.writes).today!.habits!;
  assert.deepEqual([a.doneToday, a.progress, a.week![2], b.doneToday, b.value], [true, 1, true, true, 8]);
  assert.equal(withTicks(week('2026-12-24'), box.writes).today!.habits![0].doneToday, false);
  box.enqueue(tickHabit(a, wed.date, false));
  assert.equal(box.count(), 2);
  const off = withTicks(wed, box.writes).today!.habits![0];
  assert.deepEqual([off.doneToday, off.progress, off.week![2]], [false, 0.5, null]);
});

const plan = (id: string, more: Partial<Plan> = {}): Plan => ({ id, name: id, monthlyPence: 10_000, annualPence: 102_000, credits: 0, features: ['programme', 'messaging', 'habits'], listed: true, soldOnPhones: true, ...more });
test('phones offer only what they may sell, and the plan someone has always shows', () => {
  const all = [plan('none'), plan('app-only', { soldOnPhones: false }), plan('hidden', { listed: false }), plan('full')];
  const ids = (now: string, phone: boolean) => onOffer(all, now, phone).map(p => p.id);
  assert.deepEqual(ids('none', true), ['full']);
  assert.deepEqual(ids('none', false), ['app-only', 'full']);
  assert.deepEqual(ids('app-only', true), ['app-only', 'full']);
  assert.deepEqual(ids('hidden', false), ['app-only', 'hidden', 'full']);
  assert.equal(yearlySaving(all), 15);
});
test('a bigger plan says "Everything in" the one before it, and only then', () => {
  const small = plan('Small'), big = plan('Big', { credits: 2, features: ['programme', 'messaging', 'habits', 'sessions', 'checkin'] });
  const titles = new Map([['programme', 'Your programme'], ['messaging', 'Message JK'], ['habits', 'Habits'], ['sessions', '1:1 sessions'], ['checkin', 'Check-in']]);
  assert.deepEqual(includes(big, small, titles), ['Everything in Small', '2 sessions with JK a month', 'Check-in']);
  assert.deepEqual(includes(big, undefined, titles).length, 5);
  assert.deepEqual(includes(small, big, titles), ['Your programme', 'Message JK', 'Habits']);
});

test('an offer says what the first payment is and what follows, for the way they pay', () => {
  const p = plan('Big', { monthlyPence: 9900, annualPence: 101_000, offer: { name: 'January', endsOn: null, monthlyPence: 7920, annualPence: 101_000 } });
  assert.equal(offerLine(p, 'month'), 'January: £79.20 for your first month, then £99.');
  assert.equal(offerLine(p, 'year'), null);
  assert.equal(offerLine(plan('Big'), 'month'), null);
});
test('amounts typed by hand become pence, or nothing', () => {
  assert.deepEqual(['55', '£55.50', '1,200', ' 4.5 ', '0', '5.555', 'ten', '-5', ''].map(pence), [5500, 5550, 120000, 450, null, null, null, null, null]);
});
test('a conversation is previewed in a line', () => {
  const m = (over: Partial<Message>) => ({ id: 'm', clientId: 'c', fromId: 'x', fromRole: 'client', text: 'Hi\nthere', at: '', readAt: null, ...over }) as Message;
  assert.deepEqual([null, m({}), m({ fromRole: 'coach', text: 'Pay here: https://x.test/pay/i/1' }), m({ voice: { url: '/v', durationSec: 9 } })].map(preview), ['No messages yet', 'Hi there', 'You: Pay here:', 'Voice note']);
});
