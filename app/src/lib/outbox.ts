import { useEffect, useState, useSyncExternalStore } from 'react';
import { getToken, OfflineError, request } from './api';
import { OutboxCore } from './outbox-core';
import { readFile, writeFile } from './storage';

/** The phone's offline queue. Rules and tests: outbox-core.ts. */
export const outbox = new OutboxCore(
  { read: () => readFile('outbox.json'), write: text => writeFile('outbox.json', text) },
  async w => { if (!getToken()) throw new OfflineError(); await request(w.method, w.path, w.body, { quiet: true }); },
);
export const useOutboxCount = () => useSyncExternalStore(outbox.subscribe, outbox.count, outbox.count);
export const useOutboxError = () => useSyncExternalStore(outbox.subscribe, () => outbox.lastError, () => null);

/**
 * Save a write on the phone, then send it in the background. It is on disk
 * before anything touches the network, so closing the app mid-send loses nothing.
 */
export function save(method: string, path: string, body?: unknown) {
  outbox.enqueue({ method, path, body });
  void outbox.flush();
}
/** Waiting long enough to mention: a normal send takes well under this. */
export function useStillWaiting(ms = 3000) {
  const n = useOutboxCount(), any = n > 0;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!any) { setLate(false); return; }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [any, ms]);
  return any && late ? n : 0;
}
