import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View, type ScrollViewInstance, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { API_URL, authHeaders, MEMBERS_ONLY } from '@/lib/api';
import { PATHS } from './icon-paths';
import { c, gap, gutter, SERIF, SERIF_ITALIC, type } from './theme';

export type IconName = keyof typeof PATHS;
export const Icon = ({ name, size = 22, color = c.text }: { name: IconName; size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 -960 960 960" accessible={false}><Path d={PATHS[name]} fill={color} /></Svg>
);

/** JK's serif. *Stars* mark the italic word. */
export function Serif({ children, size = 30, style, heading = false }: { children: string; size?: number; style?: StyleProp<TextStyle>; heading?: boolean }) {
  return (
    <Text accessibilityRole={heading ? 'header' : undefined} style={[{ fontFamily: SERIF, fontSize: size, lineHeight: Math.round(size * 1.24), color: c.text }, style]}>
      {children.split('*').map((part, i) => (i % 2 ? <Text key={i} style={{ fontFamily: SERIF_ITALIC }}>{part}</Text> : part))}
    </Text>
  );
}
export const Label = ({ children }: { children: ReactNode }) => <Text style={type.label}>{children}</Text>;
export const Body = ({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) => <Text style={[type.second, style]}>{children}</Text>;
export const Small = ({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) => <Text style={[type.small, style]}>{children}</Text>;

/** A scrolling page with room for the notch, the keyboard and pull-to-refresh. When `news` changes to something, it scrolls up to show it. */
export function Page({ children, refreshing, onRefresh, footer, top = true, news }: { news?: string | null; children: ReactNode; refreshing?: boolean; onRefresh?: () => void; footer?: ReactNode; top?: boolean }) {
  const inset = useSafeAreaInsets(), scroll = useRef<ScrollViewInstance>(null);
  useEffect(() => { if (news) scroll.current?.scrollTo({ y: 0, animated: true }); }, [news]);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll}
        keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: (top ? inset.top : 0) + gap.l, paddingHorizontal: gutter, paddingBottom: gap.xxl, gap: gap.xl }}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.silver} colors={[c.onChrome]} /> : undefined}
      >{children}</ScrollView>
      {footer ? <View style={{ paddingHorizontal: gutter, paddingTop: gap.m, paddingBottom: Math.max(inset.bottom, gap.l) }}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}
/** The bar on pushed screens and sheets. */
export function Bar({ title, close = false, right, onBack }: { title?: string; close?: boolean; right?: ReactNode; onBack?: () => void }) {
  return (
    <View style={s.bar}>
      <IconButton name={close ? 'close' : 'back'} label={close ? 'Close' : 'Back'} onPress={() => (onBack ? onBack() : router.canGoBack() ? router.back() : router.replace('/today'))} />
      <Text style={[type.strong, { flex: 1, textAlign: 'center' }]} numberOfLines={1} accessibilityRole="header">{title}</Text>
      <View style={{ minWidth: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}
export const IconButton = ({ name, label, onPress, dot }: { name: IconName; label: string; onPress: () => void; dot?: boolean }) => (
  <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={({ pressed }) => [s.icon, pressed && s.pressed]}>
    <Icon name={name} />
    {dot ? <View style={s.dot} /> : null}
  </Pressable>
);

export function Card({ children, onPress, label, style }: { children: ReactNode; onPress?: () => void; label?: string; style?: StyleProp<ViewStyle> }) {
  if (!onPress) return <View style={[s.card, style]}>{children}</View>;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.card, style, pressed && { backgroundColor: c.raised }]}>{children}</Pressable>;
}
/** One line in a list: words on the left, an answer or an arrow on the right. */
export function Row({ title, detail, value, onPress, right, first, danger }: { title: string; detail?: string | null; value?: string | null; onPress?: () => void; right?: ReactNode; first?: boolean; danger?: boolean }) {
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}><Text style={[type.body, danger && { color: c.second }]}>{title}</Text>{detail ? <Text style={type.small}>{detail}</Text> : null}</View>
      {value ? <Text style={type.second}>{value}</Text> : null}
      {right ?? (onPress ? <Icon name="next" size={20} color={c.third} /> : null)}
    </>
  );
  const style = [s.row, !first && s.rowLine];
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [style, pressed && { opacity: 0.6 }]}>{body}</Pressable> : <View style={style}>{body}</View>;
}
export const Toggle = ({ title, detail, value, onChange, first, disabled }: { title: string; detail?: string; value: boolean; onChange: (v: boolean) => void; first?: boolean; disabled?: boolean }) => (
  <Row title={title} detail={detail} first={first} right={<Switch accessibilityLabel={title} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: c.trackStrong, false: c.hairline }} thumbColor={c.silver} ios_backgroundColor={c.hairline} />} />
);

export function Button({ title, onPress, kind = 'primary', busy = false, disabled = false, arrow = false }: { title: string; onPress: () => void | Promise<unknown>; kind?: 'primary' | 'secondary' | 'quiet'; busy?: boolean; disabled?: boolean; arrow?: boolean }) {
  const off = disabled || busy, ink = kind === 'primary' ? c.onChrome : kind === 'quiet' ? c.second : c.text;
  const inside = busy ? <ActivityIndicator color={ink} /> : <><Text style={[type.strong, { color: ink }]}>{title}</Text>{arrow ? <Icon name="east" size={18} color={ink} /> : null}</>;
  return (
    <Pressable onPress={() => { void onPress(); }} disabled={off} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [{ opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }]}>
      {kind === 'primary'
        ? <LinearGradient colors={c.chrome} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.button}>{inside}</LinearGradient>
        : <View style={[s.button, kind === 'secondary' && { borderWidth: 1, borderColor: c.border }]}>{inside}</View>}
    </Pressable>
  );
}
export const Field = ({ label, style, ...p }: TextInputProps & { label: string }) => (
  <View style={{ gap: gap.s }}>
    <Text style={type.small}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={c.third} selectionColor={c.silver} keyboardAppearance="dark" {...p}
      style={[s.field, p.multiline && { minHeight: 96, textAlignVertical: 'top', paddingTop: gap.m }, style]} />
  </View>
);

/** A quiet circle that fills; a tick when done. */
export function Ring({ progress, done = false, size = 44, children }: { progress: number; done?: boolean; size?: number; children?: ReactNode }) {
  const r = size / 2 - 1.5, len = 2 * Math.PI * r, p = done ? 1 : Math.min(1, Math.max(0, progress));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.track} strokeWidth={2} fill="none" />
        {p > 0 ? <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.silver} strokeWidth={2} fill="none" strokeLinecap="round" strokeDasharray={`${len * p} ${len}`} /> : null}
      </Svg>
      {done ? <Icon name="check" size={size * 0.45} color={c.silver} /> : children}
    </View>
  );
}
export const Bars = ({ total, done }: { total: number; done: number }) => (
  <View style={{ flexDirection: 'row', gap: 4 }}>{Array.from({ length: total }, (_, i) => <View key={i} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: i < done ? c.silver : c.track }} />)}</View>
);

/** JK's picture (the server only gives it to signed-in people), or initials. */
export function Avatar({ name, url, size = 40 }: { name: string; url?: string | null; size?: number }) {
  const initials = name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderColor: c.border, backgroundColor: c.raised, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: c.second, fontSize: size * 0.34, fontWeight: '600' }}>{initials}</Text>
      {url ? <Image source={{ uri: API_URL + url, headers: authHeaders() }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" accessible={false} /> : null}
    </View>
  );
}

export const Loading = () => <View style={{ paddingVertical: 64 }}><ActivityIndicator color={c.silver} accessibilityLabel="Loading" /></View>;
export const Problem = ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
  <Card style={{ gap: gap.l }}><Body>{message}</Body>{message === MEMBERS_ONLY ? <Button title="See plans and prices" onPress={() => router.push('/billing')} /> : onRetry ? <Button kind="secondary" title="Try again" onPress={onRetry} /> : null}</Card>
);
/** A part of the app that the person's plan doesn't include. */
export const NotYet = ({ children }: { children: string }) => <Card style={{ gap: gap.l }}><Body>{children}</Body><Button kind="secondary" title="See plans and prices" onPress={() => router.push('/billing')} /></Card>;
export const Note = ({ icon, children, action, onPress }: { icon: IconName; children: string; action?: string; onPress?: () => void }) => (
  <View style={s.note} accessibilityLiveRegion="polite">
    <Icon name={icon} size={18} color={c.second} />
    <Text style={[type.small, { flex: 1, color: c.second }]}>{children}</Text>
    {action ? <Pressable onPress={onPress} accessibilityRole="button" hitSlop={12}><Text style={[type.small, { color: c.text, fontWeight: '600' }]}>{action}</Text></Pressable> : null}
  </View>
);
/** Loading, failed or ready, the same everywhere. */
export function Loaded<T>({ from, children }: { from: { data: T | null; error: string | null; reload: () => Promise<void> }; children: (data: T) => ReactNode }) {
  if (from.data !== null) return <>{children(from.data)}</>;
  return from.error ? <Problem message={from.error} onRetry={() => { void from.reload(); }} /> : <Loading />;
}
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
  bar: { flexDirection: 'row', alignItems: 'center', gap: gap.s, minHeight: 44, marginHorizontal: -8 },
  icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  dot: { position: 'absolute', top: 9, right: 9, width: 8, height: 8, borderRadius: 4, backgroundColor: c.silver },
  card: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.hairline, borderRadius: 16, padding: gap.l },
  row: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 56, paddingVertical: gap.m },
  rowLine: { borderTopWidth: 1, borderTopColor: c.hairline },
  button: { minHeight: 52, borderRadius: 26, paddingHorizontal: gap.xl, flexDirection: 'row', gap: gap.s, alignItems: 'center', justifyContent: 'center' },
  field: { minHeight: 52, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.raised, color: c.text, fontSize: 16, paddingHorizontal: gap.l, paddingVertical: gap.m },
  note: { flexDirection: 'row', alignItems: 'center', gap: gap.s, borderRadius: 12, borderWidth: 1, borderColor: c.hairline, paddingHorizontal: gap.m, paddingVertical: gap.m },
});
