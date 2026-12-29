import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';

/**
 * Run something each time a screen comes into view; it can return a clean-up.
 * Use this, not expo-router's useFocusEffect: when a sign-in guard opens a
 * screen, that one asks too early, misses the event and never runs (58.1.2).
 * `run` must be stable (useCallback).
 */
export function useInView(run: () => void | (() => void)) {
  const inView = useIsFocused();
  useEffect(() => (inView ? run() : undefined), [inView, run]);
}

/** Android's own back does what this page's arrow does, while the page is in view: a step inside a page (a code, a day to book) goes back one step, not the whole page. */
export function useBack(go: (() => void) | null) {
  const inView = useIsFocused(), latest = useRef(go), on = inView && !!go && Platform.OS === 'android';
  useEffect(() => { latest.current = go; });
  useEffect(() => {
    if (!on) return;
    const s = BackHandler.addEventListener('hardwareBackPress', () => { latest.current?.(); return true; });
    return () => s.remove();
  }, [on]);
}
