import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { post } from '@/lib/api';
import { dayShort, plain, plusDays, signed } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { fitted } from '@/lib/plates';
import type { Progress as Data } from '@/lib/types';
import { Body, Bone, BoneRows, Button, Field, Head, Loaded, Name, Note, Page, Row, Slab, Small, useAction } from '@/ui/kit';
import { Roll } from '@/ui/motion';
import { LoadBar } from '@/ui/plates';
import { Status } from '@/ui/status';
import { c, gap, gutter, type } from '@/ui/theme';

const NAMES: Record<string, [string, string]> = { bodyFat: ['Body fat', '%'], waist: ['Waist', ' cm'], restingHr: ['Resting heart rate', ' bpm'] };

export default function Progress() {
  const p = useLoad<Data>('/api/progress?range=3m', { keep: true }), { width, fontScale } = useWindowDimensions();
  const [kg, setKg] = useState(''), act = useAction(), value = Number(kg.replace(',', '.'));
  const save = () => act.run(async () => { p.setData(await post<Data>('/api/measurements', { date: plusDays(0), kind: 'weight', value })); setKg(''); });
  return (
    <Page refreshing={p.refreshing} onRefresh={() => { void p.refresh(); }}>
      <Head back title="Progress" />
      <Status updates={false} offline={p.offline && !!p.data} />
      <Loaded from={p} bones={<><Slab style={{ gap: gap.m }}><Bone w="30%" h={22} /><Bone w="56%" h={56} /><View style={{ height: 130 }} /></Slab><BoneRows rows={4} title /></>}>{d => { const stats = d.stats?.filter(x => x.latest != null) ?? []; return (
        <>
          <Slab title="Weight" right="3 months" style={{ gap: gap.m }}>
            {d.weight?.latest ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: gap.s }}>
                <Roll size={fitted(String(d.weight.latest), 64, (width - gutter * 2 - 60) / Math.max(1, fontScale))} color={c.text}>{d.weight.latest}</Roll><Name>kg</Name>
                {d.weight.delta ? <Body style={{ marginLeft: gap.s }}>{`${signed(d.weight.delta)} kg`}</Body> : null}
              </View>
            ) : <Body>No weight logged yet.</Body>}
            {(d.weight?.series.length ?? 0) > 1 ? <Line series={d.weight!.series} /> : null}
          </Slab>
          <Slab style={{ gap: gap.m }}>
            <Field label="Today's weight (kg)" value={kg} onChangeText={setKg} keyboardType="decimal-pad" maxLength={6} returnKeyType="done" onSubmitEditing={() => { if (value >= 20 && value <= 400) void save(); }} />
            {act.error ? <Note icon="offline">{act.error}</Note> : null}
            <Button kind="secondary" title="Save weight" busy={act.busy} disabled={!(value >= 20 && value <= 400)} onPress={save} />
          </Slab>
          {d.records?.length ? <Slab title="Best lifts" style={{ paddingBottom: 0 }}>{d.records.map((r, i) => (
            <View key={r.exercise} style={[s.lift, i > 0 && s.line]}>
              <View style={{ flex: 1, gap: 2 }}><Name>{plain(r.exercise)}</Name><Small>{r.gain ? `${signed(r.gain)} kg so far` : dayShort(`${r.date}T12:00:00Z`)}</Small></View>
              <LoadBar load={`${r.kg}`} scale={0.62} style={{ width: 74 }} />
              <Name style={{ fontSize: 22, lineHeight: 28, minWidth: 66, textAlign: 'right' }}>{r.kg}<Text style={type.small}> kg</Text></Name>
            </View>
          ))}</Slab> : null}
          {stats.length ? <Slab title="Measurements" style={{ paddingBottom: 0 }}>{stats.map((x, i) => { const [name, unit] = NAMES[x.kind] ?? [x.kind, '']; return <Row key={x.kind} first={!i} title={name} detail={x.delta ? `${signed(x.delta)}${unit}` : null} right={<Name>{`${x.latest}${unit}`}</Name>} />; })}</Slab> : null}
        </>
      ); }}</Loaded>
    </Page>
  );
}
/** Points sit at their real dates, so a gap in weighing in looks like one. */
function Line({ series }: { series: { date: string; value: number }[] }) {
  const [w, setW] = useState(0), h = 120, pad = 10;
  const t = series.map(s => Date.parse(s.date)), v = series.map(s => s.value), [t0, t1, lo, hi] = [Math.min(...t), Math.max(...t), Math.min(...v), Math.max(...v)];
  const at = series.map((_, i) => [pad + ((t[i] - t0) / (t1 - t0 || 1)) * (w - pad * 2), pad + (1 - (v[i] - lo) / (hi - lo || 1)) * (h - pad * 2)] as const), end = at.at(-1)!;
  return (
    <View onLayout={e => setW(e.nativeEvent.layout.width)} accessible accessibilityLabel={`From ${v[0]} kg to ${v.at(-1)} kg`}>
      {w ? <Svg width={w} height={h}><Path d={`M0 ${h - 1}H${w}`} stroke={c.border} strokeWidth={2} /><Path d={at.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')} stroke={c.silver} strokeWidth={4} fill="none" strokeLinejoin="round" /><Circle cx={end[0]} cy={end[1]} r={8} fill={c.silver} /><Circle cx={end[0]} cy={end[1]} r={2.5} fill={c.bg} /></Svg> : <View style={{ height: h }} />}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: gap.s }}><Text style={type.small}>{dayShort(`${series[0].date}T12:00:00Z`)}</Text><Text style={type.small}>{`${lo} to ${hi} kg`}</Text><Text style={type.small}>{dayShort(`${series.at(-1)!.date}T12:00:00Z`)}</Text></View>
    </View>
  );
}
const s = StyleSheet.create({
  lift: { flexDirection: 'row', alignItems: 'center', gap: gap.s, minHeight: 72, paddingVertical: gap.m },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
});
