import { dayLong, dayShort, isoDay, time } from './format';

/** Days are "2026-12-29" and always London's; instants are the server's ISO strings. */
export const noon = (day: string) => `${day}T12:00:00Z`;
export const addDays = (day: string, n: number) => new Date(Date.parse(noon(day)) + n * 86_400_000).toISOString().slice(0, 10);
export const mondayOf = (day: string) => addDays(day, -((new Date(noon(day)).getUTCDay() + 6) % 7));
export const weekOf = (day: string) => Array.from({ length: 7 }, (_, i) => addDays(mondayOf(day), i));
export const dayOf = (iso: string) => isoDay(new Date(iso));
/** "Wednesday 30", under a week that says the month. */
export const dayName = (day: string) => dayLong(noon(day)).split(' ').slice(0, 2).join(' ');
/** "28 Dec to 3 Jan" */
export const weekSpan = (day: string) => { const [a, b] = [mondayOf(day), addDays(mondayOf(day), 6)].map(d => dayShort(noon(d)).replace(/^\S+ /, '')); return `${a} to ${b}`; };

const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** A London day and time as an instant: 07:30 in July is 06:30Z. */
export function instant(day: string, clock: string) {
  const wanted = Date.parse(`${day}T${clock}:00Z`), p = Object.fromEntries(parts.formatToParts(wanted).map(x => [x.type, x.value]));
  return new Date(wanted - (Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - wanted)).toISOString();
}
/** A time as people type it ("6.30pm", "1830", "7") as "18:30"; null when it isn't one. */
export function clockFrom(typed: string): string | null {
  const m = /^(\d{1,2})(?:[:. ]?(\d{2}))?\s*(am|pm)?$/.exec(typed.trim().toLowerCase());
  if (!m) return null;
  const min = Number(m[2] ?? 0);
  let h = Number(m[1]);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3] === 'pm' ? 12 : 0); }
  return h > 23 || min > 59 ? null : `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
/** "Today, 18:00", "Sunday, 18:00" in the week either side, else "Thursday 14 January, 18:00". `or`: the server's words, for an answer without the instant. */
export function whenAt(start: string | null | undefined, or?: string | null, today = isoDay(new Date())) {
  if (!start) return or ?? '';
  const day = dayOf(start), off = Math.round((Date.parse(noon(day)) - Date.parse(noon(today))) / 86_400_000), long = dayLong(start);
  return `${off === 0 ? 'Today' : Math.abs(off) < 7 ? long.split(' ')[0] : long}, ${time(start)}`;
}
