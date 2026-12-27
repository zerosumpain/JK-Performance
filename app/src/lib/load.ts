import { useCallback, useRef, useState } from 'react';
import { useInView } from './in-view';
import { useWhenBack } from './when-back';
import { cached, get, messageOf, OfflineError, remember } from './api';

/**
 * GET a path whenever its screen comes into view. `keep` also saves it for when there's no signal: under its path, or under a name
 * when the path has dates in it. `edit` puts changes still waiting to be sent on top of each answer; it must be stable.
 */
export function useLoad<T>(path: string | null, { keep = false, edit }: { keep?: boolean | string; edit?: (data: T) => T } = {}) {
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
      const answer = await get<T>(path);
      if (run !== latest.current) return;
      const fresh = edit ? edit(answer) : answer;
      setData(fresh); setError(null); setOffline(false);
      if (name) remember(name, fresh);
    } catch (e) {
      if (run !== latest.current) return;
      setOffline(e instanceof OfflineError); setError(messageOf(e));
    }
  }, [path, name, edit]);
  useInView(useCallback(() => { void reload(); }, [reload]));
  useWhenBack(offline, reload);
  const refresh = useCallback(async () => { setRefreshing(true); await reload(); setRefreshing(false); }, [reload]);
  return { data, setData, error, offline, reload, refresh, refreshing };
}
