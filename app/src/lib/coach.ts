import type { Booking, Invoice, Message, PersonRef } from './types';

/** The parts of the coach's answers in docs/API.md that the trainer screens read. */
export type CoachDay = { date: string; unread: number; sessions: Booking[] };
export type NeedsYou = { items: { client: PersonRef; reasonLine: string }[] };
export type ClientRow = PersonRef & { plan: string; lastWorkoutAt: string | null; unread: number };
export type ThreadRow = { client: PersonRef; last: Message | null; unread: number };
export type Person = {
  client: ClientRow; profile: { injuries?: string | null } | null;
  nextWorkout: { title: string; date: string } | null; nextBooking?: Booking | null;
  goals: { id: string; title: string; remainingLabel?: string | null }[];
  latestCheckin: { submittedAt: string; energy: number | null; sleep: number | null; stress?: number | null; pain?: string[]; note?: string | null; win?: string | null; struggle?: string | null } | null;
};
export type Pack = { id: string; name: string; description?: string; pricePence: number; active: boolean };
export type PersonBilling = { balancePence: number; invoices: Invoice[]; packages: { id: string; name: string; left: number; status: string; expiresOn: string }[] };
export type MoneyNow = { collectedMonthPence: number; outstandingPence: number; overduePence: number; recent: { at: string; kind: string; title: string; detail: string }[] };
export type How = 'cash' | 'bank' | 'card' | 'link';

/** "55", "£55.50" or "1,200" in pence; null when it isn't an amount. */
export function pence(typed: string): number | null {
  const t = typed.replace(/[£,\s]/g, '');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  const n = Math.round(Number(t) * 100);
  return n > 0 ? n : null;
}
/** "Due 7 Jan" or "20 days late". */
export const dueLine = (v: Pick<Invoice, 'dueOn' | 'daysOverdue'>, day: (iso: string) => string) =>
  (v.daysOverdue ? `${v.daysOverdue} ${v.daysOverdue === 1 ? 'day' : 'days'} late` : v.dueOn ? `Due ${day(`${v.dueOn}T12:00:00Z`)}` : null);
export const matching = <T extends { name: string }>(people: T[], typed: string) => {
  const words = typed.trim().toLowerCase();
  return people.filter(p => p.name.toLowerCase().includes(words)).sort((a, b) => a.name.localeCompare(b.name));
};
/** The last message in a line, without its links. */
export const preview = (m: Message | null) => (!m ? 'No messages yet' : `${m.fromRole === 'coach' ? 'You: ' : ''}${m.voice ? 'Voice note' : m.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim() || 'Link'}`);
