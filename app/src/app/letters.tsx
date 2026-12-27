import { router } from 'expo-router';
import { dayLong } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { Bar, Body, Card, Loaded, Page, Row } from '@/ui/kit';

export default function Letters() {
  const list = useLoad<{ reports: { id: string; weekEnd: string; headline?: string | null; readAt: string | null }[] }>('/api/reports', { keep: true });
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Bar title="Notes from JK" />
      <Loaded from={list}>{({ reports }) => reports.length
        ? <Card style={{ paddingVertical: 0 }}>{reports.map((r, i) => <Row key={r.id} first={!i} title={r.headline || `Week ending ${dayLong(`${r.weekEnd}T12:00:00Z`)}`} detail={dayLong(`${r.weekEnd}T12:00:00Z`)} value={r.readAt ? null : 'New'} onPress={() => router.push(`/letter/${r.id}`)} />)}</Card>
        : <Card><Body>JK's weekly notes will be kept here.</Body></Card>}</Loaded>
    </Page>
  );
}
