const LONDON = 'Europe/London';
const f = (o: Intl.DateTimeFormatOptions) => (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: LONDON, ...o }).replaceAll(',', '');
export const time = f({ hour: '2-digit', minute: '2-digit' });
export const dayShort = f({ weekday: 'short', day: 'numeric', month: 'short' });
export const dayLong = f({ weekday: 'long', day: 'numeric', month: 'long' });
export const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: LONDON }).format(d);
export const plusDays = (n: number, from = new Date()) => isoDay(new Date(+from + n * 86_400_000));
export function when(iso: string) {
  const d = isoDay(new Date(iso));
  return d === isoDay(new Date()) ? time(iso) : d === plusDays(-1) ? 'Yesterday' : dayShort(iso);
}
export const money = (pence: number) => { const a = Math.abs(pence); return `${pence < 0 ? '-' : ''}£${a % 100 ? (a / 100).toFixed(2) : (a / 100).toLocaleString('en-GB')}`; };
/** A balance in words: "£20 in credit", never "£-20". */
export const balance = (pence: number) => (pence < 0 ? `${money(-pence)} in credit` : pence > 0 ? `${money(pence)} to pay` : 'All paid');
/** The serif component treats *stars* as italics; words from people must not. */
export const plain = (s: string | null | undefined) => (s ?? '').replace(/\*/g, '');
export const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;
/** 75 → 1:15 */
export const clock = (seconds: number) => { const n = Math.max(0, Math.round(seconds)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
