import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { cached, get, put, remember } from '@/lib/api';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { useMe } from '@/lib/session';
import { setUnread } from '@/lib/unread';
import type { FormRequest, Week, WeekHabit, Workout } from '@/lib/types';
import { Bars, Body, Button, Card, IconButton, Label, Loaded, Note, Page, Ring, Row, Serif, tick, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap, type } from '@/ui/theme';

export default function Today() {
  const me = useMe();
  const week = useLoad<Week>('/api/week', { keep: true });
  const forms = useLoad<{ requests: FormRequest[] }>('/api/form-requests');
  const act = useAction();
  const waiting = forms.data?.requests.filter(f => !f.submittedAt) ?? [];
  const id = week.data?.today?.workout?.id;
  // Fetch today's workout while there's signal, so it opens in the gym without any.
  useEffect(() => { if (id && !week.offline) { const p = `/api/workouts/${id}`; get<Workout>(p).then(w => remember(p, w), () => {}); } }, [id, week.offline]);

  const unread = week.data?.unread ?? 0;
  useEffect(() => setUnread(unread), [unread]);

  const toggle = (h: WeekHabit) => act.run(async () => {
    const w = week.data;
    if (!w) return;
    tick();
    const done = !h.doneToday, before = w;
    week.setData({ ...w, today: { ...w.today, habits: w.today?.habits?.map(x => (x.id === h.id ? { ...x, doneToday: done, progress: done ? 1 : 0 } : x)) } });
    try {
      await put(`/api/habits/${encodeURIComponent(h.id)}/days/${w.date}`, h.kind === 'count' ? { value: done ? h.target ?? 1 : 0 } : { done });
      await week.reload();
    } catch (e) { week.setData(before); throw e; }
  });

  return (
    <Page refreshing={week.refreshing} onRefresh={() => { void week.refresh(); }}>
      <View style={s.top}>
        <Label>{week.data?.dateLabel ?? ' '}</Label>
        <IconButton name="settings" label="Settings" onPress={() => router.push('/settings')} />
      </View>
      <Status offline={week.offline && !!cached('/api/week')} />
      <Loaded from={week}>{w => (
        <>
          <Serif heading size={32}>{`${w.greeting ?? 'Hello'},\n*${plain(w.firstName ?? me?.name.split(' ')[0])}.*`}</Serif>
          <Session week={w} />
          <Card style={{ paddingVertical: 0 }}>
            {waiting.map((f, i) => <Row key={f.id} first={!i} title={f.name} detail="JK has a few questions for you" onPress={() => router.push(`/form/${f.id}`)} />)}
            <Row first={!waiting.length} title="All workouts" onPress={() => router.push('/workouts')} />
          </Card>
          {w.today?.habits?.length ? (
            <View style={{ gap: gap.m }}>
              <Label>Habits</Label>
              {act.error ? <Note icon="offline">{act.error}</Note> : null}
              <Card style={{ paddingVertical: 4 }}>{w.today.habits.map((h, i) => <Habit key={h.id} habit={h} first={!i} onPress={() => { void toggle(h); }} />)}</Card>
            </View>
          ) : null}
          {w.plan || w.review ? (
            <View style={{ gap: gap.m }}>
              <Label>With JK</Label>
              <Card style={{ paddingVertical: 0 }}>{[w.review && { ...w.review, to: '/review' as const }, w.plan && { ...w.plan, to: '/plan' as const }].filter(b => !!b).map((b, i) => <Row key={b.to} first={!i} title={b.title ?? ''} detail={b.when} onPress={() => router.navigate(b.to)} />)}</Card>
            </View>
          ) : null}
        </>
      )}</Loaded>
    </Page>
  );
}

function Session({ week }: { week: Week }) {
  const w = week.today?.workout, line = week.today?.coachLine, words = plain(typeof line === 'string' ? line : line?.text);
  if (!w) return <Card style={{ gap: gap.s }}><Label>Today</Label><Serif size={22}>Rest *day.*</Serif><Body>{words || 'Nothing to train today. Keep your habits going.'}</Body></Card>;
  const blocks = w.blocks ?? [], done = blocks.filter(b => b.done).length;
  return (
    <Card style={{ gap: gap.l }}>
      <Label>{w.minutes ? `Today · About ${w.minutes} minutes` : 'Today'}</Label>
      <Serif size={24}>{plain(w.title) || "Today's session"}</Serif>
      {blocks.length ? <View style={{ gap: gap.s }}><Bars total={blocks.length} done={done} /><Text style={type.small}>{`${done} of ${blocks.length} exercises done`}</Text></View> : null}
      {words ? <Body>{words}</Body> : null}
      <Button kind={w.completed ? 'secondary' : 'primary'} title={w.completed ? 'Done. See session' : done ? 'Continue' : 'Start workout'} arrow={!w.completed} onPress={() => router.push(`/workout/${w.id}`)} />
    </Card>
  );
}
function Habit({ habit: h, first, onPress }: { habit: WeekHabit; first: boolean; onPress: () => void }) {
  const count = h.kind === 'count' ? `${h.value ?? 0} of ${h.target}${h.unit ? ` ${h.unit}` : ''}` : null;
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: !!h.doneToday }} accessibilityLabel={count ? `${h.name}, ${count}` : h.name} style={({ pressed }) => [s.habit, !first && s.line, pressed && { opacity: 0.6 }]}>
      <Ring size={32} progress={h.progress ?? 0} done={!!h.doneToday} />
      <View style={{ flex: 1 }}><Text style={type.body}>{h.name}</Text>{count ? <Text style={type.small}>{count}</Text> : null}</View>
      <View style={{ flexDirection: 'row', gap: 4 }} accessible={false}>{(h.week ?? []).map((d, i) => <View key={i} style={[s.day, d ? { backgroundColor: c.silver, borderColor: c.silver } : null]} />)}</View>
    </Pressable>
  );
}
const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginRight: -10, marginBottom: -gap.m },
  habit: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 60 },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
  day: { width: 6, height: 6, borderRadius: 3, borderWidth: 1, borderColor: c.trackStrong },
});
