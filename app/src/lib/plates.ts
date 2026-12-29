import type { Week } from './types';

/** What goes on a bar, worked out from the same data and by the same rules as the website (landing.mjs, desk/lift.js). Drawn by ui/plates.tsx. */
export type Disc = { key: string; label?: string; tone?: 'iron' | 'steel'; w: number; h: number };

/** How wide a line sets, in ems of the wide lettering: near enough to choose a size that fits, a little over rather than under. */
export const ems = (t: string) => [...t].reduce((w, x) => w + (/[mwMW@%—]/.test(x) ? 1.02 : /[A-Z0-9&+=$£<>#~?€]/.test(x) ? 0.74 : /[iIjl.,:;'’!|]/.test(x) ? 0.25 : /[frtJ1\-()"“”*/ ]/.test(x) ? 0.42 : 0.66), 0);
/** The size a heading is set at: as asked, or smaller when its longest word would not fit the line. */
export const fitted = (text: string, size: number, width: number) => Math.floor(Math.min(size, width / Math.max(1, ...text.split(/\s+/).map(w => ems(w) * 1.12))));

/** Names on plates get shorter towards the collar, by how many there are. */
const STEP = [60, 60, 60, 60, 40, 40, 32, 26, 23, 20], MOST = 9;
export function ladder(labels: string[], { width = 46, tall = 210, tone = 'iron' as 'iron' | 'steel' } = {}): Disc[] {
  const list = labels.slice(0, MOST), step = (STEP[list.length] * tall) / 350;
  return list.map((label, i) => { const h = Math.round(tall - i * step); return { key: `${i}-${label}`, label: named(label, h), tone, w: width, h }; });
}
/** Two words that can't be read on a small plate give way to the second: "Weekly check-in" is "Check-in", "Goblet Squat" is "Squat". */
const named = (label: string, h: number) => { const [, last, more] = label.split(' '); return last && !more && !labelSize(label, h) ? last[0].toUpperCase() + last.slice(1) : label; };
/** The size a plate's name is set at, or 0 when it can't be read there: then the plate goes without. */
export const labelSize = (label: string, h: number, most = 15) => { const fs = Math.min(most, Math.floor((h - 8) / Math.max(0.1, ems(label)))); return fs >= 13 ? fs : 0; };

const KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;
const SIZE: Record<(typeof KG)[number], [w: number, h: number]> = { 25: [13, 60], 20: [13, 60], 15: [13, 52], 10: [12, 44], 5: [10, 34], 2.5: [8, 26], 1.25: [6, 20] };
/** What a typed load puts on one side: "60 kg" → [20], "2×20 kg" → [20] (one in each hand), "BW" → []. */
export function platesFor(load: string | null | undefined): number[] {
  const m = /(?:(\d)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)/.exec(String(load ?? ''));
  if (!m) return [];
  const kg = Number(m[2].replace(',', '.')), out: number[] = [];
  // A bar is 20 kg, so anything heavier is shared between its two ends.
  let left = m[1] || kg <= 20 ? kg : (kg - 20) / 2;
  for (const p of KG) while (left >= p && out.length < 6) { out.push(p); left -= p; }
  return out;
}
export const loadDiscs = (load: string | null | undefined, scale = 1): Disc[] =>
  platesFor(load).map((kg, i) => { const [w, h] = SIZE[kg as (typeof KG)[number]]; return { key: `${kg}-${i}`, w: Math.round(w * scale), h: Math.round(h * scale) }; });

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/**
 * The week as a bar being loaded: a plate for each day whose work is done. Today's goes on as soon as this phone knows it
 * (the workout finished, or every habit ticked), before the server has said so.
 */
export function weekDiscs(w: Week): Disc[] {
  const habits = w.today?.habits ?? [], sure = !!w.today?.workout?.completed || (habits.length > 0 && habits.every(h => h.doneToday));
  return (w.days ?? []).flatMap((d, i) => (d.done || (d.date === w.date && sure) ? [{ key: d.date, label: DAY[i], w: 34, h: 0 }] : [])).map((d, i) => ({ ...d, h: 118 - i * 9 }));
}
