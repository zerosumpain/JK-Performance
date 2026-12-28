import { useState } from 'react';
import { Alert, Linking, Platform, Pressable, Text, View } from 'react-native';
import { del, post } from '@/lib/api';
import { dayLong, dayShort, isoDay, plusDays, time } from '@/lib/format';
import { bookingsPath } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import type { Booking, Slot } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { Bar, Body, Button, Card, Label, Loaded, Note, Page, Small, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap, type } from '@/ui/theme';

export default function Sessions() {
  const list = useLoad<{ bookings: Booking[] }>(bookingsPath(), { keep: 'bookings' });
  const [booking, setBooking] = useState(false), [said, setSaid] = useState<string | null>(null);
  const act = useAction();
  const cancel = (b: Booking) => {
    const go = () => { void act.run(async () => { await del(`/api/bookings/${b.id}`); setSaid('Cancelled. JK has been told.'); await list.reload(); }); };
    const why = b.refundable ? 'JK will be told.' : "It's less than 24 hours away, so the session still counts.";
    if (Platform.OS === 'web') { if (window.confirm(why)) go(); } else Alert.alert('Cancel this session?', why, [{ text: 'Keep it', style: 'cancel' }, { text: 'Cancel session', style: 'destructive', onPress: go }]);
  };
  if (booking) return <Book onClose={done => { setBooking(false); if (done) { setSaid('Booked. JK has been told.'); void list.reload(); } }} />;
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }} footer={list.data ? <Button title="Book a session" onPress={() => { setSaid(null); setBooking(true); }} /> : undefined}>
      <Bar title="Sessions" />
      <Status updates={false} offline={list.offline && !!list.data} />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Loaded from={list}>{({ bookings }) => {
        const coming = bookings.filter(b => +new Date(b.end) > Date.now());
        const yours = coming.filter(b => b.joined), classes = coming.filter(b => !b.joined && b.kind === 'group');
        return (
          <>
            {yours.length ? yours.map(b => (
              <Card key={b.id} style={{ gap: gap.s }}>
                <Text style={type.strong}>{`${dayShort(b.start)}, ${time(b.start)}`}</Text>
                <Body>{[b.title, b.kind === 'video' ? 'Video call' : b.location].filter(Boolean).join(' · ')}</Body>
                <View style={{ flexDirection: 'row', gap: gap.xl, paddingTop: gap.s }}>
                  {b.meetingUrl ? <Quick title="Join call" onPress={() => { void Linking.openURL(b.meetingUrl!); }} /> : null}
                  {b.kind === 'group' ? <Quick title="Leave class" onPress={() => { void act.run(async () => { await post(`/api/classes/${b.id}/leave`); await list.reload(); }); }} /> : b.cancellable ? <Quick title="Cancel" onPress={() => cancel(b)} /> : null}
                </View>
              </Card>
            )) : <Card><Body>Nothing booked yet.</Body></Card>}
            {classes.length ? <><Label>Classes you can join</Label>{classes.map(b => <Card key={b.id} style={{ gap: gap.s }}><Text style={type.strong}>{b.title}</Text><Body>{[`${dayShort(b.start)}, ${time(b.start)}`, b.location].filter(Boolean).join(' · ')}</Body><View style={{ flexDirection: 'row', paddingTop: gap.s }}>{(b.attendeeCount ?? 0) < (b.capacity ?? Infinity) ? <Quick title="Join class" onPress={() => { void act.run(async () => { await post(`/api/classes/${b.id}/join`); setSaid("You're in."); await list.reload(); }); }} /> : <Small>Full</Small>}</View></Card>)}</> : null}
          </>
        );
      }}</Loaded>
    </Page>
  );
}
const Quick = ({ title, onPress }: { title: string; onPress: () => void }) => <Pressable onPress={onPress} accessibilityRole="button" hitSlop={12}><Text style={[type.body, { textDecorationLine: 'underline' }]}>{title}</Text></Pressable>;

function Book({ onClose }: { onClose: (done: boolean) => void }) {
  const [kind, setKind] = useState(0), [picked, setPicked] = useState<Slot | null>(null);
  const KIND = ['inperson', 'video'][kind];
  const slots = useLoad<{ slots: Slot[] }>(`/api/slots?from=${plusDays(0)}&to=${plusDays(14)}&kind=${KIND}`);
  const act = useAction();
  return (
    <Page footer={picked ? <Button title={`Book ${dayShort(picked.start)}, ${time(picked.start)}`} busy={act.busy} onPress={async () => { if (await act.run(() => post('/api/bookings', { start: picked.start, kind: KIND }))) onClose(true); else { setPicked(null); void slots.reload(); } }} /> : undefined}>
      <Bar title="Book a session" onBack={() => onClose(false)} />
      <Choices across options={['In person', 'Video call']} value={kind} onChange={i => { setKind(i); setPicked(null); slots.setData(null); }} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Loaded from={slots}>{({ slots: all }) => {
        const open = all.filter(x => x.open && +new Date(x.start) > Date.now()), days = [...new Set(open.map(x => isoDay(new Date(x.start))))];
        if (!days.length) return <Card><Body>No free times in the next two weeks. Message JK to find one.</Body></Card>;
        return days.map(d => { const mine = open.filter(x => isoDay(new Date(x.start)) === d); return (
          <View key={d} style={{ gap: gap.s }}>
            <Text style={type.strong}>{dayLong(mine[0].start)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: gap.s }}>{mine.map(x => { const on = picked?.start === x.start; return (
              <Pressable key={x.start} onPress={() => setPicked(x)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ minHeight: 44, minWidth: 76, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: on ? c.silver : c.hairline, backgroundColor: on ? c.raised : 'transparent' }}><Text style={type.body}>{time(x.start)}</Text></Pressable>
            ); })}</View>
          </View>
        ); });
      }}</Loaded>
    </Page>
  );
}
