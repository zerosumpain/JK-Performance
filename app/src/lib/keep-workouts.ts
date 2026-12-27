import { cached, get, OfflineError, remember } from './api';
import { plusDays } from './format';
import type { Workout, WorkoutSummary } from './types';

export const workoutPath = (id: string) => `/api/workouts/${encodeURIComponent(id)}`;
/** The list screen's saved copy. Its address has dates in it, so it needs a name that lasts past midnight. */
export const LIST = 'workouts';
export const listPath = () => `/api/workouts?from=${plusDays(-28)}&to=${plusDays(28)}`;

export const bookingsPath = () => `/api/bookings?from=${plusDays(0)}&to=${plusDays(60)}`;

const AGAIN = 10 * 60_000;
let last = { who: '', at: 0 }, busy = false;
/**
 * Save a week either side of today on the phone while there's signal, today's
 * first, so any of them opens in a gym without any. Then the other screens,
 * in case they haven't been opened yet.
 */
export async function keepWorkouts(who: string, today?: string) {
  if (busy || (last.who === who && Date.now() - last.at < AGAIN && (!today || cached(workoutPath(today))))) return;
  busy = true;
  try {
    if (today) await one(today);
    const { workouts } = await get<{ workouts: WorkoutSummary[] }>(listPath());
    remember(LIST, { workouts });
    const from = plusDays(-7), to = plusDays(7), now = plusDays(0);
    const near = workouts.filter(w => w.date >= from && w.date <= to && w.id !== today)
      .sort((a, b) => Number(a.date < now) - Number(b.date < now) || a.date.localeCompare(b.date));
    for (const w of near.slice(0, 14)) await one(w.id);
    for (const [path, name] of [['/api/direction'], ['/api/review'], [bookingsPath(), 'bookings'], ['/api/progress?range=3m'], ['/api/reports']]) await get(path).then(d => remember(name ?? path, d), e => { if (e instanceof OfflineError) throw e; });
    last = { who, at: Date.now() };
  } catch { /* no signal: next time */ } finally { busy = false; }
}
async function one(id: string) {
  const p = workoutPath(id), before = cached<Workout>(p), w = await get<Workout>(p);
  // A set logged while this was loading is only in the saved copy: leave that one be.
  if (cached<Workout>(p) === before) remember(p, w);
}
