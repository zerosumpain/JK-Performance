import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayShort, time } from '@/lib/format';
import { bookingsPath } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import { useMe } from '@/lib/session';
import { setUnread } from '@/lib/unread';
import type { Booking } from '@/lib/types';
import { Avatar, Card, Icon, Small } from '@/ui/kit';
import { Thread } from '@/ui/thread';
import { c, gap, type } from '@/ui/theme';

/** Everything between you and JK: the next session, and the conversation. */
export default function JK() {
  const me = useMe(), inset = useSafeAreaInsets();
  const bookings = useLoad<{ bookings: Booking[] }>(bookingsPath(), { keep: 'bookings' });
  const next = bookings.data?.bookings.filter(b => b.joined && +new Date(b.end) > Date.now()).sort((a, b) => a.start.localeCompare(b.start))[0];
  return (
    <Thread mine="client" onRead={() => setUnread(0)} top={inset.top + gap.l} header={
      <View style={{ gap: gap.l }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: gap.m }}>
          <Avatar name={me?.coach?.name ?? 'JK'} url={me?.coach?.avatarUrl} size={48} />
          <View style={{ flex: 1 }}><Text style={type.strong} accessibilityRole="header">{me?.coach?.name ?? 'JK'}</Text><Small>{me?.coach?.replyLine}</Small></View>
        </View>
        <Card onPress={() => router.push('/sessions')} style={{ flexDirection: 'row', alignItems: 'center', gap: gap.m, paddingVertical: gap.m }}>
          <Icon name="calendar" color={c.second} />
          <View style={{ flex: 1 }}><Text style={type.body}>{next ? `${dayShort(next.start)}, ${time(next.start)}` : bookings.data ? 'Book a session' : 'Sessions'}</Text><Small>{next ? next.title : bookings.data ? 'See the times JK has free' : 'Your bookings, and times JK has free'}</Small></View>
          <Icon name="next" size={20} color={c.third} />
        </Card>
      </View>
    } />
  );
}
