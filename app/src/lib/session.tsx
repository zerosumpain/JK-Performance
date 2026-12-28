import * as Network from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { cached, forget, get, getToken, listen, remember, request, setToken } from './api';
import { syncHealthIfDue, stopHealth } from './health';
import { outbox } from './outbox';
import { currentPushToken, refreshPush } from './push';
import { secretGet, secretSet } from './storage';
import type { Me } from './types';

const KEY = 'jk.session', BACK = 'jk.back';
type Value = {
  ready: boolean; me: Me | null;
  signIn: (r: { token: string; me: Me }) => Promise<void>;
  /** A trainer looking at the made-up client: their own session waits, and signing out goes back to it without another code. */
  visit: (r: { token: string; me: Me }) => Promise<void>;
  visiting: boolean;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
};
const Ctx = createContext<Value | null>(null);
export const useSession = () => { const v = useContext(Ctx); if (!v) throw new Error('outside SessionProvider'); return v; };
/** For screens that only exist when signed in. */
export const useMe = () => useSession().me;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null), [visiting, setVisiting] = useState(false);
  const signedIn = useRef(false);

  const keep = useCallback((m: Me) => { signedIn.current = true; outbox.adopt(m.id); remember('/api/me', m); setMe(m); }, []);
  const clear = useCallback(async () => {
    signedIn.current = false;
    setToken(null); setMe(null); setVisiting(false); forget(); stopHealth();
    await secretSet(KEY, null); await secretSet(BACK, null);
  }, []);
  const reload = useCallback(async () => { keep(await get<Me>('/api/me')); }, [keep]);

  const wake = useCallback(() => {
    if (!signedIn.current) return;
    void outbox.flush();
    void syncHealthIfDue();
    void refreshPush();
  }, []);

  useEffect(() => {
    listen({ signedOut: () => { void clear(); }, reached: () => { if (outbox.count()) void outbox.flush(); } });
    void (async () => {
      const token = await secretGet(KEY);
      setVisiting(!!(await secretGet(BACK)));
      if (token) {
        setToken(token);
        const last = cached<Me>('/api/me');
        // Open straight away on what we know; the server's answer follows.
        if (last) { keep(last); reload().catch(() => {}); } else await reload().catch(() => {});
      }
      setReady(true);
      wake();
    })();
    const app = AppState.addEventListener('change', s => { if (s === 'active') wake(); });
    const net = Network.addNetworkStateListener(s => { if (s.isInternetReachable) wake(); });
    return () => { app.remove(); net.remove(); };
  }, [clear, keep, reload, wake]);

  const value = useMemo<Value>(() => ({
    ready, me, reload,
    visiting,
    signIn: async r => { setToken(r.token); await secretSet(KEY, r.token); keep(r.me); wake(); },
    visit: async r => {
      await secretSet(BACK, getToken()); await secretSet(KEY, r.token);
      setToken(r.token); setVisiting(true); forget(); keep(r.me);
    },
    signOut: async () => {
      await outbox.flush();
      const back = await secretGet(BACK);
      if (back) {
        const visitor = getToken();
        setToken(back);
        // With no signal, stay where we are; if the trainer's session has ended, the 401 has already signed everything out.
        const mine = await get<Me>('/api/me').catch(e => { if (getToken()) setToken(visitor); throw e; });
        setToken(visitor); await request('POST', '/api/auth/logout', {}).catch(() => {});
        setToken(back); await secretSet(KEY, back); await secretSet(BACK, null);
        setVisiting(false); forget(); stopHealth(); keep(mine); wake();
        return;
      }
      await request('POST', '/api/auth/logout', { pushToken: await currentPushToken() ?? undefined }).catch(() => {});
      await clear();
    },
  }), [ready, me, visiting, reload, keep, wake, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
