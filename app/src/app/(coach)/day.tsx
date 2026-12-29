import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { type CoachBooking, type CoachDay, firstName, many, type NeedsYou, onNow, sessionsOn, toJoin, whatOf, whoOf } from '@/lib/coach';
import { dayOf } from '@/lib/days';
import { dayLong, isoDay, time } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Disc } from '@/lib/plates';
import { useMe } from '@/lib/session';
import { setUnread } from '@/lib/unread';
import { Avatar, Body, Bone, BoneRows, Bones, Button, Head, IconButton, Loaded, Page, Read, Row, Slab, Strong, Title, useNow } from '@/ui/kit';
import { Barbell } from '@/ui/plates';
import { Status } from '@/ui/status';
import { At } from '@/ui/trainer';
import { gap, gutter, type } from '@/ui/theme';

const FIRST = 5;
type Need = NeedsYou['items'][number];
/** Someone who has written is answered in their messages; everyone else is looked at first. */
const open = (it: Need) => (it.primaryAction?.kind === 'reply' || it.reasons?.[0]?.kind.toLowerCase().includes('unread')
  ? router.push({ pathname: '/chat/[id]', params: { id: it.client.id, name: it.client.name } }) : router.push({ pathname: '/person/[id]', params: { id: it.client.id } }));
const see = (b: CoachBooking) => router.push({ pathname: '/session/[id]', params: { id: b.id, day: dayOf(b.start) } });

/** The trainer's day: who's coming, and who needs something. */
export default function Day() {
  const me = useMe(), now = useNow(60_000);
  const day = useLoad<CoachDay>('/api/coach/today', { keep: true }), needs = useLoad<NeedsYou>('/api/coach/needs-you', { keep: true });
  const [all, setAll] = useState(false);
  const unread = day.data?.unread;
  useEffect(() => { if (unread !== undefined) setUnread(unread); }, [unread]);
  const items = needs.data?.items ?? [];
  // Left open past midnight: ask for the new day.
  const today = isoDay(new Date(now)), { reload } = day, stale = !!day.data && day.data.date !== today;
  useEffect(() => { if (stale) void reload(); }, [stale, today, reload]);
  return (
    <Page refreshing={day.refreshing} onRefresh={() => { void day.refresh(); void needs.refresh(); }}>
      <Head right={<IconButton name="add" label="Book a session" onPress={() => router.push('/book')} />}>
        <Text accessibilityRole="header" style={[type.name, { fontSize: 20, lineHeight: 26 }]}>{`Hello, ${me?.personName || me?.name || 'coach'}`}</Text>
        <Body>{dayLong(new Date(now).toISOString())}</Body>
      </Head>
      <Status offline={day.offline && !!day.data} />
      <Loaded from={day} bones={<DayBones />}>{d => {
        const sessions = sessionsOn(d, today);
        // Yesterday's answer says nothing about today.
        if (!sessions) return day.error ? <Slab title="Sessions today"><Read>{day.offline ? "Today's sessions will appear here when there is signal." : day.error}</Read></Slab> : <Bones><DayBones /></Bones>;
        const next = sessions.find(b => Date.parse(b.end) > now);
        return (
          <>
            {next ? <Next b={next} now={now} /> : items.length ? <First it={items[0]} /> : needs.data ? <Slab tone="steel" style={{ gap: gap.m }}><Title land size={46}>All caught up</Title><Read>{sessions.length ? 'Your sessions are done and nobody is waiting on you.' : 'Nothing is booked today and nobody is waiting on you.'}</Read></Slab> : null}
            <Slab title="Sessions today" right={sessions.length ? many(sessions.length, 'session') : undefined} style={{ paddingBottom: 0 }}>
              <Barbell plates={plates(sessions, now)} height={sessions.length ? 112 : 64} once="day" start={gutter} style={{ marginHorizontal: -gutter, marginBottom: gap.s }} />
              {sessions.map((b, i) => <Row key={b.id} first={!i} left={<At start={b.start} />} title={whoOf(b)} detail={whatOf(b)} value={Date.parse(b.end) < now ? 'Done' : onNow({ at: b.start, end: b.end }, now) ? 'Now' : null} onPress={() => see(b)} />)}
              {sessions.length ? null : <Row first title="Nothing booked today" onPress={() => router.navigate('/calendar')} right={<Strong>Calendar</Strong>} />}
            </Slab>
          </>
        );
      }}</Loaded>
      {day.data ? <Loaded from={needs}>{n => (
        <Slab title="Needs you" right={n.items.length ? many(n.items.length, 'person', 'people') : undefined} style={{ paddingBottom: 0 }}>
          {n.items.slice(0, all ? undefined : FIRST).map((it, i) => <Row key={it.client.id} first={!i} left={<Avatar name={it.client.name} />} title={it.client.name} detail={it.reasonLine} onPress={() => open(it)} />)}
          {n.items.length > FIRST && !all ? <Row title={`Show ${n.items.length - FIRST} more`} right={<View />} onPress={() => setAll(true)} /> : null}
          {n.items.length ? null : <Row first title="Nobody is waiting" detail="Messages, check-ins and quiet clients appear here." />}
        </Slab>
      )}</Loaded> : null}
      <Slab style={{ flexGrow: 1 }}><Button kind="secondary" title="Take payment" onPress={() => router.push('/pay')} /></Slab>
    </Page>
  );
}

/** The day on a bar: a plate for each session, steel for the one that is on or next. */
function plates(sessions: CoachBooking[], now: number): Disc[] {
  const next = sessions.find(b => Date.parse(b.end) > now)?.id;
  return sessions.slice(0, 8).map((b, i) => ({ key: b.id, label: time(b.start), tone: b.id === next ? 'steel' : 'iron', w: 32, h: 100 - i * 6 }));
}
function Next({ b, now }: { b: CoachBooking; now: number }) {
  const on = onNow({ at: b.start, end: b.end }, now), mins = Math.round((Date.parse(b.start) - now) / 60_000);
  return (
    <Slab tone="steel" style={{ gap: gap.m }}>
      <Strong>{on ? `On now, until ${time(b.end)}` : `Next, ${time(b.start)}${mins < 60 ? `, in ${many(Math.max(1, mins), 'minute')}` : ''}`}</Strong>
      <Title land size={46}>{whoOf(b)}</Title>
      {whatOf(b) ? <Body>{whatOf(b)}</Body> : null}
      {toJoin(b, now) ? <Button title="Join the call" onPress={() => { void Linking.openURL(b.meetingUrl!); }} /> : null}
      <Button kind={toJoin(b, now) ? 'secondary' : 'primary'} title={b.client ? `Open ${firstName(b.client.name)}` : 'See who is coming'} arrow={!toJoin(b, now)} onPress={() => (b.client ? router.push({ pathname: '/person/[id]', params: { id: b.client.id } }) : see(b))} />
    </Slab>
  );
}
const First = ({ it }: { it: Need }) => (
  <Slab tone="steel" style={{ gap: gap.m }}>
    <Strong>First</Strong>
    <Title land size={46}>{it.client.name}</Title>
    <Read>{it.reasonLine}</Read>
    <Button title={it.primaryAction?.kind === 'reply' ? 'Reply' : `Open ${firstName(it.client.name)}`} arrow onPress={() => open(it)} />
  </Slab>
);
const DayBones = () => (
  <>
    <Slab tone="steel" style={{ gap: gap.l }}><Bone w="34%" h={16} /><Bone w="80%" h={40} /><Bone w="50%" h={16} /><Bone w="100%" h={56} /></Slab>
    <BoneRows rows={4} title />
  </>
);
