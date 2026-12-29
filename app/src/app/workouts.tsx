import { router } from 'expo-router';
import { dayLong, plain, plusDays } from '@/lib/format';
import { LIST, listPath } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import type { WorkoutSummary } from '@/lib/types';
import { BoneRows, Check, Empty, Head, Loaded, Page, Row, Slab } from '@/ui/kit';
import { Status } from '@/ui/status';

export default function Workouts() {
  const list = useLoad<{ workouts: WorkoutSummary[] }>(listPath(), { keep: LIST });
  const today = plusDays(0);
  const group = (title: string, rows: WorkoutSummary[]) => rows.length ? (
    <Slab title={title} style={{ paddingBottom: 0 }}>{rows.map((w, i) => {
      const day = w.date === today ? 'Today' : dayLong(`${w.date}T12:00:00Z`);
      return <Row key={w.id} first={!i} title={plain(w.title)} detail={w.completedAt || w.date >= today ? day : `${day}, not logged`} label={`${plain(w.title)}, ${day}${w.completedAt ? ', done' : ''}`} left={<Check done={!!w.completedAt} size={32} />} onPress={() => router.push(`/workout/${w.id}`)} />;
    })}</Slab>
  ) : null;
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Head back title="Workouts" />
      <Status updates={false} offline={list.offline && !!list.data} />
      <Loaded from={list} bones={<BoneRows rows={6} title left />}>{({ workouts: w }) => w.length ? <>{group('Coming up', w.filter(x => x.date >= today))}{group('Last four weeks', w.filter(x => x.date < today).reverse())}</> : <Empty title="No workouts yet">{"JK's workouts for you will be kept here."}</Empty>}</Loaded>
    </Page>
  );
}
