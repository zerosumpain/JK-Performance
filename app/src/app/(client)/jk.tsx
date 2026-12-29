import { router } from 'expo-router';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayShort, plain, time } from '@/lib/format';
import { bookingsPath } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import { useMe } from '@/lib/session';
import { calledOf } from '@/lib/today';
import { setUnread } from '@/lib/unread';
import type { Booking } from '@/lib/types';
import { Avatar, Icon, IconButton, Name, Row, Small } from '@/ui/kit';
import { Press } from '@/ui/motion';
import { Portrait } from '@/ui/portrait';
import { Thread } from '@/ui/thread';
import { c, corner, gap, gutter, seam } from '@/ui/theme';

/** Everything between you and JK: who they are, the next session, and the conversation. The photo makes room as soon as you read back or write. */
export default function JK() {
  const me = useMe(), inset = useSafeAreaInsets(), { width, height } = useWindowDimensions();
  const bookings = useLoad<{ bookings: Booking[] }>(bookingsPath(), { keep: 'bookings' });
  const next = bookings.data?.bookings.filter(b => b.joined && +new Date(b.end) > Date.now()).sort((a, b) => a.start.localeCompare(b.start))[0];
  const name = me?.coach?.name ?? 'JK', url = me?.coach?.avatarUrl, reply = me?.coach?.replyLine, photo = Math.round(Math.min(width * 0.7, height * 0.31));
  const about = () => router.push('/about'), sessions = () => router.push('/sessions');
  return (
    <Thread mine="client" onRead={() => setUnread(0)} face={{
      low: inset.top + 60, guess: inset.top + photo + (reply ? 71 : 56) + 72 + seam,
      full: (
        <View style={{ backgroundColor: c.bg, paddingTop: inset.top }}>
          {/* Nothing stands on the photo: who it is goes under it, on the same steel. */}
          <Press onPress={about} label={[`About ${name}`, reply].filter(Boolean).join('. ')} style={s.face}>
            <Portrait url={url} height={photo} from={42} />
            <View style={s.name}>
              <View style={{ flex: 1 }}><Name style={{ fontSize: 21, lineHeight: 26, color: c.onChrome }}>{name}</Name>{reply ? <Small style={{ color: '#2B2B2B' }}>{reply}</Small> : null}</View>
              <Name style={{ color: c.onChrome }}>About</Name><Icon name="next" size={20} color={c.onChrome} />
            </View>
          </Press>
          <View style={s.session}>
            <Row first title={next ? `${dayShort(next.start)}, ${time(next.start)}` : bookings.data ? 'Book a session' : 'Sessions'} detail={next ? plain(calledOf(next)) : bookings.data ? 'See the times JK has free' : 'Your bookings, and times JK has free'} left={<Icon name="calendar" color={c.second} />} onPress={sessions} />
          </View>
        </View>
      ),
      bar: (
        <View style={[s.bar, { paddingTop: inset.top, height: inset.top + 60 }]}>
          <Press onPress={about} label={`About ${name}`} style={s.who}><Avatar name={name} url={url} size={40} /><View style={{ flex: 1 }}><Name lines={1}>{name}</Name>{reply ? <Small lines={1} style={{ fontSize: 14, lineHeight: 18 }}>{reply}</Small> : null}</View></Press>
          <IconButton name="calendar" label="Sessions" onPress={sessions} />
        </View>
      ),
    }} />
  );
}
const s = StyleSheet.create({
  face: { borderRadius: corner, overflow: 'hidden', backgroundColor: c.silver },
  name: { flexDirection: 'row', alignItems: 'center', gap: gap.xs, minHeight: 56, paddingLeft: gutter, paddingRight: gap.m, paddingVertical: gap.m },
  session: { marginTop: seam, backgroundColor: c.surface, borderRadius: corner, paddingHorizontal: gutter },
  bar: { backgroundColor: c.surface, flexDirection: 'row', alignItems: 'center', paddingLeft: gutter, paddingRight: gap.s, gap: gap.s },
  who: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: gap.m },
});
