import { useState } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { post } from '@/lib/api';
import { dayShort, plusDays, signed } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Progress as Data } from '@/lib/types';
import { Bar, Body, Button, Card, Field, Label, Loaded, Note, Page, Row, Serif, Small, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap, type } from '@/ui/theme';

const NAMES: Record<string, [string, string]> = { bodyFat: ['Body fat', '%'], waist: ['Waist', ' cm'], restingHr: ['Resting heart rate', ' bpm'] };

export default function Progress() {
  const p = useLoad<Data>('/api/progress?range=3m', { keep: true });
  const [kg, setKg] = useState(''), act = useAction(), value = Number(kg.replace(',', '.'));
  const save = () => act.run(async () => { p.setData(await post<Data>('/api/measurements', { date: plusDays(0), kind: 'weight', value })); setKg(''); });
  return (
    <Page refreshing={p.refreshing} onRefresh={() => { void p.refresh(); }}>
      <Bar title="Progress" />
      <Status updates={false} offline={p.offline && !!p.data} />
      <Loaded from={p}>{d => (
        <>
          <Card style={{ gap: gap.m }}>
            <Label>Weight · 3 months</Label>
            {d.weight?.latest ? <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: gap.s }}><Serif size={32}>{`${d.weight.latest} kg`}</Serif>{d.weight.delta ? <Small>{`${signed(d.weight.delta)} kg`}</Small> : null}</View> : <Body>No weight logged yet.</Body>}
            {(d.weight?.series.length ?? 0) > 1 ? <Line series={d.weight!.series} /> : null}
            <Field label="Today's weight (kg)" value={kg} onChangeText={setKg} keyboardType="decimal-pad" maxLength={6} />
            {act.error ? <Note icon="offline">{act.error}</Note> : null}
            <Button kind="secondary" title="Save weight" busy={act.busy} disabled={!(value >= 20 && value <= 400)} onPress={save} />
          </Card>
          {d.records?.length ? <View style={{ gap: gap.m }}><Label>Best lifts</Label><Card style={{ paddingVertical: 0 }}>{d.records.map((r, i) => <Row key={r.exercise} first={!i} title={r.exercise} detail={r.gain ? `${signed(r.gain)} kg since you started` : dayShort(`${r.date}T12:00:00Z`)} value={`${r.kg} kg`} />)}</Card></View> : null}
          {d.stats?.length ? <View style={{ gap: gap.m }}><Label>Measurements</Label><Card style={{ paddingVertical: 0 }}>{d.stats.map((x, i) => { const [name, unit] = NAMES[x.kind] ?? [x.kind, '']; return <Row key={x.kind} first={!i} title={name} detail={x.delta ? `${signed(x.delta)}${unit}` : null} value={`${x.latest}${unit}`} />; })}</Card></View> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
/** Points sit at their real dates, so a gap in weighing in looks like one. */
function Line({ series }: { series: { date: string; value: number }[] }) {
  const [w, setW] = useState(0), h = 120, pad = 8;
  const t = series.map(s => Date.parse(s.date)), v = series.map(s => s.value), [t0, t1, lo, hi] = [Math.min(...t), Math.max(...t), Math.min(...v), Math.max(...v)];
  const at = series.map((_, i) => [pad + ((t[i] - t0) / (t1 - t0 || 1)) * (w - pad * 2), pad + (1 - (v[i] - lo) / (hi - lo || 1)) * (h - pad * 2)] as const), end = at.at(-1)!;
  return (
    <View onLayout={e => setW(e.nativeEvent.layout.width)} accessible accessibilityLabel={`From ${v[0]} kg to ${v.at(-1)} kg`}>
      {w ? <Svg width={w} height={h}><Path d={at.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')} stroke={c.silver} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" /><Circle cx={end[0]} cy={end[1]} r={4} fill={c.silver} /></Svg> : <View style={{ height: h }} />}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={type.small}>{dayShort(`${series[0].date}T12:00:00Z`)}</Text><Text style={type.small}>{`${lo} to ${hi} kg`}</Text><Text style={type.small}>{dayShort(`${series.at(-1)!.date}T12:00:00Z`)}</Text></View>
    </View>
  );
}
