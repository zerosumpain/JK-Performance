import { router } from 'expo-router';
import { useState } from 'react';
import { clientGroups, type ClientRow, many, matching } from '@/lib/coach';
import { when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Selling } from '@/lib/selling';
import { Avatar, BoneRows, Empty, Field, Head, Loaded, Page, Row, Slab, Small } from '@/ui/kit';
import { PlanGlyph } from '@/ui/plates';
import { Status } from '@/ui/status';
import { gap } from '@/ui/theme';

const LOOK = { urgent: 1, message: 1, form: 1, checkin: 1 } as Record<string, number>;
/** As it reads inside a sentence. */
const ago = (iso: string) => { const w = when(iso); return /^\d/.test(w) ? 'today' : w.replace('Yesterday', 'yesterday'); };
export default function Clients() {
  const list = useLoad<{ clients: ClientRow[] }>('/api/coach/clients', { keep: true }), selling = useLoad<Pick<Selling, 'plans'>>('/api/coach/plans', { keep: true });
  const [find, setFind] = useState('');
  const plan = new Map((selling.data?.plans ?? []).map(p => [p.id, p]));
  const row = (p: ClientRow, i: number) => {
    const on = plan.get(p.plan), why = p.demand && LOOK[p.demand.kind] ? p.demand.reason : null;
    return <Row key={p.id} first={!i} left={<Avatar name={p.name} />} title={p.name} detail={why ?? (p.lastWorkoutAt ? `Last trained ${ago(p.lastWorkoutAt)}` : p.since ? `Joined ${ago(p.since)}` : 'No workouts yet')} label={[p.name, on?.name, why ?? undefined, p.unread ? `${p.unread} new` : undefined].filter(Boolean).join(', ')}
      right={on?.plates ? <PlanGlyph plates={on.plates} /> : undefined} onPress={() => router.push({ pathname: '/person/[id]', params: { id: p.id } })} />;
  };
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); void selling.reload(); }}>
      <Head title="Clients" line={list.data ? many(list.data.clients.length, 'person', 'people') : ' '} />
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list} bones={<><BoneRows rows={3} title left /><BoneRows rows={5} title left /></>}>{({ clients }) => {
        const shown = matching(clients, find);
        return (
          <>
            {clients.length > 8 ? <Slab><Field label="Find someone" value={find} onChangeText={setFind} autoCorrect={false} autoComplete="off" /></Slab> : null}
            {!clients.length ? <Empty title="Nobody yet">People who join from the app appear here.</Empty>
              : !shown.length ? <Slab style={{ paddingVertical: 0 }}><Row first title="Nobody by that name" /></Slab>
              : find.trim() ? <Slab style={{ paddingVertical: 0 }}>{shown.map(row)}</Slab>
              : clientGroups(shown).map(g => <Slab key={g.title} title={g.title} right={String(g.people.length)} style={{ paddingBottom: 0 }}><Small style={{ marginBottom: gap.s }}>{g.line}</Small>{g.people.map(row)}</Slab>)}
          </>
        );
      }}</Loaded>
    </Page>
  );
}
