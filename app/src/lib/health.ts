import { useSyncExternalStore } from 'react';
import { del, getToken, messageOf, post, put } from './api';
import { chunks, type Activity, type Sample } from './health-core';
import { authorize, available, read, sourceName } from './health-read';
import { readFile, removeFile, writeFile } from './storage';

export { available as healthAvailable, sourceName };

/**
 * Sends the last 30 days of health totals and workouts to JK's server, only
 * after the person connects, at most every 15 minutes when the app opens.
 * Whether JK can see it is a separate yes/no kept on the server.
 */
type State = { on: boolean; syncing: boolean; lastSync: number | null; error: string | null };
const FILE = 'health.json', EVERY = 15 * 60_000;
const saved = (() => { try { return JSON.parse(readFile(FILE) ?? '{}') as Partial<State>; } catch { return {}; } })();
let state: State = { on: !!saved.on, syncing: false, lastSync: saved.lastSync ?? null, error: null };
const listeners = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  writeFile(FILE, JSON.stringify({ on: state.on, lastSync: state.lastSync }));
  listeners.forEach(fn => fn());
}
export const useHealth = () => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => state);

async function send() {
  const { samples, activities } = await read();
  for (const c of chunks<Sample>(samples)) await post('/api/health/samples', { samples: c });
  for (const c of chunks<Activity>(activities)) await post('/api/health/activities', { activities: c });
  return { samples: samples.length, activities: activities.length };
}
export async function syncHealth() {
  if (!state.on || state.syncing || !getToken()) return;
  set({ syncing: true });
  try { await send(); set({ lastSync: Date.now(), error: null }); } catch (e) { set({ error: messageOf(e) }); } finally { set({ syncing: false }); }
}
export const syncHealthIfDue = async () => { if (!state.lastSync || Date.now() - state.lastSync > EVERY) await syncHealth(); };

/** Ask the phone, record the sharing choice, then send. False if it didn't happen; `error` says why. */
export async function connectHealth(shareWithCoach: boolean): Promise<boolean> {
  try {
    if (!(await available())) { set({ error: `${sourceName} isn't available on this phone.` }); return false; }
    if (!(await authorize())) { set({ error: `${sourceName} access wasn't allowed. You can change that in ${sourceName}.` }); return false; }
    await put('/api/health/sharing', { share: shareWithCoach });
    set({ on: true, lastSync: null, error: null });
    await syncHealth();
    return true;
  } catch (e) { set({ error: messageOf(e) }); return false; }
}
/** The demo account is shared (store reviewers use it), so a real person's data is read and counted, never sent. */
export async function previewHealth(): Promise<{ days: number; workouts: number } | null> {
  try {
    if (!(await available()) || !(await authorize())) { set({ error: `${sourceName} access wasn't allowed.` }); return null; }
    const { samples, activities } = await read();
    set({ error: null });
    return { days: new Set(samples.map(s => s.id.slice(-10))).size, workouts: activities.length };
  } catch (e) { set({ error: messageOf(e) }); return null; }
}
/** Stop, and erase what was sent. */
export async function eraseHealth() { await del('/api/health/data'); stopHealth(); }
export function stopHealth() { state = { on: false, syncing: false, lastSync: null, error: null }; removeFile(FILE); listeners.forEach(fn => fn()); }
