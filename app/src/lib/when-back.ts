import * as Network from 'expo-network';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';

/**
 * While a screen is stuck without signal, try again by itself: when the phone
 * reconnects, when the app is reopened, and every few seconds in case the phone
 * doesn't say. `run` must be stable (useCallback).
 */
export function useWhenBack(stuck: boolean, run: () => unknown) {
  const inView = useIsFocused();
  useEffect(() => {
    if (!stuck || !inView) return;
    const go = () => { if (AppState.currentState === 'active') run(); };
    const net = Network.addNetworkStateListener(s => { if (s.isConnected) go(); });
    const app = AppState.addEventListener('change', s => { if (s === 'active') go(); });
    const timer = setInterval(go, 8_000);
    return () => { net.remove(); app.remove(); clearInterval(timer); };
  }, [stuck, inView, run]);
}
