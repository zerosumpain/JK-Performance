import { dayShort, time } from './format';

/** One thing the coach posted: news, a free event, or an offer (which Plans and prices takes off by itself). */
export type Post = {
  id: string; kind: 'news' | 'event' | 'offer'; title: string; body: string; at: string;
  event: { bookingId: string; start: string; end: string; location: string; capacity: number; placesLeft: number; joined: boolean } | null;
  offer: { label: string; appliesTo: 'any' | 'plan' | 'package'; endsOn: string | null; used: boolean; /** It is for joining, and they already have a membership. */ newMembersOnly?: boolean } | null;
};
export type News = { news: Post[]; notify: boolean };

const ON = { any: 'memberships and one-offs', plan: 'your first membership payment', package: 'one-offs' };
/** Worth a line on Today: not an offer they have used or can't use. */
export const forToday = (all: Post[]) => all.filter(p => !p.offer?.used && !p.offer?.newMembersOnly).slice(0, 2);
/** The facts under the title. */
export function postLine(p: Post) {
  if (p.event) return [`${dayShort(p.event.start)}, ${time(p.event.start)} to ${time(p.event.end)}`, p.event.location].filter(Boolean).join('\n');
  if (p.offer) return `${p.offer.label} ${ON[p.offer.appliesTo]}${p.offer.endsOn ? `, until ${dayShort(`${p.offer.endsOn}T12:00:00Z`)}` : ''}`;
  return null;
}
export const placesLine = (e: NonNullable<Post['event']>) => (e.joined ? "You're going" : !e.placesLeft ? 'Full' : e.placesLeft <= 5 ? `${e.placesLeft} ${e.placesLeft === 1 ? 'place' : 'places'} left` : 'Free to join');
