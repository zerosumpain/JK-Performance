import { addDays, dayOf } from './days';
import type { Booking, Invoice, Message, PersonRef, SessionType, WorkoutItem } from './types';

/** The parts of the coach's answers in docs/API.md that the trainer screens read. */
export type CoachDay = { date: string; unread: number; sessions: Booking[] };
export type NeedsYou = { items: { client: PersonRef & { planName?: string }; reasonLine: string; reasons?: { kind: string; text?: string }[]; primaryAction?: { kind: string; label?: string } }[] };
export type ClientRow = PersonRef & { plan: string; lastWorkoutAt: string | null; unread: number; since?: string; demand?: { kind: string; reason: string | null; quietDays?: number } };
export type ThreadRow = { client: PersonRef; last: Message | null; unread: number };
export type Person = {
  client: ClientRow; profile: { injuries?: string | null } | null;
  nextWorkout: { id?: string; title: string; date: string; published?: boolean; completedAt?: string | null } | null; nextBooking?: Booking | null;
  goals: { id: string; title: string; remainingLabel?: string | null }[];
  latestCheckin: { submittedAt: string; energy: number | null; sleep: number | null; stress?: number | null; pain?: string[]; note?: string | null; win?: string | null; struggle?: string | null } | null;
};
export type Pack = { id: string; name: string; description?: string; pricePence: number; active: boolean };
export type PersonBilling = { balancePence: number; invoices: Invoice[]; packages: { id: string; name: string; left: number; status: string; expiresOn: string }[] };
export type MoneyNow = { collectedMonthPence: number; outstandingPence: number; overduePence: number; recent: { at: string; kind: string; title: string; detail: string }[] };
/** A session in the calendar, as the coach gets it. */
export type CoachBooking = Booking & { attendees?: PersonRef[]; seriesId?: string | null; free?: boolean };
type Span = { id: string; start: string; end: string };
/** What else fills the calendar: other calendars, time off, and time held back. */
export type Busy = { blocks: (Span & { allDay?: boolean; title: string | null; label?: string })[]; timeOff: (Span & { allDay?: boolean; reason: string | null })[]; holds: (Span & { title: string })[] };
export type CoachPack = Pack & { sessions: number; validDays: number; countsFor?: string; listed: boolean; sold?: number; types?: { id: string; name: string }[] | null; bookingKind?: string };
/** One of the coach's own posts, over ones too. */
export type OwnPost = {
  id: string; kind: 'news' | 'event' | 'offer'; title: string; body: string; at: string; over: boolean;
  event: { start: string; end: string; location: string; capacity: number; going?: PersonRef[] } | null;
  offer: { label: string; appliesTo: 'any' | 'plan' | 'package'; endsOn: string | null; used: number } | null;
};
export type Service = { id?: string; on: boolean; title: string; text: string; price: string | null };
export type SitePage = {
  page: { headline: string; intro: string; about: string; where: string; portrait: boolean; qualifications: string[]; questions: { q: string; a: string }[]; services: Service[] };
  hasPortrait: boolean; live: boolean; url: string; limits: { headline: number; intro: number; about: number; where: number; services: number };
  priceChoices: { value: string; label: string }[]; autoPrices: Record<string, string | null>;
};
export type EnquiryForm = { slug: string; title: string; intro: string; fields: string[]; active: boolean };
export type Programme = { id: string; name: string; detail?: string; weeks: number; daysPerWeek: number; workouts: unknown[] };
/** What a change to a workout sends back: everything on it, or the server would take the rest off. */
export type WorkoutBody = { date: string; title: string; startsAt: string | null; location: string | null; notes: string; items: { id: string; exerciseId: string; sets: number; reps: string; load: string; rpe: WorkoutItem['rpe']; note: string | null; tempo: string | null }[] };
export type How = 'cash' | 'bank' | 'card' | 'link';

/** "55", "£55.50" or "1,200" in pence; null when it isn't an amount. */
export function pence(typed: string): number | null {
  const t = typed.replace(/[£,\s]/g, '');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  const n = Math.round(Number(t) * 100);
  return n > 0 ? n : null;
}
/** "Due 7 Jan" or "20 days late". */
export const dueLine = (v: Pick<Invoice, 'dueOn' | 'daysOverdue'>, day: (iso: string) => string) =>
  (v.daysOverdue ? `${v.daysOverdue} ${v.daysOverdue === 1 ? 'day' : 'days'} late` : v.dueOn ? `Due ${day(`${v.dueOn}T12:00:00Z`)}` : null);
export const matching = <T extends { name: string }>(people: T[], typed: string) => {
  const words = typed.trim().toLowerCase();
  return people.filter(p => p.name.toLowerCase().includes(words)).sort((a, b) => a.name.localeCompare(b.name));
};
/** The last message in a line, without its links. */
export const preview = (m: Message | null) => (!m ? 'No messages yet' : `${m.fromRole === 'coach' ? 'You: ' : ''}${m.voice ? 'Voice note' : m.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim() || 'Link'}`);

export const firstName = (name: string | null | undefined) => (name ?? '').replace(/\*/g, '').split(' ')[0];
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// MARK: - The calendar

export const whoOf = (b: Pick<CoachBooking, 'client' | 'title'>) => b.client?.name ?? b.title;
/** What it is, under who it is. A group called by its type's name says how full it is instead of saying it twice. */
export function whatOf(b: CoachBooking) {
  const kind = b.typeName ?? b.title, places = b.kind === 'group' ? `${b.attendeeCount ?? 0}${b.capacity ? ` of ${b.capacity}` : ''} coming` : null;
  return [b.client || kind !== b.title ? kind : null, places, b.kind === 'video' ? null : b.location].filter(Boolean).join(', ');
}
export type Item = { at: string; end: string; day?: boolean } & ({ b: CoachBooking } | { b?: undefined; id: string; title: string; detail: string });
/** Everything on one day in the order it happens: sessions, and what keeps time from being booked. What lasts all day comes first. */
export function dayItems(day: string, bookings: CoachBooking[], busy: Busy | null): Item[] {
  const on = (x: { start: string; end: string }) => dayOf(x.start) <= day && dayOf(new Date(Date.parse(x.end) - 1).toISOString()) >= day;
  const whole = (x: { start: string; end: string; allDay?: boolean }) => !!x.allDay || (dayOf(x.start) < day && dayOf(x.end) > day);
  return [
    ...bookings.filter(b => dayOf(b.start) === day).map(b => ({ at: b.start, end: b.end, b })),
    ...(busy?.timeOff ?? []).filter(on).map(x => ({ at: x.start, end: x.end, day: whole(x), id: x.id, title: x.reason || 'Time off', detail: x.reason ? 'Time off' : 'Nobody can book' })),
    ...(busy?.holds ?? []).filter(on).map(x => ({ at: x.start, end: x.end, id: x.id, title: x.title, detail: 'Held by you' })),
    ...(busy?.blocks ?? []).filter(on).map(x => ({ at: x.start, end: x.end, day: whole(x), id: x.id, title: x.title || 'Busy', detail: x.label ? `${x.label} calendar` : 'Another calendar' })),
  ].sort((a, b) => Number(!!('day' in b && b.day)) - Number(!!('day' in a && a.day)) || a.at.localeCompare(b.at));
}
export const onNow = (x: { at: string; end: string }, now = Date.now()) => Date.parse(x.at) <= now && Date.parse(x.end) > now;
/** The sessions of `today`, or null when the answer is from another day (kept from before, with no signal since) and has nothing to say about it. */
export const sessionsOn = (d: CoachDay, today: string) => (d.date === today ? d.sessions as CoachBooking[] : null);
/** A video call that is on, or starts within a quarter of an hour. */
export const toJoin = (b: CoachBooking, now: number) => !!b.meetingUrl && Date.parse(b.end) > now && Date.parse(b.start) - now <= 15 * 60_000;
/** Three weeks round a day, so the next week is there before it is asked for. */
export const spanRound = (monday: string) => ({ from: addDays(monday, -7), to: addDays(monday, 13) });
/** The kinds of session on offer, 1:1 first; a group is put in by hand and not booked from the hours. */
export const bookable = (types: SessionType[]) => types.filter(t => t.active !== false).sort((a, b) => Number(a.kind === 'group') - Number(b.kind === 'group'));

// MARK: - Clients

const QUIET = 4;
/** By what to do about people, as in the studio; one group when an answer saved before this has nothing to go by. */
export function clientGroups(people: ClientRow[]) {
  const by = (title: string, line: string, pick: (p: ClientRow) => boolean) => ({ title, line, people: people.filter(pick) });
  const urgent = (p: ClientRow) => !!p.unread || ['urgent', 'message', 'form', 'checkin'].includes(p.demand?.kind ?? ''), fresh = (p: ClientRow) => !p.lastWorkoutAt;
  const idle = (p: ClientRow) => !!p.lastWorkoutAt && Date.now() - Date.parse(p.lastWorkoutAt) >= QUIET * 86_400_000;
  return [
    by('Waiting on you', 'A message, a check-in or a form.', urgent), by('Gone quiet', `No workout for ${QUIET} days or more.`, p => !urgent(p) && idle(p)),
    by('Training', 'Trained in the last few days.', p => !urgent(p) && !idle(p) && !fresh(p)), by('Not trained yet', 'No workouts so far.', p => !urgent(p) && fresh(p)),
  ].filter(g => g.people.length);
}

// MARK: - Workouts

export const workoutBody = (w: { date: string; title: string; startsAt?: string | null; location?: string | null; notes?: string | null; items: WorkoutItem[] }): WorkoutBody => ({
  date: w.date, title: w.title, startsAt: w.startsAt ?? null, location: w.location ?? null, notes: w.notes ?? '',
  items: w.items.map(i => ({ id: i.id, exerciseId: i.exercise.id, sets: i.sets, reps: i.reps, load: i.load, rpe: i.rpe ?? null, note: i.note ?? null, tempo: i.tempo ?? null })),
});
