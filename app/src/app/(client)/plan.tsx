import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { put } from '@/lib/api';
import { whenAt } from '@/lib/days';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { ladder } from '@/lib/plates';
import type { Direction, Prep } from '@/lib/types';
import { Body, Bone, BoneRows, Button, Field, Head, Loaded, Name, Note, NotYet, Page, Read, Ring, Slab, Small, Strong, Title, useAction } from '@/ui/kit';
import { Choices } from '@/ui/choices';
import { Barbell } from '@/ui/plates';
import { Status } from '@/ui/status';
import { c, gap, gutter } from '@/ui/theme';

/** Nothing agreed and nothing booked: the page says what it is for, and what to do. */
const bare = (d: Direction) => !d.aim && !d.priorities?.length && !d.planning;
/** The server's words for 0-100 (docs/API.md), one tap each. */
const FEELINGS = [{ word: 'Hard going', at: 10 }, { word: 'Up and down', at: 30 }, { word: 'Okay', at: 50 }, { word: 'Mostly good', at: 70 }, { word: 'Flowing', at: 90 }];

export default function Plan() {
  const plan = useLoad<Direction>('/api/direction', { keep: true });
  const [preparing, setPreparing] = useState(false);
  if (preparing && plan.data) return <Prepare prep={plan.data.prep ?? null} when={plan.data.planning ? whenAt(plan.data.planning.start, plan.data.planning.when) : undefined} onClose={() => { setPreparing(false); void plan.reload(); }} />;
  return (
    <Page refreshing={plan.refreshing} onRefresh={() => { void plan.refresh(); }}>
      <Head title="Plan" />
      <Status offline={plan.offline && !!plan.data} updates={false} />
      <Loaded from={plan} bones={<><Slab style={{ gap: gap.m }}><Bone w="92%" h={30} /><Bone w="70%" h={30} /><Bone w="50%" /></Slab><BoneRows rows={3} title left /></>}>{d => d.locked ? <NotYet what="planning with JK" /> : (
        <>
          <Slab style={{ gap: gap.m }}>
            <Title size={34}>{plain(d.aim) || 'JK will set your direction with you'}</Title>
            {d.plannedLabel ? <Small>{plain(d.plannedLabel)}</Small> : null}
            {bare(d) ? <><Body>What you are working towards, and what matters most, goes here once you have talked it through.</Body><Button kind="secondary" title="Message JK" onPress={() => router.navigate('/jk')} /></> : null}
          </Slab>
          {d.priorities?.length ? (
            <Slab title="What matters most" style={{ paddingBottom: 0 }}>
              <Barbell plates={ladder(d.priorities.map(p => plain(p.title)), { tall: 132, width: 42 })} height={148} start={gutter} style={{ marginHorizontal: -gutter }} />
              {d.priorities.map((p, i) => (
                <View key={p.id} style={[s.row, i > 0 && s.line]} accessible accessibilityLabel={`${plain(p.title)}, ${p.statusWord ?? ''}`}>
                  <Ring size={36} progress={p.progress ?? 0} done={p.status === 'strong'} />
                  <Name style={{ flex: 1 }}>{plain(p.title)}</Name><Body>{p.statusWord}</Body>
                </View>
              ))}
            </Slab>
          ) : null}
          {d.planning ? (
            <Slab tone="steel" style={{ gap: gap.m }}>
              <View><Strong>{plain(d.planning.title) || 'Planning with JK'}</Strong><Title size={36}>{whenAt(d.planning.start, d.planning.when)}</Title></View>
              <Read>{d.prep?.sharedAt ? 'JK has your thoughts. You can still add to them.' : 'Three quick questions help JK plan with you.'}</Read>
              <Button kind={d.prep?.sharedAt ? 'secondary' : 'primary'} title={d.prep?.sharedAt ? 'Change my answers' : 'Get ready'} onPress={() => setPreparing(true)} />
            </Slab>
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
    <Page news={act.error} footer={<Button title="Share with JK" busy={act.busy} disabled={feeling === null && !easier.trim() && !inTheWay.trim()} onPress={share} />}>
      <Head close back={onClose} size={40} title="How is it going?" line={when ? `Before ${when}` : null} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Slab><Choices options={FEELINGS.map(f => f.word)} value={picked} onChange={i => setFeeling(FEELINGS[i].at)} /></Slab>
      <Slab style={{ gap: gap.xl }}>
        <Field label="What has got easier?" value={easier} onChangeText={setEasier} multiline maxLength={1000} />
        <Field label="What gets in the way?" value={inTheWay} onChangeText={setInTheWay} multiline maxLength={1000} />
      </Slab>
    </Page>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 60, paddingVertical: gap.s },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
});
