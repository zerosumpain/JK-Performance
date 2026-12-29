import { addDays, dayOf, mondayOf } from './days';
import type { Booking, Me, Week } from './types';

/** What Today says, worked out from the week, the bookings and what the person's plan holds: a session with JK is as much the day's work as a workout. */
export type Lead =
  | { kind: 'workout' | 'rest' | 'start' | 'talk' | 'book' } | { kind: 'writing'; next: Booking | null }
  /** `over`: it was earlier today. */
  | { kind: 'session'; b: Booking; over: boolean } | { kind: 'booked'; b: Booking };
export type WithJk = { id: string; title: string; start?: string; when?: string; to: '/plan' | '/review' | '/sessions' };

const FEW = 3;
export const calledOf = (b: Pick<Booking, 'title' | 'called'>) => b.called ?? b.title;
export const isOver = (b: Pick<Booking, 'end'>, now: number) => Date.parse(b.end) <= now;

/** `features` left out, or without one: an answer from before it was sent, so the plan is taken to have it. */
export function todayOf(w: Week, bookings: Booking[], { features, free, now = Date.now() }: { features?: Me['features']; free: boolean; now?: number }) {
  const has = (f: string) => features?.[f] !== false, today = dayOf(new Date(now).toISOString());
  const mine = bookings.filter(b => b.joined).sort((a, b) => a.start.localeCompare(b.start));
  const here = mine.filter(b => dayOf(b.start) === today), next = mine.find(b => !isOver(b, now)) ?? null, now1 = here.find(b => !isOver(b, now)) ?? here.at(-1);
  const lead: Lead = w.today?.workout ? { kind: 'workout' }
    : now1 ? { kind: 'session', b: now1, over: isOver(now1, now) }
    : next && (free || !has('programme')) ? { kind: 'booked', b: next }
    : free ? { kind: 'start' }
    : has('programme') ? (w.today?.programme === false ? { kind: 'writing', next } : { kind: 'rest' })
    : { kind: has('sessions') ? 'book' : has('messaging') ? 'talk' : 'start' };
  /** Today's others, straight under the first thing. */
  const also = here.filter(b => lead.kind !== 'session' || b !== lead.b);
  // The rest of this week's, and the next planning and accountability sessions whichever week they are in, each with the page to get ready on.
  const shown = new Set([...here.map(b => b.id), ...(lead.kind === 'booked' ? [lead.b.id] : [])]), sunday = addDays(mondayOf(today), 6);
  const ready: WithJk[] = [w.review && { ...w.review, to: '/review' as const }, w.plan && { ...w.plan, to: '/plan' as const }].filter(b => !!b)
    .filter(b => !b.bookingId || !shown.has(b.bookingId)).map(b => ({ id: b.bookingId ?? b.to, title: b.title ?? 'With JK', start: b.start, when: b.when, to: b.to }));
  const others = mine.filter(b => !shown.has(b.id) && !isOver(b, now) && dayOf(b.start) <= sunday && !ready.some(r => r.id === b.id)).slice(0, FEW)
    .map((b): WithJk => ({ id: b.id, title: calledOf(b), start: b.start, to: '/sessions' }));
  const later = [...ready, ...others].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  /** Is there anything that could load the week's bar? */
  const bar = !!w.days?.some(d => d.done) || !!w.today?.habits?.length || !!w.today?.workout || (has('programme') && w.today?.programme !== false);
  return { lead, also, later, bar: bar && !(free && lead.kind !== 'workout') };
}
