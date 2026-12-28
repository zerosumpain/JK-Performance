import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { CoachDay, NeedsYou } from '@/lib/coach';
import { dayLong, plain, time } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { useMe } from '@/lib/session';
import { setUnread } from '@/lib/unread';
import { Body, Button, Card, IconButton, Label, Loaded, Page, Row, Serif } from '@/ui/kit';
import { Status } from '@/ui/status';
import { gap, type } from '@/ui/theme';

const FIRST = 5;
/** The trainer's day: who's coming, and who needs something. */
export default function Day() {
  const me = useMe();
  const day = useLoad<CoachDay>('/api/coach/today', { keep: true }), needs = useLoad<NeedsYou>('/api/coach/needs-you', { keep: true });
  const [all, setAll] = useState(false);
  const unread = day.data?.unread;
  useEffect(() => { if (unread !== undefined) setUnread(unread); }, [unread]);
  return (
    <Page refreshing={day.refreshing} onRefresh={() => { void day.refresh(); void needs.refresh(); }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: gap.xs }}><Text style={type.small}>{dayLong(new Date().toISOString())}</Text><Serif heading size={32}>{`Hello, *${plain(me?.name).split(' ')[0] || 'coach'}.*`}</Serif></View>
        <IconButton name="settings" label="Settings" onPress={() => router.push('/settings')} />
      </View>
      <Status offline={day.offline && !!day.data} />
      <Loaded from={day}>{d => (
        <View style={{ gap: gap.m }}>
          <Label>Sessions today</Label>
          {d.sessions.length ? <Card style={{ paddingVertical: 0 }}>{d.sessions.map((b, i) => {
            const over = +new Date(b.end) < Date.now(), who = b.client;
            return <Row key={b.id} first={!i} title={`${time(b.start)}  ${who?.name ?? b.title}`} detail={[who ? b.title : `${b.attendeeCount ?? 0} coming`, b.kind === 'video' ? null : b.location].filter(Boolean).join(' · ')}
              value={over ? 'Done' : null} onPress={who ? () => router.push({ pathname: '/person/[id]', params: { id: who.id } }) : undefined} />;
          })}</Card> : <Card><Body>Nothing booked today.</Body></Card>}
        </View>
      )}</Loaded>
      {day.data ? <Loaded from={needs}>{n => (
        <View style={{ gap: gap.m }}>
          <Label>Needs you</Label>
          {n.items.length ? <Card style={{ paddingVertical: 0 }}>
            {n.items.slice(0, all ? undefined : FIRST).map((it, i) => <Row key={it.client.id} first={!i} title={it.client.name} detail={it.reasonLine} onPress={() => router.push({ pathname: '/person/[id]', params: { id: it.client.id } })} />)}
            {n.items.length > FIRST && !all ? <Row title={`Show ${n.items.length - FIRST} more`} right={<View />} onPress={() => setAll(true)} /> : null}
          </Card> : <Card><Body>You're all caught up.</Body></Card>}
        </View>
      )}</Loaded> : null}
      <Button kind="secondary" title="Take payment" onPress={() => router.push('/pay')} />
    </Page>
  );
}
