import { router } from 'expo-router';
import { dayLong, plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { BoneRows, Empty, Head, Loaded, Page, Row, Slab } from '@/ui/kit';
import { Status } from '@/ui/status';

export default function Letters() {
  const list = useLoad<{ reports: { id: string; weekEnd: string; headline?: string | null; readAt: string | null }[] }>('/api/reports', { keep: true });
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Head back title="Notes from JK" />
      <Status updates={false} offline={list.offline && !!list.data} />
      <Loaded from={list} bones={<BoneRows rows={5} />}>{({ reports }) => reports.length
        ? <Slab style={{ paddingVertical: 0 }}>{reports.map((r, i) => <Row key={r.id} first={!i} title={plain(r.headline) || `Week ending ${dayLong(`${r.weekEnd}T12:00:00Z`)}`} detail={dayLong(`${r.weekEnd}T12:00:00Z`)} value={r.readAt ? null : 'New'} onPress={() => router.push(`/letter/${r.id}`)} />)}</Slab>
        : <Empty title="No notes yet">{"JK's weekly notes will be kept here."}</Empty>}</Loaded>
    </Page>
  );
}
