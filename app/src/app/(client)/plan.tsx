import { useState } from 'react';
import { Text, View } from 'react-native';
import { put } from '@/lib/api';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Direction, Prep } from '@/lib/types';
import { Body, Button, Card, Field, Label, Loaded, Note, Page, Ring, Serif, Small, useAction } from '@/ui/kit';
import { Choices } from '@/ui/choices';
import { Status } from '@/ui/status';
import { gap, type } from '@/ui/theme';

/** The server's words for 0-100 (docs/API.md), one tap each. */
const FEELINGS = [{ word: 'Hard going', at: 10 }, { word: 'Up and down', at: 30 }, { word: 'Okay', at: 50 }, { word: 'Mostly good', at: 70 }, { word: 'Flowing', at: 90 }];

export default function Plan() {
  const plan = useLoad<Direction>('/api/direction', { keep: true });
  const [preparing, setPreparing] = useState(false);
  if (preparing && plan.data) return <Prepare prep={plan.data.prep ?? null} when={plan.data.planning?.when} onClose={() => { setPreparing(false); void plan.reload(); }} />;
  return (
    <Page refreshing={plan.refreshing} onRefresh={() => { void plan.refresh(); }}>
      <Label>Plan · This season</Label>
      <Status offline={plan.offline && !!plan.data} updates={false} />
      <Loaded from={plan}>{d => d.locked ? <Card><Body>Planning with JK is part of a coaching plan. Message JK to talk about it.</Body></Card> : (
        <>
          <Serif heading size={28}>{plain(d.aim) || 'JK will set your *direction* with you.'}</Serif>
          {d.plannedLabel ? <Small>{d.plannedLabel}</Small> : null}
          {d.priorities?.length ? (
            <View style={{ gap: gap.m }}>
              <Label>What matters most</Label>
              <Card style={{ gap: gap.l }}>{d.priorities.map(p => (
                <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: gap.m }} accessible accessibilityLabel={`${p.title}, ${p.statusWord ?? ''}`}>
                  <Ring size={32} progress={p.progress ?? 0} done={p.status === 'strong'} />
                  <Text style={[type.body, { flex: 1 }]}>{p.title}</Text><Small>{p.statusWord}</Small>
                </View>
              ))}</Card>
            </View>
          ) : null}
          {d.planning ? (
            <Card style={{ gap: gap.m }}>
              <Label>Next planning session</Label>
              <Text style={type.strong}>{d.planning.when}</Text>
              <Body>{d.prep?.sharedAt ? 'JK has your thoughts. You can still add to them.' : 'Three quick questions help JK plan with you.'}</Body>
              <Button kind={d.prep?.sharedAt ? 'secondary' : 'primary'} title={d.prep?.sharedAt ? 'Change my answers' : 'Get ready'} onPress={() => setPreparing(true)} />
            </Card>
          ) : null}
        </>
      )}</Loaded>
    </Page>
  );
}
function Prepare({ prep, when, onClose }: { prep: Prep | null; when?: string; onClose: () => void }) {
  const [feeling, setFeeling] = useState<number | null>(prep?.feeling ?? null);
  const [easier, setEasier] = useState(prep?.easier ?? ''), [inTheWay, setInTheWay] = useState(prep?.inTheWay ?? '');
  const act = useAction();
  const picked = feeling === null ? null : Math.min(4, Math.floor(feeling / 20));
  const share = () => act.run(async () => { await put('/api/direction/prep', { ...(feeling === null ? {} : { feeling }), easier, inTheWay, share: true }); onClose(); });
  return (
    <Page footer={<Button title="Share with JK" busy={act.busy} disabled={feeling === null && !easier.trim() && !inTheWay.trim()} onPress={share} />}>
      {when ? <Label>{`Before ${when}`}</Label> : null}
      <Serif heading>Come with a few *honest thoughts.*</Serif>
      <Choices label="How is it going?" options={FEELINGS.map(f => f.word)} value={picked} onChange={i => setFeeling(FEELINGS[i].at)} />
      <Field label="What has got easier?" value={easier} onChangeText={setEasier} multiline maxLength={1000} />
      <Field label="What gets in the way?" value={inTheWay} onChangeText={setInTheWay} multiline maxLength={1000} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Button kind="quiet" title="Not now" onPress={onClose} />
    </Page>
  );
}
