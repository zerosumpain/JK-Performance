import { type OwnPost, pence } from './coach';
import { clockFrom, dayOf, instant } from './days';
import { time } from './format';

export const KIND = { news: 'News', event: 'Free event', offer: 'Offer' };
export const APPLIES = { any: 'Memberships and packs', plan: 'The first membership payment', package: 'Packs' };
export type Kind = keyof typeof KIND;
export type PostDraft = { kind: Kind; title: string; body: string; notify: boolean; day: string; from: string; to: string; location: string; places: string; off: 'percent' | 'fixed'; amount: string; appliesTo: keyof typeof APPLIES; endsOn: string };

export const draftOf = (p: OwnPost | null, day: string): PostDraft => ({
  kind: p?.kind ?? 'news', title: p?.title ?? '', body: p?.body ?? '', notify: false, day: p?.event ? dayOf(p.event.start) : day, from: p?.event ? time(p.event.start) : '10:00', to: p?.event ? time(p.event.end) : '11:00',
  location: p?.event?.location ?? '', places: String(p?.event?.capacity ?? 12), off: 'percent', amount: '', appliesTo: 'any', endsOn: day,
});
/** An offer's terms are set once, when it is posted: people have seen them. An event that is over keeps its time. */
export function bodyOf(d: PostDraft, p: OwnPost | null) {
  const words = { title: d.title.trim(), body: d.body.trim() }, from = clockFrom(d.from), to = clockFrom(d.to);
  const event = d.kind === 'event' && (!p || (p.event && !p.over)) ? { start: from && instant(d.day, from), end: to && instant(d.day, to), location: d.location.trim(), capacity: Number(d.places) } : {};
  if (p) return { ...words, ...event };
  const offer = d.kind === 'offer' ? { off: d.off, value: d.off === 'percent' ? Math.round(Number(d.amount.replace('%', '')) * 100) : pence(d.amount), appliesTo: d.appliesTo, endsOn: d.endsOn } : {};
  return { kind: d.kind, notify: d.notify, ...words, ...event, ...offer };
}
/** What is not finished yet, in a sentence, or null. */
export function unfinished(d: PostDraft, p: OwnPost | null, now = Date.now()): string | null {
  const b = bodyOf(d, p) as Record<string, unknown>;
  if (!b.title) return 'Give it a title.';
  if ('start' in b) {
    if (!b.start || !b.end) return 'Type the times like 10:00 or 6.30pm.';
    if (String(b.end) <= String(b.start)) return 'It has to end after it starts.';
    if (Date.parse(String(b.start)) <= now && b.start !== p?.event?.start) return 'That time has passed.';
    if (!(Number.isInteger(b.capacity) && Number(b.capacity) >= 1 && Number(b.capacity) <= 100)) return 'Say how many places there are, from 1 to 100.';
  }
  if (!p && d.kind === 'offer') {
    const n = Number(b.value);
    if (!n || n < 1) return 'Say how much comes off.';
    if (d.off === 'percent' && n > 9000) return 'It can be up to 90 percent off.';
  }
  return null;
}
