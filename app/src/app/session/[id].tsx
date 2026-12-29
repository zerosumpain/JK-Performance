import { router, useLocalSearchParams } from 'expo-router';
import { Linking, View } from 'react-native';
import { ApiError, del, get, post } from '@/lib/api';
import { type CoachBooking, firstName, many, whatOf, whoOf } from '@/lib/coach';
import { dayLong, time } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { check } from '@/lib/stale';
import { confirm } from '@/ui/confirm';
import { Avatar, Button, Empty, Head, Loaded, Note, Page, Row, Slab, Strong, useAction } from '@/ui/kit';
import { Studio, toCalendar } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const FOR: Record<string, string> = { planning: 'Planning session', review: 'Accountability session' };
/** One session in the calendar: who, where, and moving or cancelling it. */
export default function SessionScreen() {
  const { id, day } = useLocalSearchParams<{ id: string; day: string }>(), path = `/api/bookings?from=${day}&to=${day}`;
  const list = useLoad<{ bookings: CoachBooking[] }>(path), act = useAction();
  const b = list.data?.bookings.find(x => x.id === id);
  const cancel = (later: boolean) => {
    if (!b) return;
    const group = b.kind === 'group', who = firstName(b.client?.name) || 'The client';
    confirm(later ? 'Cancel this and every later one?' : 'Cancel this session?', group ? `Everyone booked on it is told${b.attendeeCount ? ` (${many(b.attendeeCount, 'person', 'people')})` : ''}.` : `${who} is told, and gets ${later ? 'the sessions' : 'the session'} back if ${later ? 'they' : 'it'} came from a plan or a pack.`, later ? 'Cancel them all' : 'Cancel session', () => {
      void act.run(async () => {
        const look = async () => { const x = (await get<{ bookings: CoachBooking[] }>(path)).bookings.find(y => y.id === id); return x && { start: x.start, end: x.end }; };
        await check('session', look, { start: b.start, end: b.end });
        await (later ? post(`/api/bookings/series/${encodeURIComponent(b.seriesId!)}/cancel`, { from: b.start }) : del(`/api/bookings/${encodeURIComponent(id)}`))
          .catch(e => { throw e instanceof ApiError && e.status === 404 ? new Error('This session was already cancelled.') : e; });
        toCalendar(day);
      });
    });
  };
  if (list.data && !b) return <Page><Head back title="Session" size={40} /><Empty title="It has gone" action="See the calendar" onPress={() => toCalendar(day)}>This session was moved or cancelled.</Empty></Page>;
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }} news={act.error}>
      <Head back title={b ? whoOf(b) : ' '} size={44} line={b ? `${dayLong(b.start)}, ${time(b.start)} to ${time(b.end)}` : ' '} />
      {act.error ? <Note icon="calendar">{act.error}</Note> : null}
      <Loaded from={list}>{() => {
        const s = b!, ahead = Date.parse(s.start) > Date.now(), people = s.kind === 'group' ? s.attendees ?? [] : s.client ? [s.client] : [];
        return (
          <>
            <Slab tone="steel" style={{ gap: gap.m }}>
              <Strong>{[whatOf(s) || s.typeName, s.purpose ? FOR[s.purpose] : null, s.seriesId ? 'Every week' : null].filter(Boolean).join('. ')}</Strong>
              {s.meetingUrl && Date.parse(s.end) > Date.now() ? <Button title="Join the call" onPress={() => Linking.openURL(s.meetingUrl!)} />
                : ahead ? <Button title="Move it" onPress={() => router.push({ pathname: '/book', params: { move: id, day } })} /> : null}
              {s.meetingUrl && ahead ? <Button kind="secondary" title="Move it" onPress={() => router.push({ pathname: '/book', params: { move: id, day } })} /> : null}
            </Slab>
            <Slab title={s.kind === 'group' ? 'Coming' : undefined} right={s.kind === 'group' && s.capacity ? `${people.length} of ${s.capacity}` : undefined} style={{ paddingVertical: s.kind === 'group' ? undefined : 0, paddingBottom: 0 }}>
              {people.map((p, i) => <Row key={p.id} first={!i} left={<Avatar name={p.name} />} title={p.name} onPress={() => router.push({ pathname: '/person/[id]', params: { id: p.id } })} />)}
              {people.length ? null : <Row first title="Nobody yet" detail="Clients join it in the app." />}
            </Slab>
            {ahead ? <Slab><View style={{ gap: gap.s }}>
              <Button kind="secondary" title="Cancel this session" busy={act.busy} onPress={() => cancel(false)} />
              {s.seriesId ? <Button kind="quiet" title="Cancel this and every later one" disabled={act.busy} onPress={() => cancel(true)} /> : null}
            </View></Slab> : null}
            <Studio>Notes and who turned up are on the website.</Studio>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
