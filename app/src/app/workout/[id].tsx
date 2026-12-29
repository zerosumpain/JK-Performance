import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { cached, get, messageOf, OfflineError, remember } from '@/lib/api';
import { clock, plain } from '@/lib/format';
import { workoutPath } from '@/lib/keep-workouts';
import { outbox, save as saveWrite, useOutboxError } from '@/lib/outbox';
import type { Workout, WorkoutItem } from '@/lib/types';
import { useWhenBack } from '@/lib/when-back';
import { countLabel, defaults, isDone, kg, nextSet, prescription, setPath, stepped, withPending, withSet } from '@/lib/workout';
import { ladder } from '@/lib/plates';
import { Choices } from '@/ui/choices';
import { Bars, Body, Bone, Bones, Button, Check, Field, Head, Icon, Name, Page, Problem, Read, Slab, Small, Strong, tick, Title, useNow } from '@/ui/kit';
import { Press } from '@/ui/motion';
import { Clock } from '@/ui/clock';
import { Barbell, LoadBar } from '@/ui/plates';
import { Status } from '@/ui/status';
import { c, corner, font, gap, GROW, gutter, type } from '@/ui/theme';

/** One exercise at a time. Everything here works with no signal. */
export default function WorkoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const path = workoutPath(id);
  const [workout, setWorkout] = useState<Workout | null>(null);
  const [error, setError] = useState<string | null>(null), [stuck, setStuck] = useState(false);
  const [page, setPage] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [restFrom, setRestFrom] = useState<number | null>(null);
  const edits = useRef(0);
  const refused = useOutboxError();

  const show = useCallback((w: Workout, first: boolean) => {
    const live = withPending({ ...w, items: [...w.items].sort((a, b) => a.order - b.order) }, outbox.writes);
    setWorkout(live);
    if (first) setPage(Math.max(0, live.items.findIndex(i => !isDone(i))));
  }, []);
  const load = useCallback(async () => {
    const saved = cached<Workout>(path);
    if (saved) show(saved, true);
    try {
      await outbox.flush();
      let w: Workout, seen: number;
      // A set saved while this was loading isn't in the answer: ask again.
      do { seen = edits.current; w = await get<Workout>(path); if (seen !== edits.current) await outbox.flush(); } while (seen !== edits.current);
      remember(path, w); show(w, !saved); setError(null); setStuck(false);
    } catch (e) { setStuck(e instanceof OfflineError && !saved); if (!(e instanceof OfflineError)) setError(messageOf(e)); else if (!saved) setError("No signal, and this workout isn't saved on your phone. The ones from a week either side of today are."); }
  }, [path, show]);
  useEffect(() => { void load(); }, [load]);
  useWhenBack(stuck, load);

  // The server turned a set down, so what's on screen is wrong: show what it has.
  useEffect(() => { if (refused) void load(); }, [refused, load]);

  const save = (item: WorkoutItem, n: number, set: { load: string; reps: number } | null) => {
    if (!workout) return;
    edits.current++;
    saveWrite(set ? 'PUT' : 'DELETE', setPath(workout.id, item.id, n), set ?? undefined);
    const next = withSet(workout, item.id, n, set && { ...set, rpe: null, at: new Date().toISOString() });
    setWorkout(next); remember(path, next);
    if (set) { tick(); setRestFrom(Date.now()); }
  };
  const finish = (feel: number | null, note: string) => {
    if (!workout) return;
    saveWrite('POST', `${path}/complete`, { ...(feel ? { feel } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
    remember(path, { ...workout, completedAt: new Date().toISOString(), feel });
    const week = cached<{ today?: { workout?: { id: string; completed?: boolean } } }>('/api/week');
    if (week?.today?.workout?.id === workout.id) { week.today.workout.completed = true; remember('/api/week', week); }
    router.back();
  };

  if (!workout) return <Page><Head close title={error ? 'Workout' : undefined} />{error ? <Problem message={error} onRetry={() => { void load(); }} /> : <Waiting />}</Page>;
  if (finishing) return <Finish workout={workout} onBack={() => setFinishing(false)} onDone={finish} />;
  const items = workout.items, item = items[page], doneCount = items.filter(isDone).length;
  if (!item) return <Page><Head close title={plain(workout.title)} /><Problem message="JK hasn't added any exercises yet." /></Page>;
  return <Exercise key={item.id} item={item} title={plain(workout.title)} page={page} total={items.length} done={doneCount} completed={!!workout.completedAt} restFrom={workout.completedAt ? null : restFrom}
    onSave={(n, set) => save(item, n, set)} onPage={setPage} onFinish={() => (workout.completedAt ? router.back() : setFinishing(true))} />;
}

/**
 * One exercise: what it is, the bar as it should be loaded, and one set at a time on steel. The bar follows the weight as it is changed.
 * Saving the set is the button at the foot, always in reach whatever the size of the phone; once they are all done, going on is.
 */
function Exercise({ item, title, page, total, done, completed, restFrom, onSave, onPage, onFinish }: {
  item: WorkoutItem; title: string; page: number; total: number; done: number; completed: boolean; restFrom: number | null;
  onSave: (n: number, set: { load: string; reps: number } | null) => void; onPage: (page: number) => void; onFinish: () => void;
}) {
  const next = nextSet(item), start = defaults(item), last = page === total - 1, short = useWindowDimensions().height < 720;
  const [load, setLoad] = useState(start.load), [reps, setReps] = useState(start.reps);
  const count = Number(reps), ok = /^\d{1,3}$/.test(reps.trim()) && load.trim().length <= 20;
  const small = [item.tempo && `Tempo ${item.tempo}`, item.previous && `Last time ${item.previous}`].filter(Boolean).join('. ');
  const main = next ? <Button title="Save set" disabled={!ok} onPress={() => onSave(next, { load: load.trim(), reps: count })} />
    : last || done === total ? <Button title={completed ? 'Close' : 'Finish workout'} onPress={onFinish} /> : <Button title="Next exercise" arrow onPress={() => onPage(page + 1)} />;
  return (
    <Page footer={
      <View style={{ flexDirection: 'row', gap: gap.s }}>
        {page > 0 ? <Press onPress={() => onPage(page - 1)} label="Exercise before" style={s.turn}><Icon name="back" /></Press> : null}
        <View style={{ flex: 1 }}>{main}</View>
        {next && !last ? <Press onPress={() => onPage(page + 1)} label="Next exercise" style={s.turn}><Icon name="next" /></Press> : null}
      </View>
    }>
      <Head close right={<Body style={s.where}>{`${page + 1} of ${total}`}</Body>}><View accessible accessibilityLabel={`${title}. Exercise ${page + 1} of ${total}, ${done} done`}><Bars total={total} done={done} /></View></Head>
      <Slab style={[{ gap: gap.s, paddingBottom: gap.m }, short && { gap: gap.xs, paddingTop: gap.m, paddingBottom: gap.s }]}>
        <Title size={short ? 30 : 38}>{plain(item.exercise.name)}</Title>
        <View accessible accessibilityLabel={prescription(item)} style={s.todo}>
          <Title size={short ? 28 : 34} heading={false} room={200}>{item.reps ? `${item.sets} × ${item.reps}` : `${item.sets} ${item.sets === 1 ? 'set' : 'sets'}`}</Title>
          {item.load ? <Title size={short ? 28 : 34} heading={false} room={200} color={c.second}>{kg(item.load)}</Title> : null}
        </View>
        {small ? <Small>{small}</Small> : null}
        {/\d/.test(load) ? <LoadBar load={load} scale={short ? 0.9 : 1.25} style={{ marginHorizontal: -gutter, paddingLeft: gutter - 12 }} /> : null}
        {item.note ? <Read style={s.cue}>{plain(item.note)}</Read> : null}
        {item.exercise.videoUrl ? <View style={{ alignSelf: 'flex-start' }}><Button small kind="secondary" title="Watch how" onPress={() => Linking.openURL(item.exercise.videoUrl!)} /></View> : null}
      </Slab>
      {next ? (
        <Slab tone="steel" style={{ gap: gap.m, paddingVertical: short ? gap.m : gap.l }}>
          {/* The plates of the sets: one slides on here as a set is saved, where the eye is. */}
          <View style={[s.row, s.sets]}>
            <Name style={{ fontSize: 21, lineHeight: 27 }}>{`Set ${next} of ${item.sets}`}</Name>
            <View style={s.plates} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{Array.from({ length: item.sets }, (_, i) => <Check key={i} done={item.logged.some(l => l.number === i + 1)} size={item.sets > 4 ? 16 : 24} />)}</View>
            {restFrom ? <Rest from={restFrom} /> : null}
          </View>
          <View style={{ flexDirection: 'row', gap: gap.s }}>
            <Stepper label="Weight, kg" value={load} onChange={setLoad} decimal />
            <Stepper label={countLabel(item)} value={reps} onChange={setReps} step={1} />
          </View>
        </Slab>
      ) : null}
      <Status updates={false} />
      <Slab style={{ paddingVertical: gap.xs }}>
        {!next && restFrom ? <View style={[s.row, { minHeight: 56 }]}><Name style={{ flex: 1 }}>Rest</Name><Rest from={restFrom} /></View> : null}
        {Array.from({ length: item.sets }, (_, i) => i + 1).map(n => {
          const set = item.logged.find(l => l.number === n);
          return (
            <View key={n} style={[s.set, (n > 1 || (!next && !!restFrom)) && s.line]}>
              <Check done={!!set} size={32} />
              <Name style={{ flex: 1, color: set || n === next ? c.text : c.third }}>{set ? `${set.load ? `${kg(set.load)} × ` : ''}${set.reps}` : `Set ${n}`}</Name>
              {set ? <Press onPress={() => { setLoad(set.load); setReps(String(set.reps)); onSave(n, null); }} label={`Change set ${n}`} style={s.change}><Strong style={{ color: c.second, textDecorationLine: 'underline' }}>Change</Strong></Press> : null}
            </View>
          );
        })}
      </Slab>
      {/* Stopping early, or going back over a finished workout. */}
      {next && last ? <Slab style={{ paddingVertical: gap.s }}><Button kind="quiet" title={completed ? 'Close' : 'Finish workout'} onPress={onFinish} /></Slab> : null}
    </Page>
  );
}
/** `step`: how much a press adds; left out, the next size of weight. "BW" has none, so then there is only the box to type in. */
function Stepper({ label, value, onChange, step, decimal }: { label: string; value: string; onChange: (v: string) => void; step?: number; decimal?: boolean }) {
  const less = stepped(value, -1, step), more = stepped(value, 1, step);
  return (
    <View style={s.stepper}>
      <Text style={[type.strong, { fontSize: 15, lineHeight: 21, color: '#2B2B2B', textAlign: 'center' }]}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={v => onChange(v.replace(',', '.'))} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} keyboardAppearance="dark" selectTextOnFocus maxLength={decimal ? 20 : 3} maxFontSizeMultiplier={GROW}
        style={[s.input, value.length > 4 && { fontSize: value.length > 7 ? 18 : 28 }]} />
      {less === null || more === null ? null : <View style={{ flexDirection: 'row', gap: 2 }}>
        <Press onPress={() => onChange(less)} label={`${label}, less`} style={s.step}><Icon name="minus" size={26} /></Press>
        <Press onPress={() => onChange(more)} label={`${label}, more`} style={s.step}><Icon name="add" size={26} /></Press>
      </View>}
    </View>
  );
}
/** How long since the last set was saved. */
function Rest({ from }: { from: number }) {
  const secs = Math.max(0, Math.floor((useNow() - from) / 1000));
  return <View style={[s.row, { gap: gap.xs }]} accessible accessibilityLabel={`Resting, ${clock(secs)}`}><Icon name="timer" size={24} /><Clock secs={secs} size={24} /></View>;
}
const FEELS = ['Easy', 'Steady', 'Hard', 'Very hard', 'Max'];
/** The work is done: every exercise finished is a plate that goes on. */
function Finish({ workout, onBack, onDone }: { workout: Workout; onBack: () => void; onDone: (feel: number | null, note: string) => void }) {
  const [feel, setFeel] = useState<number | null>(null), [note, setNote] = useState('');
  const done = workout.items.filter(isDone), left = workout.items.length - done.length;
  return (
    <Page footer={<Button title="Done" onPress={() => onDone(feel, note)} />}>
      <Head close back={onBack} title="How did it feel?" size={44} />
      <Barbell plates={ladder(done.map(i => plain(i.exercise.name)), { tall: 132, width: 34 })} height={148} once={`done:${workout.id}`} locked={!left} start={gutter} label={`${done.length} of ${workout.items.length} exercises done`} style={{ backgroundColor: c.surface }} />
      <Slab style={{ gap: gap.l }}>
        {left ? <Body>{`${left === 1 ? 'One exercise has' : `${left} exercises have`} sets you haven't logged. That's fine: JK will see what you did.`}</Body> : null}
        <Choices options={FEELS} value={feel === null ? null : feel - 1} onChange={i => setFeel(i + 1)} />
      </Slab>
      <Slab style={{ gap: gap.s }}>
        <Field label="Anything JK should know? (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />
        <Button kind="quiet" title="Back to the workout" onPress={onBack} />
      </Slab>
    </Page>
  );
}
const Waiting = () => <Bones><Slab style={{ gap: gap.m }}><Bone w="70%" h={36} /><Bone w="54%" /><View style={{ height: 80 }} /></Slab><Slab tone="steel" style={{ gap: gap.m }}><Bone w="36%" h={22} /><Bone w="100%" h={120} /><Bone w="100%" h={56} /></Slab></Bones>;
const s = StyleSheet.create({
  where: { paddingRight: gap.m },
  todo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: gap.xl },
  cue: { borderLeftWidth: 4, borderLeftColor: c.silver, paddingLeft: gap.m, marginTop: gap.xs, marginBottom: gap.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: gap.s },
  sets: { flexWrap: 'wrap', justifyContent: 'space-between' },
  plates: { flexDirection: 'row', gap: 3 },
  turn: { width: 56, minHeight: 56, borderRadius: corner, backgroundColor: c.control, alignItems: 'center', justifyContent: 'center' },
  set: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 56 },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
  change: { minHeight: 48, minWidth: 64, justifyContent: 'center', alignItems: 'flex-end' },
  stepper: { flex: 1, gap: 2, borderRadius: corner, backgroundColor: '#C6C6C6', paddingTop: gap.s, overflow: 'hidden' },
  step: { flex: 1, height: 52, alignItems: 'center', justifyContent: 'center', backgroundColor: '#B4B4B4' },
  input: { minWidth: 0, minHeight: 60, flexGrow: 1, color: c.onChrome, fontFamily: font.poster, fontSize: 40, textAlign: 'center', padding: 0 },
});
