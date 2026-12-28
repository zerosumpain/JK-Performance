import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { cached, remember } from '@/lib/api';
import { plain } from '@/lib/format';
import { tickHabit, withTicks } from '@/lib/habits';
import { keepWorkouts } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import { outbox, save, useOutboxCount } from '@/lib/outbox';
import { useMe } from '@/lib/session';
import { forToday, type News, postLine } from '@/lib/news';
import { setUnread } from '@/lib/unread';
import type { FormRequest, Week, WeekHabit } from '@/lib/types';
import { Bars, Body, Button, Card, IconButton, Label, Loaded, Page, Ring, Row, Serif, tick } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap, type } from '@/ui/theme';

const withWaiting = (w: Week) => withTicks(w, outbox.writes);

export default function Today() {
  const me = useMe();
  const week = useLoad<Week>('/api/week', { keep: true, edit: withWaiting });
  const forms = useLoad<{ requests: FormRequest[] }>('/api/form-requests', { keep: true });
  const news = useLoad<News>('/api/news', { keep: true }), latest = forToday(news.data?.news ?? []);
  const free = me?.membership?.plan === 'none';
  const waiting = forms.data?.requests.filter(f => !f.submittedAt) ?? [];
  const id = week.data?.today?.workout?.id;
  const fresh = !!week.data && !week.offline;
  useEffect(() => { if (fresh && me) void keepWorkouts(me.id, id); }, [fresh, id, me]);

  // Someone who has just registered sees what's on offer first. Once: opening it marks them as shown.
  const isNew = me?.onboarded === false && !me.isDemo;
  useEffect(() => { if (isNew) router.push('/billing'); }, [isNew]);

  const unread = week.data?.unread ?? 0;
  useEffect(() => setUnread(unread), [unread]);

  // Everything waiting has now been sent, or turned down: show what the server has.
  const queued = useOutboxCount(), had = useRef(queued), { reload } = week;
  useEffect(() => { if (had.current && !queued) void reload(); had.current = queued; }, [queued, reload]);

  const toggle = (h: WeekHabit) => {
    const w = week.data;
    if (!w) return;
    tick();
    const change = tickHabit(h, w.date, !h.doneToday), next = withTicks(w, [change]);
    save(change.method, change.path, change.body);
    week.setData(next); remember('/api/week', next);
  };

  return (
    <Page refreshing={week.refreshing} onRefresh={() => { void Promise.all([week.refresh(), news.reload()]); }}>
      <View style={s.top}>
        <Label>{week.data?.dateLabel ?? ' '}</Label>
        <IconButton name="settings" label="Settings" onPress={() => router.push('/settings')} />
      </View>
      <Status offline={week.offline && !!cached('/api/week')} />
      <Loaded from={week}>{w => (
        <>
          <Serif heading size={32}>{`${w.greeting ?? 'Hello'},\n*${plain(w.firstName ?? me?.name.split(' ')[0])}.*`}</Serif>
          {free && !w.today?.workout ? null : <Session week={w} />}
          {latest.length || free ? (
            <View style={{ gap: gap.m }}>
              <Label>News and offers</Label>
              <Card style={{ paddingVertical: 0 }}>
                {latest.map((p, i) => <Row key={p.id} first={!i} title={p.title} detail={(p.kind === 'news' ? plain(p.body) : postLine(p)?.split('\n')[0]) || null} value={p.event?.joined ? 'Going' : null} onPress={() => router.push('/news')} />)}
                {latest.length ? null : <Row first title="Free events and offers" detail="JK's news appears here" onPress={() => router.push('/news')} />}
              </Card>
            </View>
          ) : null}
          {free ? <Card style={{ paddingVertical: 0 }}><Row first title="Plans and prices" detail="Memberships, and sessions you buy once" onPress={() => router.push('/billing')} /></Card> : null}
          <Card style={{ paddingVertical: 0 }}>
            {waiting.map((f, i) => <Row key={f.id} first={!i} title={f.name} detail="JK has a few questions for you" onPress={() => router.push(`/form/${f.id}`)} />)}
            <Row first={!waiting.length} title="All workouts" onPress={() => router.push('/workouts')} />
          </Card>
          {w.today?.habits?.length ? (
            <View style={{ gap: gap.m }}>
              <Label>Habits</Label>
              <Card style={{ paddingVertical: 4 }}>{w.today.habits.map((h, i) => <Habit key={h.id} habit={h} first={!i} onPress={() => toggle(h)} />)}</Card>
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
