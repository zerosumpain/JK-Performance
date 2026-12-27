import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useSyncExternalStore } from 'react';
import { API_URL, authHeaders } from './api';

/** One player for the whole app, so starting a note stops the last one. Made on the first play. */
type State = { url: string | null; playing: boolean; loading: boolean; at: number; length: number; error: string | null };
const IDLE: State = { url: null, playing: false, loading: false, at: 0, length: 0, error: null };
const FAILED = "Couldn't play this. Check your signal and try again.";
let state = IDLE, player: AudioPlayer | null = null, slow: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach(fn => fn()); };
const fail = () => { clearTimeout(slow); player?.pause(); set({ ...IDLE, url: state.url, error: FAILED }); };

function make() {
  const p = createAudioPlayer(null, { updateInterval: 250 });
  p.addListener('playbackStatusUpdate', s => {
    if (!state.url || state.error) return;
    if (s.error) return fail();
    if (s.didJustFinish) { p.pause(); void p.seekTo(0); set({ playing: false, loading: false, at: 0 }); return; }
    if (s.playing && s.isLoaded) clearTimeout(slow);
    set({ playing: s.playing, loading: state.loading && !s.playing, at: s.currentTime || 0, length: Number.isFinite(s.duration) && s.duration > 0 ? s.duration : state.length });
  });
  return p;
}
export async function toggleVoice(url: string) {
  const again = state.url === url && !state.error;
  if (again && (state.playing || state.loading)) return stopVoice();
  try {
    // Heard with the ringer switched off, like any voice note.
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'doNotMix' });
    player ??= make();
    if (!again) player.replace({ uri: API_URL + url, headers: authHeaders() });
    set({ ...(again ? state : IDLE), url, loading: true });
    clearTimeout(slow); slow = setTimeout(fail, 20_000);
    player.play();
  } catch { set({ url }); fail(); }
}
export function stopVoice() { clearTimeout(slow); player?.pause(); if (state.playing || state.loading) set({ playing: false, loading: false }); }
export const useVoice = (url: string) => {
  const s = useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => state);
  return s.url === url ? s : IDLE;
};
