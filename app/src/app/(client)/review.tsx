import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { post } from '@/lib/api';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Outcome, Review as Data } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { Body, Button, Card, Field, Label, Loaded, Note, Page, Serif, Small, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { gap, type } from '@/ui/theme';

const FEEL = ['Flat', 'Stretched', 'Steady', 'Good', 'Strong'], KEPT = ['Kept', 'Mostly', 'Missed'], OUT: Outcome[] = ['kept', 'mostly', 'missed'];

export default function Review() {
  const review = useLoad<Data>('/api/review', { keep: true });
  const [again, setAgain] = useState(false);
  return (
    <Page refreshing={review.refreshing} onRefresh={() => { void review.refresh(); }}>
      <Label>{review.data?.label ?? 'Review'}</Label>
      <Status offline={review.offline && !!review.data} updates={false} />
      <Loaded from={review}>{d => {
        if (d.locked) return <Card><Body>A weekly review with JK is part of a coaching plan. Message JK to talk about it.</Body></Card>;
        const s = d.session, shared = !!d.reflection?.sharedAt && !again;
        return (
          <>
            {s?.pending ? <FromJK session={s} onAgreed={fresh => review.setData(fresh)} /> : null}
            {shared
              ? <Card style={{ gap: gap.m }}><Label>Your week</Label><Serif size={22}>{`You said it felt *${(d.reflection?.feelingWord ?? 'okay').toLowerCase()}.*`}</Serif>{d.reflection?.noticed ? <Body>{d.reflection.noticed}</Body> : null}<Button kind="secondary" title="Change it" onPress={() => setAgain(true)} /></Card>
              : <LookBack key={d.week} data={d} onShared={fresh => { review.setData(fresh); setAgain(false); }} />}
            {d.booking?.when ? <Small>{`You review it with JK ${d.booking.when}.`}</Small> : null}
          </>
        );
      }}</Loaded>
    </Page>
  );
}
function FromJK({ session: s, onAgreed }: { session: NonNullable<Data['session']>; onAgreed: (d: Data) => void }) {
  const act = useAction();
  return (
    <Card style={{ gap: gap.l }}>
      <Label>From JK</Label>
      {s.notes ? <Serif size={20}>{plain(s.notes)}</Serif> : null}
      {s.letterId ? <Button kind="secondary" title="Read it all" onPress={() => router.push(`/letter/${s.letterId}`)} /> : null}
      {s.agreed?.length ? <View style={{ gap: gap.s }}><Label>For the week ahead</Label>{s.agreed.map(a => <Text key={a.id} style={type.body}>{`•  ${a.text}`}</Text>)}</View> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Button title="I'm in" busy={act.busy} onPress={() => act.run(async () => onAgreed(await post<Data>('/api/review/accept', s.agreedWeek ? { week: s.agreedWeek } : {})))} />
    </Card>
  );
}
function LookBack({ data, onShared }: { data: Data; onShared: (d: Data) => void }) {
  const act = useAction();
  const [feeling, setFeeling] = useState<number | null>(data.reflection?.feeling ?? null), [noticed, setNoticed] = useState(data.reflection?.noticed ?? '');
  const [out, setOut] = useState<Record<string, Outcome>>(() => Object.fromEntries((data.commitments ?? []).map(x => [x.id, x.outcome ?? null])));
  return (
    <>
      <Serif heading>How did the week *feel?*</Serif>
      <Choices options={FEEL} value={feeling === null ? null : feeling - 1} onChange={i => setFeeling(i + 1)} />
      {data.commitments?.map(x => <View key={x.id} style={{ gap: gap.s }}><Text style={type.body}>{x.text}</Text><Choices label={`Did you keep to: ${x.text}`.slice(0, 80)} across options={KEPT} value={out[x.id] ? OUT.indexOf(out[x.id]) : null} onChange={i => setOut({ ...out, [x.id]: OUT[i] })} /></View>)}
      <Field label="What did you notice? (optional)" value={noticed} onChangeText={setNoticed} multiline maxLength={2000} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Button title="Share with JK" busy={act.busy} disabled={feeling === null} onPress={() => act.run(async () => onShared(await post<Data>('/api/review/reflection', { feeling, noticed, outcomes: out, share: true })))} />
    </>
  );
}
