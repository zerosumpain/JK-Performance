/** Health rules shared by both phones, with no phone APIs, so they can be tested. */
export type Sample = { id: string; kind: string; start: string; end: string; value: number };
export type Activity = { id: string; type: string; start: string; end: string; minutes: number; kcal?: number; distanceKm?: number; avgHr?: number; source?: string };
export const DAYS = 30;

export const two = (v: number) => Math.round(v * 100) / 100;
/** The phone's own calendar day. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** One sample per day; its id makes re-sending a day replace it on the server. */
export const daySample = (kind: string, day: Date, value: number): Sample =>
  ({ id: `${kind}-${dayKey(day)}`, kind, start: startOfDay(day).toISOString(), end: addDays(day, 1).toISOString(), value: two(value) });

/** Minutes asleep per night, credited to the day it ends. Two trackers often record the same night, so overlaps count once. */
export function sleepByNight(spans: { start: Date; end: Date }[], keepFrom: Date): Sample[] {
  const nights = new Map<string, { start: Date; end: Date }[]>();
  for (const s of spans) if (s.end >= keepFrom && s.end > s.start) nights.set(dayKey(s.end), [...(nights.get(dayKey(s.end)) ?? []), s]);
  return [...nights].map(([day, list]) => {
    const merged: { start: Date; end: Date }[] = [];
    for (const s of list.sort((a, b) => +a.start - +b.start)) {
      const last = merged.at(-1);
      if (last && s.start <= last.end) { if (s.end > last.end) last.end = s.end; } else merged.push({ ...s });
    }
    const minutes = merged.reduce((t, s) => t + (+s.end - +s.start) / 60_000, 0);
    return { id: `sleep-${day}`, kind: 'sleep', start: merged[0].start.toISOString(), end: merged.at(-1)!.end.toISOString(), value: Math.round(minutes) };
  });
}
export const chunks = <T>(list: T[], size = 200) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
