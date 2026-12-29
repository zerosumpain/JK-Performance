import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View, type ScrollViewInstance, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import { API_URL, authHeaders, MEMBERS_ONLY } from '@/lib/api';
import { useBack } from '@/lib/in-view';
import { fitted } from '@/lib/plates';
import { useMe } from '@/lib/session';
import { PATHS } from './icon-paths';
import { Mark } from './mark';
import { EASE, Land, Press } from './motion';
import { Barbell } from './plates';
import { c, corner, font, gap, GROW, gutter, seam, type } from './theme';

export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color?: string }) {
  const tone = useTone();
  return <Svg width={size} height={size} viewBox="0 -960 960 960" accessible={false}><Path d={PATHS[name]} fill={color ?? tone.text} /></Svg>;
}

// MARK: - What things stand on

const IRON = { steel: false, text: c.text, second: c.second, third: c.third, line: c.hairline, fill: c.control, slab: c.surface };
const STEEL: typeof IRON = { steel: true, text: c.onChrome, second: '#2B2B2B', third: '#3A3A3A', line: '#B4B4B4', fill: '#BFBFBF', slab: c.silver };
const Tone = createContext(IRON);
/** The colours to use here. Words, rows and buttons inside a steel slab turn to ink by themselves. */
export const useTone = () => useContext(Tone);

/**
 * An area of a page, from edge to edge. `steel` is for the one thing to do on a screen: one a screen, no more. Its main button is ink.
 * With `onPress` the whole of it is one button (give it a `label`).
 */
export function Slab({ children, title, right, tone = 'iron', onPress, label, style }: { children?: ReactNode; title?: string; right?: ReactNode; tone?: 'iron' | 'raised' | 'steel'; onPress?: () => void; label?: string; style?: StyleProp<ViewStyle> }) {
  const on = tone === 'steel' ? STEEL : IRON, look = [s.slab, { backgroundColor: tone === 'raised' ? c.raised : on.slab }, style];
  const inside = <Tone.Provider value={on}>{title ? <Area right={right}>{title}</Area> : null}{children}</Tone.Provider>;
  return onPress ? <Press onPress={onPress} label={label} style={look}>{inside}</Press> : <View style={look}>{inside}</View>;
}

// MARK: - Words

/** The heavy lettering: page titles, a workout's name, what matters most. It gets smaller until its longest word fits. `land`: it lands, once, as the app opens; only on the page the app opens on. */
export function Title({ children, size = 44, land = false, heading = true, room, color, style }: { children: string; size?: number; land?: boolean; heading?: boolean; /** How wide it may be, when that isn't the page. */ room?: number; color?: string; style?: StyleProp<TextStyle> }) {
  const tone = useTone(), { width, fontScale } = useWindowDimensions(), grow = Math.min(GROW, Math.max(1, fontScale));
  const fs = fitted(children, size, (room ?? width - gutter * 2) / grow);
  const words = <Text accessibilityRole={heading ? 'header' : undefined} maxFontSizeMultiplier={GROW} style={[{ fontFamily: font.poster, fontSize: fs, lineHeight: Math.round(fs * (fs > 34 ? 1.02 : 1.12)), color: color ?? tone.text }, style]}>{children}</Text>;
  return land ? <Land once={`title:${children}`}>{words}</Land> : words;
}
/** The heading of an area, with a word or a button at its right. */
export function Area({ children, right }: { children: string; right?: ReactNode }) {
  const tone = useTone();
  return (
    <View style={s.area}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={GROW} style={[type.area, { flex: 1, color: tone.text }]}>{children}</Text>
      {typeof right === 'string' ? <Text style={[type.small, { color: tone.second }]}>{right}</Text> : right}
    </View>
  );
}
type Words = { children: ReactNode; style?: StyleProp<TextStyle>; lines?: number; select?: boolean };
const words = (look: TextStyle, shade: 'text' | 'second' | 'third') => function Say({ children, style, lines, select }: Words) {
  const tone = useTone();
  return <Text style={[look, { color: tone[shade] }, style]} numberOfLines={lines} selectable={select}>{children}</Text>;
};
/** A person, an exercise, a plan: the first line of a row. */
export const Name = words(type.name, 'text');
export const Strong = words(type.strong, 'text');
export const Body = words(type.body, 'second');
/** What JK wrote, and anything else to be read rather than glanced at. */
export const Read = words(type.body, 'text');
export const Small = words(type.small, 'third');
/** A state in a word with its dot, never colour alone. */
export const Pill = ({ children, tone = 'good' }: { children: string; tone?: 'good' | 'attention' | 'urgent' }) => (
  <View style={[s.pill, { backgroundColor: `${c[tone]}26` }]}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c[tone] }} /><Text style={[type.tiny, { color: c[tone] }]}>{children}</Text></View>
);

// MARK: - The page

/**
 * A scrolling page with room for the notch, the keyboard and pull-to-refresh. When `news` changes to something, it scrolls up to show it.
 * Its children are a Head and then Slabs, touching.
 */
export function Page({ children, refreshing, onRefresh, footer, top = true, news }: { news?: string | null; children: ReactNode; refreshing?: boolean; onRefresh?: () => void; footer?: ReactNode; top?: boolean }) {
  const inset = useSafeAreaInsets(), scroll = useRef<ScrollViewInstance>(null);
  // Clear of the phone's own bar at the foot. On a tab, the tab bar already is.
  const foot = useContext(BottomTabBarHeightContext) === undefined ? inset.bottom : 0;
  useEffect(() => { if (news) scroll.current?.scrollTo({ y: 0, animated: true }); }, [news]);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="padding">
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={[{ paddingTop: top ? inset.top : 0, paddingBottom: top && !footer ? foot : 0 }, s.page]}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.silver} colors={[c.onChrome]} progressViewOffset={top ? inset.top : 0} /> : undefined}
      >{children}</ScrollView>
      {/* What scrolls goes behind the clock, not through it. */}
      {top ? <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: inset.top, backgroundColor: c.bg }} /> : null}
      {footer ? <View style={[s.footer, { paddingBottom: Math.max(foot + gap.xs, gap.m) }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}
const goBack = () => (router.canGoBack() ? router.back() : router.replace('/today'));
/**
 * The top of every page: the logo (or the way back), what can be pressed at the right, then the title and a line under it.
 * `back`: true goes back; a function does something else first. `close`: the same with a cross, for something that came up from below.
 */
export function Head({ title, line, back, close = false, right, size = 48, children }: { title?: string; line?: string | null; back?: boolean | (() => void); close?: boolean; right?: ReactNode; size?: number; children?: ReactNode }) {
  useBack(typeof back === 'function' ? back : null);
  return (
    <View style={s.head}>
      <View style={s.headTop}>
        {back || close ? <View style={{ marginLeft: -14 }}><IconButton name={close ? 'close' : 'back'} label={close ? 'Close' : 'Back'} onPress={typeof back === 'function' ? back : goBack} /></View> : <Mark />}
        <View style={{ flex: 1 }} />{right}
      </View>
      {title ? <Title size={size}>{title}</Title> : null}
      {line ? <Body>{line}</Body> : null}
      {children}
    </View>
  );
}
export const IconButton = ({ name, label, onPress, dot, disabled }: { name: IconName; label: string; onPress: () => void; dot?: boolean; disabled?: boolean }) => (
  <Press onPress={onPress} label={label} disabled={disabled} hitSlop={4} style={[s.icon, disabled && { opacity: 0.4 }]}>
    <Icon name={name} />
    {dot ? <View style={s.dot} /> : null}
  </Press>
);

// MARK: - Rows and controls

/** One line in a list: words on the left, an answer or an arrow on the right. */
export function Row({ title, detail, value, onPress, left, right, first, danger, label }: { title: string; detail?: string | null; value?: string | null; onPress?: () => void; left?: ReactNode; right?: ReactNode; first?: boolean; danger?: boolean; label?: string }) {
  const tone = useTone();
  const body = (
    <>
      {left}
      <View style={{ flex: 1, gap: 2 }}><Name style={danger && { color: tone.second }}>{title}</Name>{detail ? <Small>{detail}</Small> : null}</View>
      {value ? <Body>{value}</Body> : null}
      {right ?? (onPress ? <Icon name="next" size={20} color={tone.third} /> : null)}
    </>
  );
  const look = [s.row, !first && { borderTopWidth: 1, borderTopColor: tone.line }];
  return onPress ? <Press onPress={onPress} label={label} style={look}>{body}</Press> : <View style={look}>{body}</View>;
}
// Android's thumb stands past its track, so a black one is lost on the slab.
const DROID = Platform.OS === 'android';
export const Toggle = ({ title, detail, value, onChange, first, disabled }: { title: string; detail?: string; value: boolean; onChange: (v: boolean) => void; first?: boolean; disabled?: boolean }) => (
  <Row title={title} detail={detail} first={first} right={<Switch accessibilityLabel={title} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: DROID ? c.third : c.silver, false: c.control }} thumbColor={value ? (DROID ? c.silver : c.onChrome) : c.third} {...(Platform.OS === 'web' ? { activeThumbColor: c.onChrome } : null)} ios_backgroundColor={c.control} />} />
);
/** `primary` is chrome (ink on a steel slab): one a screen. `small` stands in a row. */
export function Button({ title, onPress, kind = 'primary', busy = false, disabled = false, arrow = false, small = false }: { title: string; onPress: () => void | Promise<unknown>; kind?: 'primary' | 'secondary' | 'quiet'; busy?: boolean; disabled?: boolean; arrow?: boolean; small?: boolean }) {
  const tone = useTone(), off = disabled || busy, chrome = kind === 'primary' && !tone.steel;
  const ink = kind === 'primary' ? (tone.steel ? c.text : c.onChrome) : tone.text, fill = chrome ? undefined : kind === 'primary' ? c.onChrome : kind === 'secondary' ? tone.fill : 'transparent';
  return (
    <Press onPress={() => { void onPress(); }} disabled={off} label={title} state={{ busy }} style={[s.button, small && s.small, { backgroundColor: fill }]}>
      {/* 170deg over a wide button, as the website's: it starts and ends outside it. */}
      {chrome ? <LinearGradient colors={c.chrome} locations={[0, 0.55, 1]} start={{ x: 0.47, y: -0.52 }} end={{ x: 0.53, y: 1.52 }} style={StyleSheet.absoluteFill} /> : null}
      {busy ? <ActivityIndicator color={ink} /> : <><Text style={[type.name, { fontSize: small ? 16 : 17, lineHeight: 22, color: ink, textAlign: 'center', flexShrink: 1 }]}>{title}</Text>{arrow ? <View><Icon name="east" size={20} color={ink} /></View> : null}</>}
      {disabled ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tone.slab, opacity: 0.5 }]} pointerEvents="none" /> : null}
    </Press>
  );
}
export function Field({ label, style, ...p }: TextInputProps & { label: string }) {
  const [on, setOn] = useState(false), tone = useTone();
  return (
    <View style={{ gap: gap.s }}>
      <Text style={[type.strong, { fontSize: 15, lineHeight: 21, color: tone.second }]}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={c.third} selectionColor={c.silver} keyboardAppearance="dark" {...p}
        onFocus={e => { setOn(true); p.onFocus?.(e); }} onBlur={e => { setOn(false); p.onBlur?.(e); }}
        style={[s.field, { borderBottomColor: on ? c.silver : c.trackStrong }, p.multiline && { minHeight: 110, textAlignVertical: 'top', paddingTop: gap.l }, style]} />
    </View>
  );
}

// MARK: - Pictures of how much is done

/** A plate's place on the rack. Done: a plate with a tick slides into it, steel on iron and iron on steel. */
export function Check({ done, size = 40 }: { done: boolean; size?: number }) {
  const still = useReducedMotion(), t = useSharedValue(done ? 1 : 0), was = useRef(done), tone = useTone();
  useEffect(() => {
    if (was.current === done) return;
    was.current = done;
    if (done) { t.value = 0; t.value = withTiming(1, { duration: still ? 0 : 380, easing: EASE.land }); } else t.value = withTiming(0, { duration: still ? 0 : 140, easing: EASE.press });
  }, [done, still, t]);
  const plate = useAnimatedStyle(() => ({ opacity: Math.min(1, t.value * 2.5), transform: [{ translateX: (1 - t.value) * size * 0.8 }, { rotate: `${(1 - t.value) * 90}deg` }] }));
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tone.steel ? tone.fill : c.control, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.2, height: size * 0.2, borderRadius: size, backgroundColor: tone.slab }} />
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, plate]}>
        {tone.steel ? <View style={[StyleSheet.absoluteFill, { backgroundColor: c.onChrome }]} /> : <LinearGradient colors={c.chrome} locations={[0, 0.55, 1]} start={{ x: 0.3, y: 0 }} end={{ x: 0.7, y: 1 }} style={StyleSheet.absoluteFill} />}
        <View><Svg width={size * 0.55} height={size * 0.55} viewBox="0 0 20 20"><Path d="M3 10.5l4.6 4.7L17 5.4" stroke={tone.steel ? c.text : c.onChrome} strokeWidth={3} fill="none" /></Svg></View>
      </Animated.View>
    </View>
  );
}
/** How far along something is: a disc that fills round its rim, ticked when done. */
export function Ring({ progress, done = false, size = 44, children }: { progress: number; done?: boolean; size?: number; children?: ReactNode }) {
  const r = size / 2 - 2, len = 2 * Math.PI * r, p = Math.min(1, Math.max(0, progress));
  if (done) return <Check done size={size} />;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.control} strokeWidth={4} fill="none" />
        {p > 0 ? <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.silver} strokeWidth={4} fill="none" strokeDasharray={`${len * p} ${len}`} /> : null}
      </Svg>
      {children}
    </View>
  );
}
/** Steps done out of all of them. */
export function Bars({ total, done }: { total: number; done: number }) {
  const tone = useTone();
  return <View style={{ flexDirection: 'row', gap: 3 }}>{Array.from({ length: total }, (_, i) => <View key={i} style={{ flex: 1, height: 6, borderRadius: 1, backgroundColor: i < done ? tone.text : tone.steel ? '#A8A8A8' : c.border }} />)}</View>;
}
/** A picture from the server, which only gives these to signed-in people. */
export const Picture = ({ url, style, label, from = 0 }: { url: string; style?: StyleProp<ViewStyle>; label?: string; /** What is cut off: all of it from the bottom (0), or this much of it (%) from the top. */ from?: number }) => (
  <View style={[{ overflow: 'hidden' }, style]}><Image source={{ uri: API_URL + url, headers: authHeaders() }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition={{ top: `${from}%`, left: '50%' }} cachePolicy="disk" accessible={!!label} accessibilityLabel={label} /></View>
);
/** Someone's picture, or their initials on a plate. Round, because it is one. */
export function Avatar({ name, url, size = 46 }: { name: string; url?: string | null; size?: number }) {
  const initials = name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <LinearGradient colors={['#4A4A4A', '#262626', '#1A1A1A', '#383838']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />
      <Text allowFontScaling={false} style={{ color: c.text, fontSize: size * 0.34, fontFamily: font.name }}>{initials}</Text>
      {url ? <Picture url={url} style={StyleSheet.absoluteFill} /> : null}
    </View>
  );
}

// MARK: - Waiting, empty, wrong

/** Where something will be, with one light passing over all of it. Only seen after a real wait: until then the space is simply empty, so a quick answer is one clean cut. */
const WAIT = 600;
export function Bones({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const still = useReducedMotion(), { width } = useWindowDimensions(), t = useSharedValue(0), seen = useSharedValue(0);
  useEffect(() => { seen.value = withDelay(WAIT, withTiming(1, { duration: 1 })); if (!still) t.value = withDelay(WAIT, withRepeat(withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.quad) }), -1)); }, [seen, t, still]);
  const there = useAnimatedStyle(() => ({ opacity: seen.value })), pass = useAnimatedStyle(() => ({ transform: [{ translateX: (t.value * 2 - 1) * width }] }));
  return (
    <Animated.View style={[{ overflow: 'hidden', gap: seam }, style, there]} accessible accessibilityRole="progressbar" accessibilityLabel="Loading">
      {children}
      {still ? null : <Animated.View style={[StyleSheet.absoluteFill, pass]} pointerEvents="none"><LinearGradient colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.07)', 'rgba(255,255,255,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} /></Animated.View>}
    </Animated.View>
  );
}
/** One bone: a line of words, a button, a figure. */
export function Bone({ w = '60%', h = 14, round = false, style }: { w?: number | `${number}%`; h?: number; round?: boolean; style?: StyleProp<ViewStyle> }) {
  const tone = useTone();
  return <View style={[{ width: w, height: h, borderRadius: round ? h : 3, backgroundColor: tone.steel ? tone.fill : c.control }, style]} />;
}
/** The bones of a list: a heading, and rows with or without something at the left of them. */
export const BoneRows = ({ rows = 4, title = false, left = false }: { rows?: number; title?: boolean; left?: boolean }) => (
  <Slab>
    {title ? <Bone w="38%" h={22} style={{ marginBottom: gap.s }} /> : null}
    {Array.from({ length: rows }, (_, i) => (
      <View key={i} style={[s.row, i > 0 && { borderTopWidth: 1, borderTopColor: c.hairline }]}>{left ? <Bone w={40} h={40} round /> : null}<View style={{ flex: 1, gap: gap.s }}><Bone w={i % 2 ? '46%' : '58%'} h={16} /><Bone w={i % 2 ? '64%' : '38%'} h={12} /></View></View>
    ))}
  </Slab>
);
/** Nothing here yet: a bare bar, a plain sentence, and the button that changes it. */
export const Empty = ({ title, children, action, onPress }: { title: string; children?: string; action?: string; onPress?: () => void }) => (
  <Slab style={{ gap: gap.m, paddingBottom: gap.xl }}>
    <Barbell plates={[]} height={56} style={{ marginHorizontal: -gutter }} start={gutter} />
    <Title size={30}>{title}</Title>
    {children ? <Body>{children}</Body> : null}
    {action && onPress ? <View style={{ paddingTop: gap.s }}><Button kind="secondary" title={action} onPress={onPress} /></View> : null}
  </Slab>
);
/** Something didn't load, or isn't part of this membership. */
export const Problem = ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
  <Slab style={{ gap: gap.l }}><Read>{message}</Read>{message === MEMBERS_ONLY ? <Button title="See plans and prices" onPress={() => router.push('/billing')} /> : onRetry ? <Button kind="secondary" title="Try again" onPress={onRetry} /> : null}</Slab>
);
/** A part of the app that the person's plan doesn't include. */
export function NotYet({ what }: { what: string }) {
  const plan = useMe()?.membership?.plan, member = !!plan && plan !== 'none';
  return <Slab style={{ gap: gap.l }}><Read>{member ? `Your plan doesn't include ${what}.` : `${what[0].toUpperCase()}${what.slice(1)} is part of a membership.`}</Read><Button kind="secondary" title={member ? 'See what the other plans have' : 'See plans and prices'} onPress={() => router.push('/billing')} /></Slab>;
}
/** A line that says something just happened, or needs knowing. */
export function Note({ icon, children, action, onPress }: { icon: IconName; children: string; action?: string; onPress?: () => void }) {
  const tone = useTone();
  return (
    <View style={[s.note, { backgroundColor: tone.steel ? tone.fill : c.raised }]} accessibilityLiveRegion="polite">
      <Icon name={icon} size={20} />
      <Text style={[type.small, { flex: 1, color: tone.text }]}>{children}</Text>
      {action ? <Press onPress={onPress} label={action} hitSlop={8} style={{ minHeight: 48, justifyContent: 'center' }}><Text style={[type.strong, { color: tone.text, textDecorationLine: 'underline' }]}>{action}</Text></Press> : null}
    </View>
  );
}
export const Loading = () => <Bones><BoneRows /></Bones>;
/** Loading, failed or ready, the same everywhere. `bones`: what the page will look like (inside a Bones); a plain list if left out. */
export function Loaded<T>({ from, bones, children }: { from: { data: T | null; error: string | null; reload: () => Promise<void> }; bones?: ReactNode; children: (data: T) => ReactNode }) {
  if (from.data !== null) return <>{children(from.data)}</>;
  return from.error ? <Problem message={from.error} onRetry={() => { void from.reload(); }} /> : bones ? <Bones>{bones}</Bones> : <Loading />;
}

// MARK: - Doing things

export const tick = () => { if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); };
/** Runs one action at a time and keeps its error. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true); setError(null);
    try { await fn(); return true; } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Try again.'); return false; } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}
export function useNow(every = 1000, on = true) {
  const [now, set] = useState(() => Date.now());
  useEffect(() => { if (!on) return; const t = setInterval(() => set(Date.now()), every); return () => clearInterval(t); }, [every, on]);
  return now;
}

const s = StyleSheet.create({
  page: { gap: seam, flexGrow: 1 },
  footer: { paddingHorizontal: gutter, paddingTop: gap.m, gap: gap.s, backgroundColor: c.surface },
  head: { paddingHorizontal: gutter, paddingBottom: gap.l, gap: gap.xs },
  headTop: { flexDirection: 'row', alignItems: 'center', minHeight: 56, marginRight: -12 },
  icon: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: c.silver },
  slab: { borderRadius: corner, paddingHorizontal: gutter, paddingVertical: gutter, overflow: 'hidden' },
  area: { flexDirection: 'row', alignItems: 'center', gap: gap.m, marginBottom: gap.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 64, paddingVertical: gap.m },
  button: { minHeight: 56, borderRadius: corner, paddingHorizontal: gap.l, paddingVertical: gap.m, flexDirection: 'row', gap: gap.s, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  small: { minHeight: 48, paddingVertical: gap.s },
  field: { minHeight: 58, borderTopLeftRadius: corner, borderTopRightRadius: corner, borderBottomWidth: 2, backgroundColor: c.control, color: c.text, fontFamily: font.body, fontSize: 18, paddingHorizontal: gap.l, paddingVertical: gap.m },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 3, paddingHorizontal: gap.s, paddingVertical: 4 },
  note: { flexDirection: 'row', alignItems: 'center', gap: gap.m, borderRadius: corner, paddingHorizontal: gutter, paddingVertical: gap.m, minHeight: 56 },
});
