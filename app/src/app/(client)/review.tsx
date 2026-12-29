import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { post } from '@/lib/api';
import { whenAt } from '@/lib/days';
import { plain, sentence } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Outcome, Review as Data } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { Body, Bone, BoneRows, Button, Field, Head, Icon, Loaded, Name, Note, NotYet, Page, Read, Slab, Small, Strong, Title, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap } from '@/ui/theme';

const FEEL = ['Flat', 'Stretched', 'Steady', 'Good', 'Strong'], KEPT = ['Kept', 'Mostly', 'Missed'], OUT: Outcome[] = ['kept', 'mostly', 'missed'];

export default function Review() {
  const review = useLoad<Data>('/api/review', { keep: true });
  const [again, setAgain] = useState(false), d = review.data;
  return (
    <Page refreshing={review.refreshing} onRefresh={() => { void review.refresh(); }}>
      {/* The server's line comes as "REVIEW · BEFORE YOUR SESSION". */}
      <Head title="Review" line={d && !d.locked ? (d.booking ? `${plain(d.booking.title) || 'With JK'}, ${whenAt(d.booking.start, d.booking.when)}` : sentence((d.label ?? '').replace(/^review\W*/i, ''))) || null : null} />
      <Status offline={review.offline && !!d} updates={false} />
      <Loaded from={review} bones={<><Slab tone="steel" style={{ gap: gap.m }}><Bone w="40%" /><Bone w="96%" h={18} /><Bone w="88%" h={18} /><Bone w="100%" h={56} /></Slab><BoneRows rows={3} title /></>}>{data => {
        if (data.locked) return <NotYet what="a weekly review with JK" />;
        const j = data.session, shared = !!data.reflection?.sharedAt && !again;
        return (
          <>
            {j?.pending ? <FromJK session={j} onAgreed={fresh => review.setData(fresh)} /> : j?.acceptedAt && j.agreed?.length ? <Slab title="For the week ahead"><Agreed list={j.agreed} /></Slab> : null}
            {shared ? <YourWeek data={data} onChange={() => setAgain(true)} /> : <LookBack key={data.week} data={data} second={!!j?.pending} onShared={fresh => { review.setData(fresh); setAgain(false); }} />}
          </>
        );
      }}</Loaded>
    </Page>
  );
}
const Agreed = ({ list }: { list: { id: string; text: string }[] }) => <View style={{ gap: gap.s }}>{list.map(a => <View key={a.id} style={s.agreed}><View style={{ paddingTop: 2 }}><Icon name="check" size={20} /></View><Read style={{ flex: 1 }}>{plain(a.text)}</Read></View>)}</View>;

/** What JK said about the week and what was agreed: the one thing to answer. */
function FromJK({ session: j, onAgreed }: { session: NonNullable<Data['session']>; onAgreed: (d: Data) => void }) {
  const act = useAction();
  return (
    <Slab tone="steel" style={{ gap: gap.l }}>
      <Strong>From JK</Strong>
      {j.notes ? <Name style={{ fontSize: 21, lineHeight: 29 }}>{plain(j.notes)}</Name> : null}
      {j.agreed?.length ? <View style={{ gap: gap.s }}><Strong>For the week ahead</Strong><Agreed list={j.agreed} /></View> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <View style={{ gap: gap.s }}>
        <Button title="I'm in" busy={act.busy} onPress={() => act.run(async () => onAgreed(await post<Data>('/api/review/accept', j.agreedWeek ? { week: j.agreedWeek } : {})))} />
        {j.letterId ? <Button kind="secondary" title="Read it all" onPress={() => router.push(`/letter/${j.letterId}`)} /> : null}
      </View>
    </Slab>
  );
}
function YourWeek({ data: d, onChange }: { data: Data; onChange: () => void }) {
  const kept = d.commitments?.filter(x => x.outcome) ?? [];
  return (
    <Slab style={{ gap: gap.m }}>
      <View><Strong style={{ color: c.second }}>Your week</Strong><Title size={36} heading={false}>{d.reflection?.feelingWord ?? 'Okay'}</Title></View>
      {d.reflection?.noticed ? <Body>{plain(d.reflection.noticed)}</Body> : null}
      {kept.length ? <View>{kept.map((x, i) => <View key={x.id} style={[s.row, i > 0 && s.line]}><Read style={{ flex: 1 }}>{plain(x.text)}</Read><Small>{KEPT[OUT.indexOf(x.outcome!)]}</Small></View>)}</View> : null}
      <Button kind="secondary" title="Change it" onPress={onChange} />
    </Slab>
  );
}
function LookBack({ data, second, onShared }: { data: Data; /** JK's part comes first, and has the main button. */ second: boolean; onShared: (d: Data) => void }) {
  const act = useAction();
  const [feeling, setFeeling] = useState<number | null>(data.reflection?.feeling ?? null), [noticed, setNoticed] = useState(data.reflection?.noticed ?? '');
  const [out, setOut] = useState<Record<string, Outcome>>(() => Object.fromEntries((data.commitments ?? []).map(x => [x.id, x.outcome ?? null])));
  return (
    <>
      <Slab title="How did the week feel?"><Choices options={FEEL} value={feeling === null ? null : feeling - 1} onChange={i => setFeeling(i + 1)} /></Slab>
      {data.commitments?.length ? <Slab title="Did you keep to it?" style={{ gap: gap.l }}>{data.commitments.map(x => <View key={x.id} style={{ gap: gap.s }}><Read>{plain(x.text)}</Read><Choices label={`Did you keep to: ${x.text}`.slice(0, 80)} hideLabel across options={KEPT} value={out[x.id] ? OUT.indexOf(out[x.id]) : null} onChange={i => setOut({ ...out, [x.id]: OUT[i] })} /></View>)}</Slab> : null}
      <Slab style={{ gap: gap.l }}>
        <Field label="What did you notice? (optional)" value={noticed} onChangeText={setNoticed} multiline maxLength={2000} />
        {act.error ? <Note icon="offline">{act.error}</Note> : null}
        <Button kind={second ? 'secondary' : 'primary'} title="Share with JK" busy={act.busy} disabled={feeling === null} onPress={() => act.run(async () => onShared(await post<Data>('/api/review/reflection', { feeling, noticed, outcomes: out, share: true })))} />
      </Slab>
    </>
  );
}
const s = StyleSheet.create({
  agreed: { flexDirection: 'row', gap: gap.m, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 48, paddingVertical: gap.s },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
});
