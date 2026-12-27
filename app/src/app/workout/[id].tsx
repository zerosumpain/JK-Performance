import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { cached, get, messageOf, OfflineError, remember } from '@/lib/api';
import { clock, plain } from '@/lib/format';
import { workoutPath } from '@/lib/keep-workouts';
import { outbox, save as saveWrite, useOutboxError } from '@/lib/outbox';
import type { Workout, WorkoutItem } from '@/lib/types';
import { useWhenBack } from '@/lib/when-back';
import { countLabel, defaults, isDone, nextSet, prescription, setPath, withPending, withSet } from '@/lib/workout';
import { Bar, Bars, Body, Button, Field, Label, Loading, Page, Problem, Serif, Small, tick, useNow } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap, type } from '@/ui/theme';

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

  if (!workout) return <Page><Bar close title="Workout" />{error ? <Problem message={error} onRetry={() => { void load(); }} /> : <Loading />}</Page>;
  if (finishing) return <Finish workout={workout} onBack={() => setFinishing(false)} onDone={finish} />;
  const items = workout.items, item = items[page], doneCount = items.filter(isDone).length;
  if (!item) return <Page><Bar close title={workout.title} /><Problem message="JK hasn't added any exercises yet." /></Page>;
  const last = page === items.length - 1;
  return (
    <Page footer={
      <View style={{ flexDirection: 'row', gap: gap.m }}>
        {page > 0 ? <View style={{ flex: 1 }}><Button kind="secondary" title="Back" onPress={() => setPage(page - 1)} /></View> : null}
        <View style={{ flex: 2 }}>
          {last || doneCount === items.length
            ? <Button title={workout.completedAt ? 'Close' : 'Finish workout'} onPress={() => (workout.completedAt ? router.back() : setFinishing(true))} />
            : <Button kind={isDone(item) ? 'primary' : 'secondary'} title="Next exercise" arrow onPress={() => setPage(page + 1)} />}
        </View>
      </View>
    }>
      <Bar close title={workout.title} />
      <Status updates={false} />
      <View style={{ gap: gap.s }}><Bars total={items.length} done={doneCount} /><Small>{`Exercise ${page + 1} of ${items.length}`}</Small></View>
      <View style={{ gap: gap.s }}>
        <Serif heading size={32}>{plain(item.exercise.name)}</Serif>
        <Body style={{ color: c.text }}>{prescription(item)}</Body>
        {item.tempo || item.previous ? <Small>{[item.tempo && `Tempo ${item.tempo}`, item.previous && `Last time ${item.previous}`].filter(Boolean).join(' · ')}</Small> : null}
        {item.exercise.videoUrl ? <Button kind="quiet" title="Watch how" onPress={() => Linking.openURL(item.exercise.videoUrl!)} /> : null}
      </View>
      {item.note ? <View style={s.cue}><Label>From JK</Label><Serif size={18}>{plain(item.note)}</Serif></View> : null}
      <Sets key={item.id} item={item} onSave={(n, set) => save(item, n, set)} />
      {restFrom && !workout.completedAt ? <Rest from={restFrom} /> : null}
    </Page>
  );
}

function Sets({ item, onSave }: { item: WorkoutItem; onSave: (n: number, set: { load: string; reps: number } | null) => void }) {
  const next = nextSet(item), start = defaults(item);
  const [load, setLoad] = useState(start.load), [reps, setReps] = useState(start.reps);
  const count = Number(reps), ok = /^\d{1,3}$/.test(reps.trim()) && load.trim().length <= 20;
  return (
    <View style={{ gap: gap.m }}>
      {Array.from({ length: item.sets }, (_, i) => i + 1).map(n => {
        const set = item.logged.find(l => l.number === n);
        if (n === next) return (
          <View key={n} style={s.now}>
            <Text style={type.strong}>{`Set ${n}`}</Text>
            <View style={{ flexDirection: 'row', gap: gap.m }}>
              <Stepper label="Weight (kg)" value={load} onChange={setLoad} decimal step={2.5} />
              <Stepper label={countLabel(item)} value={reps} onChange={setReps} step={1} />
            </View>
            <Button title="Save set" disabled={!ok} onPress={() => onSave(n, { load: load.trim(), reps: count })} />
          </View>
        );
        return (
          <View key={n} style={s.set}>
            <Text style={[type.body, { flex: 1, color: set ? c.text : c.third }]}>{`Set ${n}`}</Text>
            <Text style={[type.body, { color: set ? c.text : c.third }]}>{set ? `${set.load ? `${set.load}${/^\d+(\.\d+)?$/.test(set.load) ? ' kg' : ''} × ` : ''}${set.reps}` : 'To do'}</Text>
            {set ? <Pressable onPress={() => { setLoad(set.load); setReps(String(set.reps)); onSave(n, null); }} accessibilityRole="button" accessibilityLabel={`Change set ${n}`} hitSlop={12} style={{ paddingLeft: gap.m }}><Text style={[type.small, { color: c.second, textDecorationLine: 'underline' }]}>Change</Text></Pressable> : null}
          </View>
        );
      })}
    </View>
  );
}
function Stepper({ label, value, onChange, step, decimal }: { label: string; value: string; onChange: (v: string) => void; step: number; decimal?: boolean }) {
  const move = (by: number) => { const n = parseFloat(value || '0'); if (!isNaN(n)) onChange(String(Math.max(0, Math.round((n + by) * 100) / 100))); };
  return (
    <View style={{ flex: 1, gap: gap.s }}>
      <Small>{label}</Small>
      <View style={s.number}>
        <Pressable onPress={() => move(-step)} accessibilityRole="button" accessibilityLabel={`${label}, less`} style={s.step}><Text style={s.stepText}>−</Text></Pressable>
        <TextInput accessibilityLabel={label} value={value} onChangeText={v => onChange(v.replace(',', '.'))} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} keyboardAppearance="dark" selectTextOnFocus maxLength={decimal ? 20 : 3} style={s.input} />
        <Pressable onPress={() => move(step)} accessibilityRole="button" accessibilityLabel={`${label}, more`} style={s.step}><Text style={s.stepText}>+</Text></Pressable>
      </View>
    </View>
  );
}
function Rest({ from }: { from: number }) {
  const secs = Math.max(0, Math.floor((useNow() - from) / 1000));
  return <Small style={{ textAlign: 'center' }}>{`Resting ${clock(secs)}`}</Small>;
}
const FEELS = ['Easy', 'Steady', 'Hard', 'Very hard', 'Max'];
function Finish({ workout, onBack, onDone }: { workout: Workout; onBack: () => void; onDone: (feel: number | null, note: string) => void }) {
  const [feel, setFeel] = useState<number | null>(null), [note, setNote] = useState('');
  const left = workout.items.filter(i => !isDone(i)).length;
  return (
    <Page footer={<Button title="Done" onPress={() => onDone(feel, note)} />}>
      <Bar close title="Finish" />
      <Serif heading>How did it *feel?*</Serif>
      {left ? <Body>{`${left === 1 ? 'One exercise has' : `${left} exercises have`} sets you haven't logged. That's fine: JK will see what you did.`}</Body> : null}
      <View style={{ gap: gap.s }} accessibilityRole="radiogroup">
        {FEELS.map((f, i) => (
          <Pressable key={f} onPress={() => setFeel(i + 1)} accessibilityRole="radio" accessibilityState={{ checked: feel === i + 1 }} style={[s.choice, feel === i + 1 && { borderColor: c.silver, backgroundColor: c.raised }]}><Text style={type.body}>{f}</Text></Pressable>
        ))}
      </View>
      <Field label="Anything JK should know? (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />
      <Button kind="quiet" title="Back to the workout" onPress={onBack} />
    </Page>
  );
}
const s = StyleSheet.create({
  cue: { borderLeftWidth: 1, borderLeftColor: c.trackStrong, paddingLeft: gap.l, gap: gap.s },
  now: { backgroundColor: c.surface, borderRadius: 16, borderWidth: 1, borderColor: c.border, padding: gap.l, gap: gap.l },
  set: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: gap.l },
  number: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.raised, minHeight: 52 },
  step: { width: 40, height: 52, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: c.text, fontSize: 22 },
  input: { flex: 1, minWidth: 0, color: c.text, fontSize: 20, fontWeight: '600', textAlign: 'center', padding: 0 },
  choice: { minHeight: 52, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: c.hairline, paddingHorizontal: gap.l },
});
