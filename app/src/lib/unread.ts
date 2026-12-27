import { useSyncExternalStore } from 'react';

/** New messages from JK, for the tab. Today's answer sets it; opening the conversation clears it. */
let count = 0;
const listeners = new Set<() => void>();
export const setUnread = (n: number) => { if (n !== count) { count = n; listeners.forEach(fn => fn()); } };
export const useUnread = () => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => count, () => count);
