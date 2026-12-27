import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState } from 'react-native';

/**
 * New versions without the store. The app fetches one behind the scenes at
 * launch, and again when it comes back after half an hour. It is used the next
 * time the app opens, or at once if the person taps "Restart".
 */
const AGAIN = 30 * 60_000;
let last = Date.now();
export async function checkForUpdate(): Promise<'ready' | 'current' | 'off'> {
  if (!Updates.isEnabled || __DEV__) return 'off';
  last = Date.now();
  const r = await Updates.checkForUpdateAsync();
  if (!r.isAvailable && !r.isRollBackToEmbedded) return 'current';
  await Updates.fetchUpdateAsync();
  return 'ready';
}
export function useUpdateReady(): boolean {
  const { isUpdatePending } = Updates.useUpdates();
  useEffect(() => {
    const s = AppState.addEventListener('change', now => { if (now === 'active' && Date.now() - last > AGAIN) checkForUpdate().catch(() => {}); });
    return () => s.remove();
  }, []);
  return isUpdatePending;
}
export const restart = () => Updates.reloadAsync();
/** For Settings and for support: which JavaScript is running. */
export const versionLine = () => (Updates.isEnabled && !Updates.isEmbeddedLaunch && Updates.createdAt
  ? `Updated ${Updates.createdAt.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'As installed');
