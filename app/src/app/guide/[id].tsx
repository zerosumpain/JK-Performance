import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { Bar, Loaded, Page, Serif } from '@/ui/kit';
import { type } from '@/ui/theme';

export default function Guide() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const guide = useLoad<{ title: string; body: string }>(`/api/client/guides/${encodeURIComponent(id)}`, { keep: true });
  return (
    <Page>
      <Bar title="Guide" />
      <Loaded from={guide}>{g => <><Serif heading>{plain(g.title)}</Serif>{g.body.split('\n\n').map((p, i) => <Text key={i} style={type.body} selectable>{p}</Text>)}</>}</Loaded>
    </Page>
  );
}
