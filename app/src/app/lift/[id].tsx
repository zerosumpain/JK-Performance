import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { del, get, post, put } from '@/lib/api';
import { firstName, many, workoutBody } from '@/lib/coach';
import { noon } from '@/lib/days';
import { dayLong, dayShort, isoDay } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { check } from '@/lib/stale';
import type { Workout, WorkoutItem } from '@/lib/types';
import { confirm } from '@/ui/confirm';
import { BoneRows, Button, Head, Loaded, Name, Note, Page, Read, Row, Slab, Small, Strong, useAction } from '@/ui/kit';
import { LoadBar } from '@/ui/plates';
import { DayStrip, Studio } from '@/ui/trainer';
import { c, gap, gutter } from '@/ui/theme';

/** A client's workout as the trainer sees it: read it through, send it, give it another day, or take it off. */
export default function Lift() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>(), path = `/api/workouts/${encodeURIComponent(id)}`, first = firstName(name) || 'your client', today = isoDay(new Date());
  const load = useLoad<Workout>(path), act = useAction(), [day, setDay] = useState<string | null>(null);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/training')), w = load.data;
  /** Nothing is written over a workout that has changed, or been done, since it was opened. */
  const sure = (sent: object = {}) => check('workout', async () => { const x = await get<Workout>(path); return { ...workoutBody(x), done: x.completedAt }; }, { ...workoutBody(w!), done: w!.completedAt }, sent);
  const send = () => act.run(async () => { await sure(); load.setData(await post<Workout>(`${path}/publish`)); });
  const move = () => act.run(async () => { const body = { ...workoutBody(w!), date: day! }; await sure({ date: day }); load.setData(await put<Workout>(path, body)); setDay(null); });
  const remove = () => confirm('Delete this workout?', w?.published ? `It goes from ${first}'s app too.` : 'Only you have seen it.', 'Delete', () => { void act.run(async () => { await sure(); await del(path); back(); }); });
  return (
    <Page refreshing={load.refreshing} onRefresh={() => { void load.refresh(); }} news={act.error}>
      <Head back={back} title={w?.title ?? ' '} size={44} line={w ? [dayLong(noon(w.date)), w.startsAt, w.location].filter(Boolean).join(', ') : ' '} />
      {act.error ? <Note icon="dumbbell">{act.error}</Note> : null}
      <Loaded from={load} bones={<BoneRows rows={6} />}>{x => {
        const done = !!x.completedAt;
        return (
          <>
            {x.published ? null : <Slab tone="steel" style={{ gap: gap.m }}><Read>Only you can see this one.</Read><Button title={`Send it to ${first}`} busy={act.busy} onPress={send} /></Slab>}
            {done ? <Slab style={{ gap: gap.xs }}><Strong>{`Done${x.feelWord ? `. It felt ${x.feelWord.toLowerCase()}` : ''}`}</Strong>{x.completionNote ? <Read>{x.completionNote}</Read> : null}</Slab> : null}
            {x.notes ? <Slab><Read>{x.notes}</Read></Slab> : null}
            <Slab title={many(x.items.length, 'exercise')} style={{ paddingBottom: 0 }}>{x.items.map((i, n) => <Exercise key={i.id} item={i} first={!n} />)}</Slab>
            {done ? null : (
              <Slab style={{ paddingVertical: 0 }}>
                <Row first title="Change the day" detail={dayShort(noon(x.date))} right={<Small>{day ? 'Close' : 'Change'}</Small>} onPress={() => setDay(day ? null : x.date < today ? today : x.date)} />
                {day ? <View style={{ gap: gap.l, paddingBottom: gutter }}><DayStrip day={day} min={today} onChange={setDay} /><Button kind="secondary" title={`Move to ${dayShort(noon(day))}`} disabled={day === x.date} busy={act.busy} onPress={move} /></View> : null}
                <Row danger title="Delete this workout" right={<View />} onPress={remove} />
              </Slab>
            )}
            <Studio>Change its exercises on the website.</Studio>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
function Exercise({ item: i, first }: { item: WorkoutItem; first: boolean }) {
  const small = [i.rpe ? `Effort ${i.rpe} of 10` : null, i.tempo ? `Tempo ${i.tempo}` : null, i.previous ? `Last time ${i.previous}` : null].filter(Boolean).join(', ');
  return (
    <View style={[s.row, !first && s.line]}>
      <View style={{ flex: 1, gap: 2 }}><Name>{i.exercise.name}</Name><Read>{[`${i.sets} × ${i.reps}`, i.load].filter(Boolean).join(', ')}</Read>{small ? <Small>{small}</Small> : null}{i.note ? <Small>{i.note}</Small> : null}{i.logged.length ? <Small>{`${many(i.logged.length, 'set')} done`}</Small> : null}</View>
      <LoadBar load={i.load} style={{ width: 84 }} />
    </View>
  );
}
const s = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: gap.m, paddingVertical: gap.m }, line: { borderTopWidth: 1, borderTopColor: c.hairline } });
