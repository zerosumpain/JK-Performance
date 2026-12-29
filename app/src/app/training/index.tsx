import { router } from 'expo-router';
import type { ClientRow } from '@/lib/coach';
import { useLoad } from '@/lib/load';
import { BoneRows, Head, Loaded, Page } from '@/ui/kit';
import { Status } from '@/ui/status';
import { People } from '@/ui/trainer';

/** Whose workouts. */
export default function Training() {
  const list = useLoad<{ clients: ClientRow[] }>('/api/coach/clients', { keep: true });
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Head back title="Workouts" line="See what is coming for someone, or give them a programme." />
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list} bones={<BoneRows rows={7} left />}>{({ clients }) => <People clients={clients} onPick={p => router.push({ pathname: '/training/[id]', params: { id: p.id, name: p.name } })} />}</Loaded>
    </Page>
  );
}
