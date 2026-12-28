import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cached } from '@/lib/api';
import type { ClientRow } from '@/lib/coach';
import { Bar, IconButton } from '@/ui/kit';
import { gap } from '@/ui/theme';
import { Thread } from '@/ui/thread';

export default function Chat() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>(), inset = useSafeAreaInsets();
  // A notification only carries the id.
  const title = name ?? cached<{ clients: ClientRow[] }>('/api/coach/clients')?.clients.find(p => p.id === id)?.name ?? 'Messages';
  return <Thread mine="coach" clientId={id} top={inset.top + gap.s} bottom={inset.bottom} header={
    <Bar title={title} onBack={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))} right={<IconButton name="person" label={`About ${title}`} onPress={() => router.navigate({ pathname: '/person/[id]', params: { id } })} />} />
  } />;
}
