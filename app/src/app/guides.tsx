import { router } from 'expo-router';
import { useLoad } from '@/lib/load';
import { Bar, Body, Card, Loaded, Page, Row } from '@/ui/kit';

export default function Guides() {
  const list = useLoad<{ guides: { id: string; title: string; summary?: string; minutes?: number }[] }>('/api/client/guides', { keep: true });
  return (
    <Page>
      <Bar title="Guides" />
      <Loaded from={list}>{({ guides }) => guides.length
        ? <Card style={{ paddingVertical: 0 }}>{guides.map((g, i) => <Row key={g.id} first={!i} title={g.title} detail={g.summary} value={g.minutes ? `${g.minutes} min` : null} onPress={() => router.push(`/guide/${g.id}`)} />)}</Card>
        : <Card><Body>No guides yet.</Body></Card>}</Loaded>
    </Page>
  );
}
