import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, OfflineError } from '../src/lib/errors';
import { type Busy, clientGroups, type ClientRow, type CoachBooking, dayItems, spanRound, whatOf, whoOf, workoutBody } from '../src/lib/coach';
import { addDays, clockFrom, dayOf, instant, mondayOf, weekOf, weekSpan } from '../src/lib/days';
import { bodyOf as postBody, draftOf as postDraft, unfinished as postUnfinished } from '../src/lib/posts';
import { bodyOf, type CoachPlan, draftOf, linesOf, newPrice, pounds, unfinished } from '../src/lib/selling';
import { changes, check, clashes, unsure } from '../src/lib/stale';
import type { WorkoutItem } from '../src/lib/types';

test('a London day and time is the right instant in winter and summer', () => {
  assert.equal(instant('2026-12-29', '07:30'), '2026-12-29T07:30:00.000Z');
  assert.equal(instant('2026-07-01', '07:30'), '2026-07-01T06:30:00.000Z');
  assert.equal(instant('2027-03-28', '09:00'), '2027-03-28T08:00:00.000Z');
  assert.equal(dayOf('2026-07-01T23:30:00Z'), '2026-07-02');
});
test('weeks start on a Monday, over a new year and a clock change', () => {
  assert.equal(mondayOf('2027-01-03'), '2026-12-28'); assert.equal(mondayOf('2026-12-28'), '2026-12-28');
  assert.equal(addDays('2026-10-24', 2), '2026-10-26');
  assert.deepEqual([weekOf('2027-01-01')[0], weekOf('2027-01-01')[6]], ['2026-12-28', '2027-01-03']);
  assert.equal(weekSpan('2027-01-01'), '28 Dec to 3 Jan');
  assert.deepEqual(spanRound('2026-12-28'), { from: '2026-12-21', to: '2027-01-10' });
});
test('times are read however they are typed', () => {
  for (const [typed, is] of [['18:30', '18:30'], ['6.30pm', '18:30'], ['6 pm', '18:00'], ['1830', '18:30'], ['730', '07:30'], ['7', '07:00'], ['12am', '00:00'], ['12pm', '12:00'], ['25:00', null], ['7:75', null], ['13pm', null], ['soon', null], ['', null]] as const) assert.equal(clockFrom(typed), is, typed);
});

test('something changed or deleted since it was opened is not saved over', async () => {
  const was = { name: 'Gold', pence: 5900 };
  await check('plan', async () => ({ ...was }), was, { pence: 6900 });
  await assert.rejects(check('plan', async () => ({ ...was, name: 'Silver' }), was, { pence: 6900 }), /changed somewhere else since you opened it, so nothing was saved/);
  await assert.rejects(check('plan', async () => null, was), /has been deleted since you opened it/);
  await assert.rejects(check('plan', async () => { throw new ApiError(404, 'Not found'); }, was), /has been deleted/);
  await assert.rejects(check('plan', async () => { throw new OfflineError(); }, was), OfflineError);
  // The same save again after its answer got lost.
  assert.equal(clashes(was, { name: 'Gold', pence: 6900 }, { pence: 6900 }), false);
  assert.deepEqual(changes(was, { name: 'Gold', pence: 6900 }), { pence: 6900 });
});
test('adding something says to look first when no answer came', () => {
  assert.throws(() => unsure('the calendar')(new OfflineError()), /Look at the calendar before you try again/);
  assert.throws(() => unsure('the calendar')(new ApiError(400, 'No')), /^Error: No$|No/);
});

const plan = (x: Partial<CoachPlan>) => ({ id: 'p1', name: 'Gold', detail: '', pitch: '', featured: false, listed: true, pricing: 'monthly', prices: [{ every: 'month', pence: 5950 }], features: ['programme'], lines: [], credits: 0, creditsPer: '', sessionPence: null, maxPerWeek: null, ...x }) as unknown as CoachPlan;
const limits = { lines: 8, line: 90 };
test('a plan opened and left alone has nothing to save; a new price sends only that', () => {
  const p = plan({}), d = draftOf(p), was = bodyOf(d, 'plan');
  assert.deepEqual(changes(was, bodyOf(draftOf(p), 'plan')), {});
  d.prices[0].amount = '69';
  assert.deepEqual(changes(was, bodyOf(d, 'plan')), { prices: [{ every: 'month', pence: 6900 }] });
});
test('one payment keeps its length, as you go with no price is ask me, sessions left out count none', () => {
  const d = draftOf(null);
  d.prices = [{ ...newPrice('once'), amount: '300' }];
  assert.deepEqual((bodyOf(d, 'plan') as { prices: unknown }).prices, [{ every: 'once', pence: 30000, lasts: { count: 12, unit: 'week' } }]);
  d.prices = [newPrice('adhoc')];
  assert.deepEqual((bodyOf(d, 'plan') as { prices: unknown; credits: number }), { ...bodyOf(d, 'plan'), prices: [{ every: 'adhoc', show: 'ask' }], credits: 0 });
  d.prices[0].amount = '40';
  assert.deepEqual((bodyOf(d, 'plan') as { prices: unknown }).prices, [{ every: 'adhoc', show: 'from', pence: 4000 }]);
});
test('an unfinished plan says what is missing', () => {
  const d = { ...draftOf(null), name: 'Gold' };
  assert.match(unfinished({ ...d, name: ' ' }, 'plan', limits)!, /name/); assert.match(unfinished(d, 'plan', limits)!, /price in pounds/);
  d.prices[0].amount = '0.10'; assert.match(unfinished(d, 'plan', limits)!, /from £0.30 to/);
  d.prices[0].amount = '99'; assert.equal(unfinished(d, 'plan', limits), null);
  assert.match(unfinished({ ...d, features: [], lines: '' }, 'plan', limits)!, /what the plan includes/);
  assert.match(unfinished({ ...d, features: ['sessions'], credits: '0' }, 'plan', limits)!, /how many sessions/);
  assert.match(unfinished({ ...d, features: ['sessions'], creditsPer: 'plan' }, 'plan', limits)!, /how often the sessions come/);
  assert.equal(unfinished({ ...draftOf(plan({ id: 'none' })), features: ['messaging'] }, 'free', limits), null);
  assert.match(unfinished({ ...d, session: 'x' }, 'session', limits)!, /like 45/);
  assert.deepEqual([pounds(5950), pounds(6000), pounds(null)], ['59.50', '60', '']); assert.deepEqual(linesOf(' a \n\n b'), ['a', 'b']);
});

test('a post sends what its kind needs, and an offer already posted only its words', () => {
  const d = { ...postDraft(null, '2027-07-01'), title: 'Summer', kind: 'offer' as const, amount: '20%' };
  assert.deepEqual(postBody(d, null), { kind: 'offer', notify: false, title: 'Summer', body: '', off: 'percent', value: 2000, appliesTo: 'any', endsOn: '2027-07-01' });
  assert.match(postUnfinished({ ...d, amount: '95' }, null)!, /up to 90/); assert.match(postUnfinished({ ...d, amount: '' }, null)!, /how much/);
  const e = { ...d, kind: 'event' as const, from: '10', to: '9' };
  assert.equal((postBody(e, null) as { start: string }).start, '2027-07-01T09:00:00.000Z');
  assert.match(postUnfinished(e, null, 0)!, /end after/); assert.match(postUnfinished({ ...e, to: '11' }, null, Date.parse('2028-01-01'))!, /passed/);
  const posted = { id: 'n', kind: 'offer' as const, title: 'A', body: '', at: '', over: false, event: null, offer: { label: '20% off', appliesTo: 'any' as const, endsOn: null, used: 0 } };
  assert.deepEqual(postBody(postDraft(posted, '2027-07-01'), posted), { title: 'A', body: '' });
});

const at = (start: string, end: string, x: object = {}) => ({ id: start, start, end, title: 'In person', typeName: 'In person', kind: 'inPerson', location: 'Gym', client: null, ...x }) as unknown as CoachBooking;
test('a day lists what happens in order, with what lasts all day first', () => {
  const busy: Busy = { blocks: [{ id: 'x', start: '2026-12-29T09:00:00Z', end: '2026-12-29T10:00:00Z', title: null }], holds: [], timeOff: [{ id: 'o', start: '2026-12-29T00:00:00Z', end: '2026-12-30T00:00:00Z', allDay: true, reason: null }] };
  const list = [at('2026-12-29T11:00:00Z', '2026-12-29T12:00:00Z'), at('2026-12-29T08:00:00Z', '2026-12-29T09:00:00Z'), at('2026-12-30T08:00:00Z', '2026-12-30T09:00:00Z')];
  assert.deepEqual(dayItems('2026-12-29', list, busy).map(x => (x.b ? x.b.start.slice(11, 13) : x.title)), ['Time off', '08', 'Busy', '11']);
  assert.equal(dayItems('2026-12-30', list, busy).length, 1); assert.equal(dayItems('2026-12-29', list, null).length, 2);
});
test('a session says who and what, a group how full it is', () => {
  assert.equal(whatOf(at('', '', { client: { id: 'c', name: 'Sam' } })), 'In person, Gym');
  const g = at('', '', { kind: 'group', title: 'Hill reps', typeName: 'Group class', attendeeCount: 3, capacity: 8 });
  assert.equal(whoOf(g), 'Hill reps'); assert.equal(whatOf(g), 'Group class, 3 of 8 coming, Gym');
});
test('clients are grouped by what to do, even from an answer saved before that was sent', () => {
  const p = (id: string, x: Partial<ClientRow>) => ({ id, name: id, plan: 'none', unread: 0, lastWorkoutAt: null, ...x }) as ClientRow, ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const groups = clientGroups([p('a', { unread: 1 }), p('b', { lastWorkoutAt: ago(9) }), p('c', { lastWorkoutAt: ago(1) }), p('d', {}), p('e', { demand: { kind: 'checkin', reason: 'x' } })]);
  assert.deepEqual(groups.map(g => [g.title, g.people.map(x => x.id).join('')]), [['Waiting on you', 'ae'], ['Gone quiet', 'b'], ['Training', 'c'], ['Not trained yet', 'd']]);
});
test('a workout sent back keeps everything that is on it', () => {
  const item = { id: 'i', exercise: { id: 'x', name: 'Squat' }, sets: 3, reps: '5', load: '80 kg', tempo: '31X1', logged: [{ set: 1 }] } as unknown as WorkoutItem;
  assert.deepEqual(workoutBody({ date: '2026-12-30', title: 'Legs', items: [item] }), { date: '2026-12-30', title: 'Legs', startsAt: null, location: null, notes: '', items: [{ id: 'i', exerciseId: 'x', sets: 3, reps: '5', load: '80 kg', rpe: null, note: null, tempo: '31X1' }] });
});
