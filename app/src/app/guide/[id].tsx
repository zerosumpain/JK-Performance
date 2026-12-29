import { useLocalSearchParams } from 'expo-router';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { Bone, Head, Loaded, Page, Read, Slab } from '@/ui/kit';
import { gap } from '@/ui/theme';

export default function Guide() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const guide = useLoad<{ title: string; body: string }>(`/api/client/guides/${encodeURIComponent(id)}`, { keep: true });
  return (
    <Page>
      <Head back size={40} title={plain(guide.data?.title) || undefined} />
      <Loaded from={guide} bones={<Slab style={{ gap: gap.m }}>{(['96%', '88%', '92%', '60%', '94%', '80%'] as const).map((w, i) => <Bone key={i} w={w} h={16} />)}</Slab>}>{g => <Slab style={{ gap: gap.l, flexGrow: 1 }}>{g.body.split('\n\n').map((p, i) => <Read key={i} select>{p}</Read>)}</Slab>}</Loaded>
    </Page>
  );
}
