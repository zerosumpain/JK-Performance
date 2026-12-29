import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cached } from '@/lib/api';
import type { ClientRow } from '@/lib/coach';
import { Avatar, IconButton, Name } from '@/ui/kit';
import { Press } from '@/ui/motion';
import { gap } from '@/ui/theme';
import { Thread } from '@/ui/thread';

export default function Chat() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>(), inset = useSafeAreaInsets();
  // A notification only carries the id.
  const title = name ?? cached<{ clients: ClientRow[] }>('/api/coach/clients')?.clients.find(p => p.id === id)?.name ?? 'Messages';
  return <Thread mine="coach" them={title === 'Messages' ? 'Them' : title.split(' ')[0]} clientId={id} top={inset.top} bottom={inset.bottom} header={
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, marginLeft: -14, gap: gap.xs }}>
      <IconButton name="back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))} />
      {/* Who it is, and the way to their page. */}
      <Press label={`${title}. See their page`} onPress={() => router.navigate({ pathname: '/person/[id]', params: { id } })} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 56 }}>
        <Avatar name={title} size={40} /><Name lines={1} style={{ flex: 1, fontSize: 20, lineHeight: 26 }}>{title}</Name>
      </Press>
    </View>
  } />;
}
