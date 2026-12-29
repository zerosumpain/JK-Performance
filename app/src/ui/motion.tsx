import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type AccessibilityRole, type AccessibilityState, type Insets, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { Easing, FadeOut, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { font, GROW } from './theme';

/**
 * Heavy and exact (dir-A "Motion"): things land, are lifted, are pressed. Only transform and opacity move, nothing bounces, and nothing here waits before a tap counts.
 * Motion is for what the person did (a set, a habit, a workout finished) and for the first opening. Changing page is one clean cut: nothing fades through
 * anything else, no title or number moves because a page was opened.
 */
export const EASE = { land: Easing.bezier(0.2, 0.9, 0.25, 1), lift: Easing.bezier(0.45, 0, 0.2, 1), press: Easing.bezier(0.3, 0, 0.1, 1) };
export const MS = { land: 420, lift: 360, press: 170 };
export const land = { duration: MS.land, easing: EASE.land };

const seen = new Set<string>();
/** True the first time `key` is asked for since the app opened, and never again until it is closed. */
export function useOnce(key: string | null) {
  const [first] = useState(() => { if (!key || seen.has(key)) return false; seen.add(key); return true; });
  return first;
}

/** Arrives from just below, once per app open. Only for what is on the page the app opens on. */
export function Land({ once, delay = 0, from = 26, children, style }: { once: string; delay?: number; from?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const first = useOnce(once), still = useReducedMotion(), t = useSharedValue(first && !still ? 0 : 1);
  useEffect(() => { t.value = withDelay(delay, withTiming(1, land)); }, [t, delay]);
  const moving = useAnimatedStyle(() => ({ opacity: t.value, transform: [{ translateY: (1 - t.value) * from }] }));
  return <Animated.View style={[style, moving]}>{children}</Animated.View>;
}
/** Slides on from the right, as a plate goes on a bar. `on` false: it is simply there (it was already on when the page opened). Leaves by fading. */
export function SlideOn({ on, delay = 0, children, style }: { on: boolean; delay?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const still = useReducedMotion(), t = useSharedValue(on && !still ? 0 : 1);
  useEffect(() => { t.value = withDelay(delay, withTiming(1, { duration: 440, easing: EASE.land })); }, [t, delay]);
  const moving = useAnimatedStyle(() => ({ opacity: Math.min(1, t.value * 3), transform: [{ translateX: (1 - t.value) * 90 }] }));
  return <Animated.View exiting={still ? undefined : FadeOut.duration(140)} style={[style, moving]}>{children}</Animated.View>;
}

const Moving = Animated.createAnimatedComponent(Pressable);
type PressProps = { onPress?: () => void; children: ReactNode; style?: StyleProp<ViewStyle>; label?: string; hint?: string; role?: AccessibilityRole; state?: AccessibilityState; disabled?: boolean; hitSlop?: number | Insets; sink?: number };
/** Everything that can be pressed: it goes down two pixels under the finger and comes back up. */
export function Press({ onPress, children, style, label, hint, role = 'button', state, disabled, hitSlop, sink = 2 }: PressProps) {
  const down = useSharedValue(0), still = useReducedMotion();
  const to = (v: number) => { down.value = withTiming(v, { duration: v ? 90 : MS.press, easing: EASE.press }); };
  // What is dimmed stays dimmed: the press fades from there.
  const lit = Number(StyleSheet.flatten(style)?.opacity ?? 1);
  const moving = useAnimatedStyle(() => ({ opacity: lit * (1 - down.value * 0.22), transform: [{ translateY: still ? 0 : down.value * sink }] }));
  return (
    <Moving onPress={onPress} onPressIn={() => to(1)} onPressOut={() => to(0)} disabled={disabled} accessibilityRole={role} accessibilityLabel={label} accessibilityHint={hint} aria-disabled={!!disabled} aria-checked={state?.checked} aria-selected={state?.selected} aria-expanded={state?.expanded} aria-busy={state?.busy} hitSlop={hitSlop}
      style={[style, moving]}>{children}</Moving>
  );
}

/** A figure that rolls when it changes: each character that is different comes up from below as the old one goes over the top. */
export function Roll({ children, size = 44, color, style }: { children: string | number; size?: number; color?: string; style?: StyleProp<TextStyle> }) {
  // The letters are cast so tight that they stand past their own width: room at the sides keeps a figure's edge from being cut off.
  const edge = Math.ceil(size * 0.08), text = String(children), line = Math.round(size * 1.12), { fontScale } = useWindowDimensions(), high = line * Math.min(GROW, fontScale);
  const look: StyleProp<TextStyle> = [{ fontFamily: font.poster, fontSize: size, lineHeight: line, color, paddingHorizontal: edge }, style];
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={text} style={{ flexDirection: 'row' }}>
      {/* Counted from the right, so 9 → 10 rolls the units and the ten arrives. */}
      {[...text].map((x, i) => <Figure key={text.length - i} look={look} high={high} edge={edge}>{x}</Figure>)}
    </View>
  );
}
function Figure({ children: x, look, high, edge }: { children: string; look: StyleProp<TextStyle>; high: number; edge: number }) {
  const [at, setAt] = useState<{ x: string; old: string | null; n: number }>({ x, old: null, n: 0 });
  // While drawing, not after: or the new figure is seen in place for a moment before it rolls.
  if (at.x !== x) setAt({ x, old: at.x, n: at.n + 1 });
  return <Turn key={at.n} now={at.x} old={at.old} look={look} high={high} edge={edge} />;
}
function Turn({ now, old, look, high, edge }: { now: string; old: string | null; look: StyleProp<TextStyle>; high: number; edge: number }) {
  const still = useReducedMotion(), t = useSharedValue(old === null || still ? 1 : 0);
  useEffect(() => { t.value = withTiming(1, { duration: 320, easing: EASE.lift }); }, [t]);
  const up = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - t.value) * high }] })), out = useAnimatedStyle(() => ({ transform: [{ translateY: -t.value * high }] }));
  return (
    <View style={{ overflow: 'hidden', marginHorizontal: -edge }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={up}><Text style={look} maxFontSizeMultiplier={GROW}>{now}</Text></Animated.View>
      {old === null || still ? null : <Animated.View style={[StyleSheet.absoluteFill, out]}><Text style={look} maxFontSizeMultiplier={GROW}>{old}</Text></Animated.View>}
    </View>
  );
}
