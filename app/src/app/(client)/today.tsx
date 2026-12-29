import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { cached, remember } from '@/lib/api';
import { whenAt } from '@/lib/days';
import { plain, time } from '@/lib/format';
import { tickHabit, withTicks } from '@/lib/habits';
import { bookingsPath, keepWorkouts } from '@/lib/keep-workouts';
import { useLoad } from '@/lib/load';
import { outbox, save, useOutboxCount } from '@/lib/outbox';
import { useMe } from '@/lib/session';
import { forToday, type News, postLine } from '@/lib/news';
import { setUnread } from '@/lib/unread';
import { calledOf, isOver, type Lead, todayOf, type WithJk } from '@/lib/today';
import type { Booking, FormRequest, Membership, Week, WeekHabit } from '@/lib/types';
import { sessionsLeft } from '@/lib/plans';
import { weekDiscs } from '@/lib/plates';
import { Bars, Body, Bone, BoneRows, Button, Check, Head, IconButton, Loaded, Name, Page, Read, Row, Slab, Small, Strong, tick, Title, useNow } from '@/ui/kit';
import { Press, Roll } from '@/ui/motion';
import { Barbell } from '@/ui/plates';
import { Status } from '@/ui/status';
import { c, gap, gutter, type } from '@/ui/theme';

const withWaiting = (w: Week) => withTicks(w, outbox.writes);

export default function Today() {
  const me = useMe();
  const week = useLoad<Week>('/api/week', { keep: true, edit: withWaiting });
  const forms = useLoad<{ requests: FormRequest[] }>('/api/form-requests', { keep: true });
  const bookings = useLoad<{ bookings: Booking[] }>(bookingsPath(), { keep: 'bookings' }), now = useNow(60_000);
  const news = useLoad<News>('/api/news', { keep: true }), latest = forToday(news.data?.news ?? []);
  // The first time, wait for the sessions too: "Rest day" must not turn into a session under someone's thumb.
  const known = !!week.data?.today?.workout || !!bookings.data || !!bookings.error;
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
    <Page refreshing={week.refreshing} onRefresh={() => { void Promise.all([week.refresh(), bookings.reload(), news.reload()]); }}>
      <Head right={<IconButton name="settings" label="Settings" onPress={() => router.push('/settings')} />}>
        <Text accessibilityRole="header" style={[type.name, { fontSize: 20, lineHeight: 26 }]}>{[week.data?.greeting ?? 'Hello', plain(week.data?.firstName ?? me?.name.split(' ')[0])].filter(Boolean).join(', ')}</Text>
        <Body>{week.data?.dateLabel ?? ' '}</Body>
      </Head>
      <Status offline={week.offline && !!cached('/api/week')} />
      <Loaded from={known ? week : { ...week, data: null, error: week.data ? null : week.error }} bones={<TodayBones />}>{w => {
        const { lead, also, later, bar } = todayOf(w, bookings.data?.bookings ?? [], { features: me?.features, free, now });
        return <>
          <First lead={lead} week={w} membership={me?.membership ?? null} can={f => me?.features?.[f] !== false} now={now} />
          {also.length ? <Slab style={s.list}>{also.map((b, i) => <Also key={b.id} b={b} first={!i} now={now} />)}</Slab> : null}
          {waiting.length ? <Slab style={s.list}>{waiting.map((f, i) => <Row key={f.id} first={!i} title={f.name} detail="JK has a few questions for you" onPress={() => router.push(`/form/${f.id}`)} />)}</Slab> : null}
          {w.today?.habits?.length ? <Habits habits={w.today.habits} toggle={toggle} /> : null}
          {bar || later.length ? <ThisWeek week={w} later={later} bar={bar} /> : null}
          {latest.length || free ? (
            <Slab title="News and offers" style={s.under}>
              {latest.map((p, i) => <Row key={p.id} first={!i} title={plain(p.title)} detail={(p.kind === 'news' ? plain(p.body).slice(0, 90) : postLine(p)?.split('\n')[0]) || null} value={p.event?.joined ? 'Going' : null} onPress={() => router.push('/news')} />)}
              {latest.length ? null : <Row first title="Free events and offers" detail="JK's news appears here" onPress={() => router.push('/news')} />}
            </Slab>
          ) : null}
          {/* Not where the membership has no workouts in it: that page would only say so. */}
          {me?.features?.programme === false ? null : <Slab style={s.list}><Row first title="All workouts" onPress={() => router.push('/workouts')} /></Slab>}
        </>;
      }}</Loaded>
    </Page>
  );
}

type Workout = NonNullable<NonNullable<Week['today']>['workout']>;
type Says = NonNullable<Week['today']>['coachLine'];
const wordsOf = (says: Says) => plain(typeof says === 'string' ? says : says?.text);

const placeOf = (b: Booking) => (b.kind === 'video' ? 'By video' : plain(b.location));
const join = (b: Booking) => { void Linking.openURL(b.meetingUrl!); };

/** The one thing to do today, on steel. */
function First({ lead, week: w, membership, can, now }: { lead: Lead; week: Week; membership: Membership | null; can: (feature: string) => boolean; now: number }) {
  const says = wordsOf(w.today?.coachLine), habits = !!w.today?.habits?.length, free = lead.kind === 'start';
  const steel = (top: string | null, title: string, words: string | null, button?: { title: string; to: '/sessions' | '/jk' | '/billing' | '/sessions?book=1'; main?: boolean }) => (
    <Slab tone="steel" style={s.steel}>
      {top ? <Strong>{top}</Strong> : null}
      <Title size={46}>{title}</Title>
      {words ? <Read>{words}</Read> : null}
      {button ? <Button kind={button.main === false ? 'secondary' : 'primary'} title={button.title} arrow={button.main !== false} onPress={() => router.navigate(button.to)} /> : null}
    </Slab>
  );
  switch (lead.kind) {
    case 'workout': return <Session workout={w.today!.workout!} says={w.today?.coachLine} />;
    case 'session': return <WithJkNow b={lead.b} over={lead.over} now={now} />;
    case 'booked': return steel('Next session', whenAt(lead.b.start), [plain(calledOf(lead.b)), placeOf(lead.b)].filter(Boolean).join(', '), { title: 'Your sessions', to: '/sessions', main: false });
    case 'book': return steel(null, 'Book a session', (membership && sessionsLeft(membership)) || 'Pick a time that suits you, and JK will be there.', { title: 'See free times', to: '/sessions?book=1' });
    case 'writing': return steel(null, 'JK is writing your programme', lead.next ? `It appears here as soon as it is ready. Your next session is ${whenAt(lead.next.start)}.` : 'It appears here as soon as it is ready.',
      can('sessions') && !lead.next ? { title: 'Book a session', to: '/sessions?book=1' } : can('messaging') ? { title: 'Message JK', to: '/jk' } : undefined);
    case 'talk': return steel(null, 'Talk to JK', says || 'Ask anything, or say how it is going.', { title: 'Message JK', to: '/jk' });
    // On the free membership, with nothing to train: what there is to have.
    default: return free ? steel(null, 'Train with JK', 'What JK offers, and what it costs.', { title: 'See plans and prices', to: '/billing' })
      : steel('Today', 'Rest day', says || (habits ? 'Nothing to train today. Keep your habits going.' : 'Nothing to train today.'));
  }
}
function Session({ workout: w, says }: { workout: Workout; says: Says }) {
  const blocks = w.blocks ?? [], done = blocks.filter(b => b.done).length, words = wordsOf(says);
  return (
    <Slab tone="steel" style={s.steel}>
      <Strong>{w.minutes ? `Today, about ${w.minutes} minutes` : 'Today'}</Strong>
      <Title land size={46}>{plain(w.title) || "Today's session"}</Title>
      {blocks.length ? <View style={{ gap: gap.s }}><Bars total={blocks.length} done={done} /><Body>{`${done} of ${blocks.length} exercises done`}</Body></View> : null}
      {words ? <Read>{words}</Read> : null}
      <Button kind={w.completed ? 'secondary' : 'primary'} title={w.completed ? 'Done. See session' : done ? 'Continue' : 'Start workout'} arrow={!w.completed} onPress={() => router.push(`/workout/${w.id}`)} />
    </Slab>
  );
}
/** A session with JK is today's work: when, what and where. */
function WithJkNow({ b, over, now }: { b: Booking; over: boolean; now: number }) {
  const on = !over && Date.parse(b.start) <= now;
  return (
    <Slab tone="steel" style={s.steel}>
      <Strong>{over ? `Done today, ${time(b.start)} to ${time(b.end)}` : on ? `On now, until ${time(b.end)}` : `Today, ${time(b.start)}`}</Strong>
      <Title land size={46}>{plain(calledOf(b))}</Title>
      {placeOf(b) ? <Read>{placeOf(b)}</Read> : null}
      {over ? null : b.meetingUrl ? <Button title="Join call" onPress={() => join(b)} /> : <Button kind="secondary" title="Your sessions" onPress={() => router.push('/sessions')} />}
    </Slab>
  );
}
/** Another session today, under the first thing. */
function Also({ b, first, now }: { b: Booking; first: boolean; now: number }) {
  const over = isOver(b, now), call = !!b.meetingUrl && !over;
  return <Row first={first} title={plain(calledOf(b))} detail={[`Today, ${time(b.start)}`, placeOf(b)].filter(Boolean).join(', ')} value={over ? 'Done' : null}
    right={call ? <Button small kind="secondary" title="Join call" onPress={() => join(b)} /> : undefined} onPress={call ? undefined : () => router.push('/sessions')} />;
}

function Habits({ habits, toggle }: { habits: WeekHabit[]; toggle: (h: WeekHabit) => void }) {
  return (
    <Slab title="Habits" style={s.under} right={<View style={s.count} accessible accessibilityLabel={`${habits.filter(h => h.doneToday).length} of ${habits.length} done`}><Roll size={24} color={c.text}>{habits.filter(h => h.doneToday).length}</Roll><Small>{`of ${habits.length}`}</Small></View>}>
      {habits.map((h, i) => <Habit key={h.id} habit={h} first={!i} onPress={() => toggle(h)} />)}
    </Slab>
  );
}
function Habit({ habit: h, first, onPress }: { habit: WeekHabit; first: boolean; onPress: () => void }) {
  const count = h.kind === 'count' ? `${(h.value ?? 0).toLocaleString('en-GB')} of ${(h.target ?? 1).toLocaleString('en-GB')}${h.unit ? ` ${h.unit}` : ''}` : null;
  return (
    <Press onPress={onPress} role="checkbox" state={{ checked: !!h.doneToday }} label={count ? `${h.name}, ${count}` : h.name} style={[s.habit, !first && s.line]}>
      <Check done={!!h.doneToday} />
      <View style={{ flex: 1 }}><Name>{h.name}</Name>{count ? <Small>{count}</Small> : null}</View>
      <View style={{ flexDirection: 'row', gap: 3 }}>{(h.week ?? []).map((d, i) => <View key={i} style={[s.day, d ? { backgroundColor: c.silver } : null]} />)}</View>
    </Press>
  );
}

const LONG: Record<string, string> = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
/** The week as a bar being loaded, and the sessions with JK that shape it. `bar` false: nothing in their plan would ever load it. */
function ThisWeek({ week: w, later, bar }: { week: Week; later: WithJk[]; bar: boolean }) {
  const plates = weekDiscs(w), n = plates.length;
  return (
    <Slab title={bar ? 'This week' : 'Coming up'} style={s.under} right={n ? <View style={s.count} accessible accessibilityLabel={`${n} ${n === 1 ? 'day' : 'days'} done`}><Roll size={24} color={c.text}>{n}</Roll><Small>{n === 1 ? 'day done' : 'days done'}</Small></View> : null}>
      {bar ? <Barbell plates={plates} height={140} once="week" start={gutter} style={{ marginHorizontal: -gutter }} label={n ? `Done: ${plates.map(p => LONG[p.label!]).join(', ')}` : 'A bare bar'} /> : null}
      {n || !bar ? null : <Body style={{ paddingBottom: gap.m }}>{w.today?.habits?.length ? 'A plate goes on for each day you train or keep your habits.' : 'A plate goes on for each day you train.'}</Body>}
      {later.map((b, i) => <Row key={b.id} first={!bar && !i} title={plain(b.title)} detail={whenAt(b.start, b.when)} onPress={() => router.navigate(b.to)} />)}
    </Slab>
  );
}

const TodayBones = () => (
  <>
    <Slab tone="steel" style={s.steel}><Bone w="44%" h={16} /><Bone w="86%" h={40} /><Bone w="58%" h={40} /><Bone w="100%" h={6} /><Bone w="100%" h={56} /></Slab>
    <BoneRows rows={3} title left />
    <Slab><Bone w="38%" h={22} /><View style={{ height: 118 }} /></Slab>
  </>
);
const s = StyleSheet.create({
  steel: { gap: gap.l },
  list: { paddingVertical: 0 },
  under: { paddingBottom: 0 },
  count: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  habit: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 68, paddingVertical: gap.s },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
  day: { width: 5, height: 16, borderRadius: 1, backgroundColor: c.border },
});
