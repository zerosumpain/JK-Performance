import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { cached, post } from '@/lib/api';
import { type ClientRow, firstName, many } from '@/lib/coach';
import { addDays, mondayOf, noon, weekSpan } from '@/lib/days';
import { dayShort, isoDay } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { WorkoutSummary } from '@/lib/types';
import { confirm } from '@/ui/confirm';
import { BoneRows, Button, Empty, Head, Loaded, Note, Page, Read, Row, Slab, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Studio } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const FEW = 3;
/** One client's workouts from today on, a week at a time. A draft is one only the trainer sees. */
export default function Coming() {
  const { id, name: given } = useLocalSearchParams<{ id: string; name?: string }>(), today = isoDay(new Date());
  const name = given ?? cached<{ clients: ClientRow[] }>('/api/coach/clients')?.clients.find(p => p.id === id)?.name ?? '', first = firstName(name) || 'They';
  const list = useLoad<{ workouts: WorkoutSummary[] }>(`/api/workouts?clientId=${encodeURIComponent(id)}&from=${today}&to=${addDays(today, 730)}`, { keep: `coming:${id}` });
  const act = useAction(), [all, setAll] = useState(false);
  const send = (drafts: WorkoutSummary[]) => confirm(`Send ${many(drafts.length, 'workout')} to ${first}?`, `${first} sees ${drafts.length === 1 ? 'it' : 'them all'} straight away.`, 'Send', () => {
    void act.run(async () => { try { for (const w of drafts) await post(`/api/workouts/${encodeURIComponent(w.id)}/publish`); } finally { await list.reload(); } });
  }, false);
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }} news={act.error}>
      <Head back title="Workouts" line={name} />
      <Status offline={list.offline && !!list.data} updates={false} />
      {act.error ? <Note icon="dumbbell">{act.error}</Note> : null}
      <Loaded from={list} bones={<><BoneRows rows={3} title /><BoneRows rows={3} title /></>}>{d => {
        // What is kept on the phone may be from another day.
        const coming = d.workouts.filter(w => w.date >= today), drafts = coming.filter(w => !w.published);
        const weeks = [...new Set(coming.map(w => mondayOf(w.date)))], shown = all ? weeks : weeks.slice(0, FEW);
        return (
          <>
            {drafts.length ? (
              <Slab tone="steel" style={{ gap: gap.m }}>
                <Read>{`Only you can see ${drafts.length === coming.length ? (drafts.length === 1 ? 'this workout' : `these ${drafts.length} workouts`) : `${drafts.length} of these`}.`}</Read>
                <Button title={drafts.length === 1 ? `Send it to ${first}` : `Send all ${drafts.length} to ${first}`} busy={act.busy} onPress={() => send(drafts)} />
              </Slab>
            ) : null}
            {coming.length ? null : <Empty title="Nothing coming up">{`Give ${first} a programme, or write a workout on the website.`}</Empty>}
            {shown.map(m => (
              <Slab key={m} title={m === mondayOf(today) ? 'This week' : m === addDays(mondayOf(today), 7) ? 'Next week' : weekSpan(m)} style={{ paddingBottom: 0 }}>
                {coming.filter(w => mondayOf(w.date) === m).map((w, i) => <Row key={w.id} first={!i} title={w.title} detail={`${w.date === today ? 'Today' : dayShort(noon(w.date))}, ${many(w.itemCount, 'exercise')}`} value={w.completedAt ? 'Done' : w.published ? null : 'Draft'} onPress={() => router.push({ pathname: '/lift/[id]', params: { id: w.id, name } })} />)}
              </Slab>
            ))}
            {weeks.length > shown.length ? <Slab style={{ paddingVertical: 0 }}><Row first title={`Show ${many(weeks.length - shown.length, 'more week', 'more weeks')}`} right={<View />} onPress={() => setAll(true)} /></Slab> : null}
            <Slab><Button kind={drafts.length ? 'secondary' : 'primary'} title="Give a programme" onPress={() => router.push({ pathname: '/programme', params: { client: id, name } })} /></Slab>
          </>
        );
      }}</Loaded>
      <Studio>Write and change workouts and programmes on the website.</Studio>
    </Page>
  );
}
