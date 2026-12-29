import { router } from 'expo-router';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { BoneRows, Empty, Head, Loaded, Page, Row, Slab } from '@/ui/kit';
import { Status } from '@/ui/status';

export default function Guides() {
  const list = useLoad<{ guides: { id: string; title: string; summary?: string; minutes?: number }[] }>('/api/client/guides', { keep: true });
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Head back title="Guides" />
      <Status updates={false} offline={list.offline && !!list.data} />
      <Loaded from={list} bones={<BoneRows rows={5} />}>{({ guides }) => guides.length
        ? <Slab style={{ paddingVertical: 0 }}>{guides.map((g, i) => <Row key={g.id} first={!i} title={plain(g.title)} detail={g.summary} value={g.minutes ? `${g.minutes} min` : null} onPress={() => router.push(`/guide/${g.id}`)} />)}</Slab>
        : <Empty title="No guides yet">Short reads from JK will be kept here.</Empty>}</Loaded>
    </Page>
  );
}
