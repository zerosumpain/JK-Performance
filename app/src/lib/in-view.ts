import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';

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
