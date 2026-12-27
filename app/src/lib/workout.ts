import type { LoggedSet, Workout, WorkoutItem } from './types';
import type { Write } from './outbox-core';

/** Workout rules with no phone APIs, shared by the logger and the tests. */
export const setPath = (workoutId: string, itemId: string, n: number) =>
  `/api/workouts/${encodeURIComponent(workoutId)}/items/${encodeURIComponent(itemId)}/sets/${n}`;

export const isDone = (i: WorkoutItem) => i.sets > 0 && Array.from({ length: i.sets }, (_, n) => n + 1).every(n => i.logged.some(l => l.number === n));
export const nextSet = (i: WorkoutItem) => Array.from({ length: i.sets }, (_, n) => n + 1).find(n => !i.logged.some(l => l.number === n)) ?? null;

export function withSet(w: Workout, itemId: string, n: number, set: Omit<LoggedSet, 'number'> | null): Workout {
  return { ...w, items: w.items.map(i => i.id !== itemId ? i : { ...i, logged: [...i.logged.filter(l => l.number !== n), ...(set ? [{ ...set, number: n }] : [])].sort((a, b) => a.number - b.number) }) };
}

/** The saved copy of a workout with everything still waiting to be sent applied on top. */
export function withPending(w: Workout, writes: readonly Write[]): Workout {
  const base = `/api/workouts/${encodeURIComponent(w.id)}/`;
  let out = w;
  for (const x of writes) {
    if (!x.path.startsWith(base)) continue;
    const m = /items\/([^/]+)\/sets\/(\d+)$/.exec(x.path);
    if (m) out = withSet(out, decodeURIComponent(m[1]), Number(m[2]), x.method === 'DELETE' ? null : { rpe: null, at: null, ...(x.body as { load: string; reps: number }) });
    else if (x.path.endsWith('/complete')) out = { ...out, completedAt: out.completedAt ?? new Date().toISOString() };
  }
  return out;
}

/** What to fill in for the next set: the last one logged, else what JK wrote. */
export function defaults(i: WorkoutItem): { load: string; reps: string } {
  const last = i.logged.at(-1);
  const load = last?.load ?? i.load;
  return { load: String(load).replace(/\s*kg\s*$/i, ''), reps: String(last?.reps ?? /^\d+/.exec(i.reps)?.[0] ?? '') };
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
/** "Three sets of 8 at 20 kg" */
export const prescription = (i: WorkoutItem) =>
  `${WORDS[i.sets] ?? i.sets} ${i.sets === 1 ? 'set' : 'sets'}${i.reps ? ` of ${i.reps}` : ''}${i.load ? ` at ${/^\d+(\.\d+)?$/.test(i.load) ? `${i.load} kg` : i.load}` : ''}`;

/** JK writes "40 m" or "30 sec" in the reps box for carries and holds. */
export const countLabel = (i: WorkoutItem) => (/\d\s*m(etres)?\b/i.test(i.reps) ? 'Metres' : /\d\s*(s|secs?|seconds)\b/i.test(i.reps) ? 'Seconds' : /\d\s*mins?\b/i.test(i.reps) ? 'Minutes' : 'Reps');
