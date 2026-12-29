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

/** A bare number is kilos; anything else is as it was written. */
export const kg = (load: string) => (/^\d+(\.\d+)?$/.test(load.trim()) ? `${load.trim()} kg` : load);

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
/** "Three sets of 8 at 20 kg" */
export const prescription = (i: WorkoutItem) =>
  `${WORDS[i.sets] ?? i.sets} ${i.sets === 1 ? 'set' : 'sets'}${i.reps ? ` of ${i.reps}` : ''}${i.load ? ` at ${kg(i.load)}` : ''}`;

/** JK writes "40 m" or "30 sec" in the reps box for carries and holds. */
export const countLabel = (i: WorkoutItem) => (/\d\s*m(etres)?\b/i.test(i.reps) ? 'Metres' : /\d\s*(s|secs?|seconds)\b/i.test(i.reps) ? 'Seconds' : /\d\s*mins?\b/i.test(i.reps) ? 'Minutes' : 'Reps');

/** JK writes one weight ("24", "24 kg") or one for each hand ("2×24"). Anything else ("BW", a band, "20-25") has no next size. */
const WEIGHT = /^(\d+\s*[x×]\s*)?(\d+(?:[.,]\d+)?)(?:\s*kg)?$/i;
/** The next size up (`by` 1) or down (-1); null when it can't be stepped. A pair keeps its "2×" and follows the dumbbells on the rack: 24 is one that goes up in 2s, 22.5 in 2.5s. */
export function stepped(value: string, by: 1 | -1, step?: number): string | null {
  const m = value.trim() ? WEIGHT.exec(value.trim()) : ['', '', '0'];
  if (!m) return null;
  const n = Number(m[2].replace(',', '.')), size = step ?? (m[1] && n % 2 === 0 ? 2 : 2.5);
  return `${(m[1] ?? '').replace(/\s/g, '').replace(/x/i, '×')}${Math.max(0, Math.round((n + by * size) * 100) / 100)}`;
}
