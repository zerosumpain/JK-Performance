import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type CoachBooking, type CoachDay, sessionsOn, toJoin } from '../src/lib/coach';
import { whenAt } from '../src/lib/days';
import { todayOf } from '../src/lib/today';
import type { Booking, Week } from '../src/lib/types';

// Tuesday 29 December, 09:00 in London.
const now = Date.parse('2026-12-29T09:00:00Z');
const b = (id: string, start: string, more: Partial<Booking> = {}): Booking => ({ id, kind: 'inperson', title: '1:1 with JK', start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), joined: true, ...more });
const week = (today: Week['today'] = {}, more: Partial<Week> = {}): Week => ({ date: '2026-12-29', days: [], today, ...more });
const all = { programme: true, habits: true, sessions: true, messaging: true };
const see = (w: Week, bookings: Booking[] = [], features: Record<string, boolean> | undefined = all, free = false) => todayOf(w, bookings, { features, free, now });

test('a session with JK today is what Today is about, or stands straight under the workout', () => {
  const club = b('club', '2026-12-29T17:30:00Z', { kind: 'group', title: 'Strength Club' }), later = b('l', '2026-12-29T19:00:00Z');
  const rest = see(week({ programme: true }), [later, club]);
  assert.deepEqual([rest.lead, rest.also.map(x => x.id)], [{ kind: 'session', b: club, over: false }, ['l']]);
  const both = see(week({ workout: { id: 'w' } }), [club]);
  assert.deepEqual([both.lead.kind, both.also.map(x => x.id)], ['workout', ['club']]);
  assert.equal(see(week(), [club], { ...all, programme: false }).lead.kind, 'session', 'paying by the session');
  assert.equal(see(week(), [club], {}, true).lead.kind, 'session', 'a free event');
  assert.equal(see(week({ programme: true }), [{ ...club, joined: false }]).lead.kind, 'rest', 'a group they are not in is not theirs');
});
test('a session that is over is said to be done, never "nothing to train"; the one still to come goes first', () => {
  const early = b('e', '2026-12-29T07:00:00Z'), next = b('n', '2026-12-29T18:00:00Z');
  assert.deepEqual(see(week({ programme: true }), [early]).lead, { kind: 'session', b: early, over: true });
  const two = see(week({ programme: true }), [early, next]);
  assert.deepEqual([two.lead, two.also.map(x => x.id)], [{ kind: 'session', b: next, over: false }, ['e']]);
});
test('a rest day needs a programme to rest from; before that, and on a plan without one, it says what is next', () => {
  assert.equal(see(week({ programme: true })).lead.kind, 'rest');
  assert.equal(see(week()).lead.kind, 'rest', 'an answer from before the server said');
  const soon = b('s', '2027-01-05T10:00:00Z');
  assert.deepEqual(see(week({ programme: false }), [soon]).lead, { kind: 'writing', next: soon });
  const per = { ...all, programme: false, habits: false };
  assert.deepEqual([see(week(), [soon], per).lead, see(week(), [], per).lead, see(week(), [], { ...per, sessions: false }).lead, see(week(), [], per, true).lead],
    [{ kind: 'booked', b: soon }, { kind: 'book' }, { kind: 'talk' }, { kind: 'start' }]);
});
test('the bar is only there for people whose plan could load it', () => {
  const none = { ...all, programme: false, habits: false };
  assert.deepEqual([see(week(), [], none).bar, see(week({ programme: false })).bar, see(week({ programme: true })).bar, see(week({ programme: false, habits: [{ id: 'h', name: 'Walk' }] })).bar, see(week(), [], undefined, true).bar], [false, false, true, true, false]);
});
test('this week lists every session once: the ones to get ready for keep their page, today and next week are left out', () => {
  const w = week({ workout: { id: 'w' } }, { plan: { bookingId: 'p', title: 'Plan January with JK', start: '2026-12-31T07:30:00Z' }, review: { bookingId: 'r', title: 'Accountability with JK', start: '2027-01-03T18:00:00Z' } });
  const { later } = see(w, [b('p', '2026-12-31T07:30:00Z'), b('r', '2027-01-03T18:00:00Z'), b('one', '2026-12-30T11:00:00Z', { called: 'Assessment' }), b('t', '2026-12-29T18:00:00Z'), b('far', '2027-01-06T11:00:00Z')]);
  assert.deepEqual(later.map(x => [x.id, x.title, x.to]), [['one', 'Assessment', '/sessions'], ['p', 'Plan January with JK', '/plan'], ['r', 'Accountability with JK', '/review']]);
  assert.deepEqual(see(w, [b('p', '2026-12-31T07:30:00Z', { start: '2026-12-29T10:00:00Z', end: '2026-12-29T11:00:00Z' })]).later.map(x => x.id), ['r'], 'today, so already on top');
});
test('one way to say when, whichever screen', () => {
  const at = (start?: string, or?: string) => whenAt(start, or, '2026-12-29');
  assert.deepEqual([at('2026-12-29T18:00:00Z'), at('2027-01-03T18:00:00Z'), at('2027-01-14T07:30:00Z'), at(undefined, 'Sunday, 6pm'), at()], ['Today, 18:00', 'Sunday, 18:00', 'Thursday 14 January, 07:30', 'Sunday, 6pm', '']);
});
test("the trainer's day from another day is not shown as today's, and a call can be joined once it is close", () => {
  const d = { date: '2026-12-28', unread: 0, sessions: [b('y', '2026-12-28T10:00:00Z')] } as CoachDay;
  assert.equal(sessionsOn(d, '2026-12-29'), null);
  assert.equal(sessionsOn({ ...d, date: '2026-12-29' }, '2026-12-29')?.length, 1);
  const call = b('c', '2026-12-29T09:10:00Z', { kind: 'video', meetingUrl: 'https://meet.test/x' }) as CoachBooking;
  assert.deepEqual([toJoin(call, now), toJoin(call, now - 600_000), toJoin(call, now + 3_600_000 * 2), toJoin({ ...call, meetingUrl: null }, now)], [true, false, false, false]);
});
