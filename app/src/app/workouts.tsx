import { router } from 'expo-router';
import { View } from 'react-native';
import { dayLong, plusDays } from '@/lib/format';
import { LIST, listPath } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import type { WorkoutSummary } from '@/lib/types';
import { Bar, Body, Card, Label, Loaded, Page, Row } from '@/ui/kit';
import { Status } from '@/ui/status';
import { gap } from '@/ui/theme';

export default function Workouts() {
  const list = useLoad<{ workouts: WorkoutSummary[] }>(listPath(), { keep: LIST });
  const today = plusDays(0);
  const group = (title: string, rows: WorkoutSummary[]) => rows.length ? (
    <View style={{ gap: gap.m }}><Label>{title}</Label><Card style={{ paddingVertical: 0 }}>{rows.map((w, i) => <Row key={w.id} first={!i} title={w.title} detail={dayLong(`${w.date}T12:00:00Z`)} value={w.completedAt ? 'Done' : w.date < today ? 'Not logged' : null} onPress={() => router.push(`/workout/${w.id}`)} />)}</Card></View>
  ) : null;
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Bar title="Workouts" />
      <Status updates={false} offline={list.offline && !!list.data} />
      <Loaded from={list}>{({ workouts: w }) => w.length ? <>{group('Coming up', w.filter(x => x.date >= today))}{group('Last four weeks', w.filter(x => x.date < today).reverse())}</> : <Card><Body>JK hasn't added any workouts yet.</Body></Card>}</Loaded>
    </Page>
  );
}
