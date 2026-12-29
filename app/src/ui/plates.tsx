import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as Shade, RadialGradient, Stop } from 'react-native-svg';
import { labelSize, loadDiscs, type Disc } from '@/lib/plates';
import { SlideOn, useOnce } from './motion';
import { c, corner, font } from './theme';

/** Cast metal, stop for stop as in server/site/cast.css. */
type Metal = { colors: readonly [string, string, ...string[]]; locations: readonly [number, number, ...number[]] };
const SHAFT: Metal = { colors: ['#1C1C1C', '#6F6F6F', '#F4F4F4', '#9B9B9B', '#4D4D4D', '#1F1F1F', '#3A3A3A'], locations: [0, 0.12, 0.27, 0.42, 0.64, 0.86, 1] };
const IRON: Metal = { colors: ['#0C0C0C', '#3D3D3D', '#A9A9A9', '#6A6A6A', '#3A3A3A', '#292929', '#1F1F1F', '#141414', '#303030', '#0A0A0A'], locations: [0, 0.03, 0.08, 0.12, 0.19, 0.34, 0.6, 0.84, 0.96, 1] };
const STEEL: Metal = { colors: ['#5B5B5B', '#CFCFCF', '#FFFFFF', '#E4E4E4', '#CCCCCC', '#B4B4B4', '#8A8A8A', '#4D4D4D'], locations: [0, 0.03, 0.09, 0.18, 0.45, 0.72, 0.92, 1] };
const COLLAR: Metal = { colors: ['#222222', '#8C8C8C', '#FAFAFA', '#A8A8A8', '#565656', '#242424', '#444444'], locations: [0, 0.1, 0.24, 0.42, 0.7, 0.92, 1] };
const EDGE: Record<'iron' | 'steel' | 'collar', Metal> = {
  iron: { colors: ['rgba(255,255,255,0.22)', 'rgba(255,255,255,0.05)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.55)'], locations: [0, 0.05, 0.12, 0.86, 1] },
  steel: { colors: ['rgba(255,255,255,0.75)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.35)'], locations: [0, 0.09, 0.86, 1] },
  collar: { colors: ['rgba(255,255,255,0.35)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.5)'], locations: [0, 0.14, 0.8, 1] },
};
const flat = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };

/** One plate seen from the side, its name read from the bottom up as on the website. */
export function Plate({ w, h, label, tone = 'iron' }: Omit<Disc, 'key'>) {
  const fs = label ? labelSize(label, h, w < 40 ? 14 : 15) : 0;
  return (
    <View style={{ width: w, height: h, borderRadius: Math.min(5, w / 3), overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      <LinearGradient {...(tone === 'steel' ? STEEL : IRON)} style={StyleSheet.absoluteFill} />
      <LinearGradient {...EDGE[tone]} {...flat} style={StyleSheet.absoluteFill} />
      {fs ? <Text allowFontScaling={false} numberOfLines={1} style={{ width: h, maxWidth: h, textAlign: 'center', transform: [{ rotate: '-90deg' }], fontFamily: font.name, fontSize: fs, lineHeight: Math.round(fs * 1.3), color: tone === 'steel' ? c.onChrome : c.text }}>{label}</Text> : null}
    </View>
  );
}
const Collar = ({ size }: { size: number }) => (
  <View style={{ width: Math.round(size * 0.4), height: size, borderRadius: corner, overflow: 'hidden' }}>
    <LinearGradient {...COLLAR} style={StyleSheet.absoluteFill} /><LinearGradient {...EDGE.collar} {...flat} style={StyleSheet.absoluteFill} />
  </View>
);

/**
 * A bar with whatever is on it. A plate added while it is on screen slides on; with `once` they all go on one after another the first time
 * it is seen after the app opens. Decoration unless given a `label`: the same thing is always beside it in words.
 */
export function Barbell({ plates, height, shaft = 12, collar = 44, start = 0, locked = false, once, label, style }: {
  plates: Disc[]; height: number; shaft?: number; collar?: number; /** Bare bar before the collar. */ start?: number; /** The outer collar: everything is on. */ locked?: boolean; once?: string; label?: string; style?: StyleProp<ViewStyle>;
}) {
  const loading = useOnce(once ?? null), before = useRef<Set<string> | null>(null), had = before.current;
  useEffect(() => { before.current = new Set(plates.map(p => p.key)); });
  return (
    <View accessible={!!label} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label} accessibilityElementsHidden={!label} importantForAccessibility={label ? 'yes' : 'no-hide-descendants'} style={[{ height, justifyContent: 'center', overflow: 'hidden' }, style]}>
      <LinearGradient {...SHAFT} style={{ position: 'absolute', left: 0, right: 0, height: shaft }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, paddingLeft: start }}>
        {collar ? <Collar size={collar} /> : null}
        {plates.map((p, i) => <SlideOn key={p.key} on={had ? !had.has(p.key) : loading} delay={had ? 0 : 120 + i * 80}><Plate {...p} /></SlideOn>)}
        {locked && plates.length ? <SlideOn on={!!had || loading} delay={had ? 160 : 160 + plates.length * 80}><Collar size={Math.round(collar * 1.25)} /></SlideOn> : null}
      </View>
    </View>
  );
}
/** A set's load as what goes on one side of the bar ("60 kg", "2×20 kg"); a bare bar for "BW". */
export const LoadBar = ({ load, scale = 1, style }: { load: string | null | undefined; scale?: number; style?: StyleProp<ViewStyle> }) =>
  <Barbell plates={loadDiscs(load, scale)} height={Math.round(64 * scale)} shaft={Math.round(8 * scale)} collar={Math.round(22 * scale)} start={Math.round(10 * scale)} style={style} />;

const GLYPH = [[7, 28], [7, 22], [7, 16], [5, 11], [5, 11]];
/** A plan's sign beside its name: a bar with 0 to 5 plates, by how much the plan holds (`plan.plates`). As in the studio. */
export const PlanGlyph = ({ plates, color = c.text }: { plates: number; color?: string }) => (
  <View style={[s.glyph, plates > 4 && { paddingLeft: 3 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <View style={[s.shaft, { backgroundColor: color, opacity: 0.6 }]} />
    {GLYPH.slice(0, plates).map(([w, h], i) => <View key={i} style={{ width: w, height: h, borderRadius: 1, backgroundColor: color }} />)}
  </View>
);
/** The plate itself, face on: behind the way in, and where a photo of JK would be when there is none. */
export const BigPlate = ({ size, style }: { size: number; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ width: size, height: size }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Svg width={size} height={size} viewBox="-500 -500 1000 1000">
      <Defs>
        <RadialGradient id="face" cx="38%" cy="26%" r="78%"><Stop offset="0" stopColor="#343434" /><Stop offset="0.5" stopColor="#1C1C1C" /><Stop offset="1" stopColor="#0E0E0E" /></RadialGradient>
        <Shade id="rim" x1="0.2" y1="0" x2="0.75" y2="1"><Stop offset="0" stopColor="#A6A6A6" /><Stop offset="0.25" stopColor="#4A4A4A" /><Stop offset="0.6" stopColor="#1A1A1A" /><Stop offset="1" stopColor="#3A3A3A" /></Shade>
        <Shade id="hub" x1="0.2" y1="0" x2="0.8" y2="1"><Stop offset="0" stopColor="#F4F4F4" /><Stop offset="0.45" stopColor="#8A8A8A" /><Stop offset="0.7" stopColor="#D0D0D0" /><Stop offset="1" stopColor="#5A5A5A" /></Shade>
      </Defs>
      <Circle r={492} fill="url(#face)" />
      <Circle r={470} stroke="url(#rim)" strokeWidth={44} fill="none" />
      {[436, 226, 156].map(r => <Circle key={r} r={r} stroke="#000000" strokeOpacity={0.55} strokeWidth={5} fill="none" />)}
      {[431, 221, 151].map(r => <Circle key={r} r={r} stroke="#FFFFFF" strokeOpacity={0.09} strokeWidth={3} fill="none" />)}
      <Circle r={78} stroke="url(#hub)" strokeWidth={42} fill={c.bg} />
    </Svg>
  </View>
);
const s = StyleSheet.create({
  glyph: { width: 42, height: 28, flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 7 },
  shaft: { position: 'absolute', left: 0, right: 0, height: 3 },
});
