import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dayItems, type Busy, type CoachBooking, many, onNow, spanRound, whatOf, whoOf } from '@/lib/coach';
import { dayName, dayOf, mondayOf, noon } from '@/lib/days';
import { dayLong, isoDay } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { BoneRows, Bones, Button, Empty, Head, Page, Problem, Row, Slab, useNow } from '@/ui/kit';
import { Status } from '@/ui/status';
import { At, DayStrip, Studio } from '@/ui/trainer';

type Round<T> = T & { from?: string; to?: string };
/** A day at a time, in the order it happens. */
export default function Calendar() {
  const asked = useLocalSearchParams<{ day?: string; at?: string }>(), now = useNow(60_000), today = isoDay(new Date(now));
  // Null until a day is picked: a tab stays open for days, and has to be on the right one in the morning.
  const [picked, setDay] = useState<string | null>(asked.day ?? null), day = picked ?? today;
  // The day it was picked on has gone: back to today.
  const since = useRef(today);
  useEffect(() => { if (since.current !== today) { since.current = today; setDay(null); } }, [today]);
  // Sent here after booking or moving something: that day.
  useEffect(() => { if (asked.day) setDay(asked.day); }, [asked.day, asked.at]);
  const { from, to } = spanRound(mondayOf(day)), q = `?from=${from}&to=${to}`, kept = from === spanRound(mondayOf(today)).from;
  // An answer carries the days it covers, so one week's sessions are never shown as another's.
  const stamp = useCallback(<T extends object>(x: T): Round<T> => ({ ...x, from, to }), [from, to]);
  const list = useLoad<Round<{ bookings: CoachBooking[] }>>(`/api/bookings${q}`, { keep: kept ? 'calendar' : false, edit: stamp });
  const busy = useLoad<Round<Busy>>(`/api/calendar/busy${q}`, { keep: kept ? 'calendar-busy' : false, edit: stamp });
  const covers = <T,>(x: Round<T> | null) => (x?.from && x.to && x.from <= day && x.to >= day ? x : null);
  const known = covers(list.data), items = known ? dayItems(day, known.bookings, covers(busy.data)) : [];
  const marks: Record<string, number> = {};
  for (const b of known?.bookings ?? []) { const d = dayOf(b.start); marks[d] = (marks[d] ?? 0) + 1; }
  const n = marks[day] ?? 0, gone = day < today;
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); void busy.reload(); }}>
      <Head title="Calendar" right={day === today ? null : <Button small kind="quiet" title="Today" onPress={() => setDay(null)} />} />
      <Status offline={list.offline && !!known} updates={false} />
      <Slab><DayStrip day={day} onChange={setDay} marks={known ? marks : undefined} /></Slab>
      {known ? (
        <>
          {items.length ? (
            <Slab title={dayName(day)} right={n ? many(n, 'session') : undefined} style={{ paddingBottom: 0 }}>
              {items.map((x, i) => {
                const over = Date.parse(x.end) < now, left = <At start={x.at} end={x.day ? undefined : x.end} day={x.day} />;
                return x.b ? <Row key={x.b.id} first={!i} left={left} title={whoOf(x.b)} detail={whatOf(x.b)} value={over ? 'Done' : onNow(x, now) ? 'Now' : null} onPress={() => router.push({ pathname: '/session/[id]', params: { id: x.b!.id, day } })} />
                  : <Row key={x.id} first={!i} left={left} title={x.title} detail={x.detail} danger />;
              })}
            </Slab>
          ) : <Empty title={gone ? 'Nothing was booked' : 'Nothing booked'}>{dayLong(noon(day))}</Empty>}
          {gone ? null : <Slab><Button title="Book a session" onPress={() => router.push({ pathname: '/book', params: { day } })} /></Slab>}
        </>
      ) : list.error ? <Problem message={list.error} onRetry={() => { void list.reload(); }} /> : <Bones><BoneRows rows={4} title /></Bones>}
      <Studio>Your hours, time off, weekly sessions and kinds of session are set on the website.</Studio>
    </Page>
  );
}
