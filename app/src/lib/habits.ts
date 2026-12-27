import type { Write } from './outbox-core';
import type { Week, WeekHabit } from './types';

/** Habit rules with no phone APIs, shared by Today and the tests. */
const habitPath = (id: string, date: string) => `/api/habits/${encodeURIComponent(id)}/days/${date}`;

/** Ticking says "done" or "not done" for a day, never "flip it", so sending it twice is harmless. */
export const tickHabit = (h: WeekHabit, date: string, done: boolean): Write =>
  ({ method: 'PUT', path: habitPath(h.id, date), body: h.kind === 'count' ? { value: done ? h.target ?? 1 : 0 } : { done } });

/** The week with every tick still waiting to be sent applied on top. */
export function withTicks(w: Week, writes: readonly Write[]): Week {
  if (!w.today?.habits) return w;
  const day = (new Date(`${w.date}T12:00:00Z`).getUTCDay() + 6) % 7;
  return { ...w, today: { ...w.today, habits: w.today.habits.map(h => {
    const x = writes.findLast(q => q.method === 'PUT' && q.path === habitPath(h.id, w.date));
    if (!x) return h;
    const body = x.body as { done?: boolean; value?: number };
    const done = body.done ?? (body.value ?? 0) >= (h.target ?? 1);
    // Not done: the ring falls back to how much of the week so far was, as the server does.
    const past = (h.week ?? []).slice(0, day).filter(d => d !== null);
    return { ...h, doneToday: done, ...(body.value === undefined ? {} : { value: body.value }),
      progress: done ? 1 : past.length ? past.filter(Boolean).length / past.length : 0,
      week: h.week?.map((d, i) => (i === day ? done || null : d)) };
  }) } };
}
