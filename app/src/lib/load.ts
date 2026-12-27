import { useCallback, useRef, useState } from 'react';
import { useInView } from './in-view';
import { useWhenBack } from './when-back';
import { cached, get, messageOf, OfflineError, remember } from './api';

/** GET a path whenever its screen comes into view. `keep` also saves it for when there's no signal: under its path, or under a name when the path has dates in it. */
export function useLoad<T>(path: string | null, { keep = false }: { keep?: boolean | string } = {}) {
  const name = keep === true ? path : keep || null;
  const [data, setData] = useState<T | null>(() => (path && name ? cached<T>(name) : null));
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const run = ++latest.current;
    try {
      const fresh = await get<T>(path);
      if (run !== latest.current) return;
      setData(fresh); setError(null); setOffline(false);
      if (name) remember(name, fresh);
    } catch (e) {
      if (run !== latest.current) return;
      setOffline(e instanceof OfflineError); setError(messageOf(e));
    }
  }, [path, name]);
  useInView(useCallback(() => { void reload(); }, [reload]));
  useWhenBack(offline, reload);
  const refresh = useCallback(async () => { setRefreshing(true); await reload(); setRefreshing(false); }, [reload]);
  return { data, setData, error, offline, reload, refresh, refreshing };
}
