import { useEffect, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';
import { EASE } from './motion';
import { c, gutter, type } from './theme';

/** The logo as outlines, never live text (server/sitekit.mjs). */
const J = 'M272.9 738.5Q155.8 738.5 90.6 677.3Q25.4 616 25.4 501.7V448.5H189V503.2Q189 546.1 210.7 569.1Q232.4 592 270.5 592Q308.6 592 330.1 569.1Q351.6 546.1 351.6 503.2V0H527.3V506.1Q527.3 617.9 460.4 678.2Q393.6 738.5 272.9 738.5Z';
const K = 'M580.1 727.3V0H755.9V324.5Q780.8 293.2 806.2 261.7Q831.6 230.2 857 199L1019.6 0H1226.1L962.9 313.2L1236.4 727.3H1035.2L848.2 431.9L755.9 542.2V727.3Z';
const W = 1393.2, H = 738.5, ratio = W / H, LOGO = 26;
const Chrome = ({ id }: { id: string }) => (
  <Defs><LinearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="130" y2="738"><Stop offset="0" stopColor="#FFFFFF" /><Stop offset="0.5" stopColor="#F1F1F1" /><Stop offset="0.8" stopColor="#BEBEBE" /><Stop offset="1" stopColor="#DADADA" /></LinearGradient></Defs>
);
export const Mark = ({ height = LOGO }: { height?: number }) => (
  <View accessible accessibilityRole="image" accessibilityLabel="JK Performance" style={{ width: height * ratio, height }}>
    <Svg width={height * ratio} height={height} viewBox={`25.4 0 ${W} ${H}`}>
      <Chrome id="mark" /><Path d={J} fill="url(#mark)" /><Path d={K} fill="url(#mark)" /><Circle cx="1326.7" cy="644.6" r="92" fill="url(#mark)" />
    </Svg>
  </View>
);

/** The full stop as the weight it is: in the air it shows its hub and grip marks. */
const STOP = { x: 1326.7 - 25.4, y: 644.6, r: 92 }, LIFT = 552;
/**
 * Opening the app. The splash screen is still up while this waits: if everything is ready within a quarter of a second it is never seen. If not,
 * the splash's logo grows and its full stop does reps (up, held, slower down) for as long as it takes, then the mark goes to its place at the top
 * of the page and the black lifts. `onUp`: it is drawn, so the splash can go.
 */
export function Opening({ ready, onUp, onGone }: { ready: boolean; onUp: () => void; onGone: () => void }) {
  const { width, height } = useWindowDimensions(), inset = useSafeAreaInsets(), still = useReducedMotion();
  const w = Math.min(width * 0.62, 300), h = w / ratio, k = h / H;
  // The logo inside the splash's picture is 41 points wide.
  const size = useSharedValue(41 / w), y = useSharedValue(0), hub = useSharedValue(0), give = useSharedValue(0), away = useSharedValue(0), words = useSharedValue(0);
  const [ending, setEnding] = useState(false);
  useEffect(() => {
    size.value = withTiming(1, { duration: still ? 0 : 420, easing: EASE.land });
    words.value = withDelay(still ? 0 : 2400, withTiming(1, { duration: 300 }));
    if (still) return;
    const rest = (ms: number) => withTiming(0, { duration: ms });
    y.value = withDelay(420, withRepeat(withSequence(withTiming(1, { duration: 680, easing: Easing.bezier(0.5, 0, 0.15, 1) }), withTiming(1, { duration: 160 }), withTiming(0, { duration: 760, easing: Easing.bezier(0.55, 0, 0.75, 0.75) }), rest(400)), -1));
    hub.value = withDelay(420, withRepeat(withSequence(withTiming(1, { duration: 260 }), withTiming(1, { duration: 1240 }), rest(140), rest(360)), -1));
    give.value = withDelay(420, withRepeat(withSequence(rest(1600), withTiming(1, { duration: 60 }), rest(140), rest(200)), -1));
  }, [size, words, y, hub, give, still]);
  useEffect(() => {
    if (!ready || ending) return;
    setEnding(true);
    // Finish the rep from wherever it is, then go.
    const down = still ? 0 : 190;
    y.value = withTiming(0, { duration: down, easing: Easing.bezier(0.6, 0, 0.9, 0.6) }); hub.value = withTiming(0, { duration: down }); give.value = withTiming(0, { duration: down }); words.value = withTiming(0, { duration: 100 });
    away.value = withDelay(down, withTiming(1, { duration: still ? 160 : 420, easing: EASE.lift }, ok => { if (ok) runOnJS(onGone)(); }));
  }, [ready, ending, still, y, hub, give, words, away, onGone]);

  const small = LOGO / h, toX = gutter + (LOGO * ratio) / 2 - width / 2, toY = inset.top + 28 - height / 2;
  const black = useAnimatedStyle(() => ({ opacity: 1 - away.value }));
  const mark = useAnimatedStyle(() => ({ opacity: still ? 1 - away.value : 1, transform: still ? [] : [{ translateX: away.value * toX }, { translateY: away.value * toY }, { scale: size.value + away.value * (small - size.value) }] }));
  const letters = useAnimatedStyle(() => ({ transform: [{ translateY: give.value * 7 * k }] }));
  const rep = useAnimatedStyle(() => ({ transform: [{ translateY: -y.value * LIFT * k }, { rotate: `${y.value * 200}deg` }] }));
  const inAir = useAnimatedStyle(() => ({ opacity: hub.value })), said = useAnimatedStyle(() => ({ opacity: words.value }));
  const d = STOP.r * 2 * k;
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 9 }]} pointerEvents={ready ? 'none' : 'auto'} onLayout={onUp} accessibilityRole="progressbar" accessibilityLabel="Opening JK Performance">
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }, black]} />
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <Animated.View style={[{ width: w, height: h }, mark]}>
          <Animated.View style={[StyleSheet.absoluteFill, letters]}><Svg width={w} height={h} viewBox={`25.4 0 ${W} ${H}`}><Chrome id="big" /><Path d={J} fill="url(#big)" /><Path d={K} fill="url(#big)" /></Svg></Animated.View>
          <Animated.View style={[{ position: 'absolute', left: (STOP.x - STOP.r) * k, top: (STOP.y - STOP.r) * k, width: d, height: d }, rep]}>
            <View style={[StyleSheet.absoluteFill, { borderRadius: d / 2, backgroundColor: '#DEDEDE' }]} />
            <Animated.View style={[StyleSheet.absoluteFill, inAir]}>
              <Svg width={d} height={d} viewBox="-92 -92 184 184"><G stroke={c.bg} fill="none"><Circle r="66" strokeWidth="7" /><Path d="M0 -48v-14M0 48v14" strokeWidth="16" /></G><Circle r="17" fill={c.bg} /></Svg>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </View>
      <Animated.View style={[{ position: 'absolute', left: 0, right: 0, bottom: height * 0.12 }, said]}><Text style={[type.strong, { textAlign: 'center', color: c.second }]}>Opening</Text></Animated.View>
    </View>
  );
}
