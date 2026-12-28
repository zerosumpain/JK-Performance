import Constants from 'expo-constants';
import { readFile, removeFile, writeFile } from './storage';

export const API_URL = String(process.env.EXPO_PUBLIC_API_URL ?? Constants.expoConfig?.extra?.apiUrl ?? 'https://jk.strangeramblings.com');
const TIMEOUT = 20_000;

/** The server answered, and said no. `message` is already plain English. */
export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }
/** No answer: no signal, too slow, or the server is down. Worth trying again. */
export class OfflineError extends Error { constructor() { super("Can't reach JK Performance. Check your signal and try again."); } }

/** What someone who hasn't bought anything yet reads where a plan or a pack is needed; `Problem` adds the way to the prices. */
export const MEMBERS_ONLY = 'This opens when you have a membership or a session pack.';

let token: string | null = null;
let onSignedOut = () => {};
let onReached = () => {};
export const setToken = (t: string | null) => { token = t; };
export const getToken = () => token;
export const listen = (h: { signedOut: () => void; reached: () => void }) => { onSignedOut = h.signedOut; onReached = h.reached; };
export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

export async function request<T>(method: string, path: string, body?: unknown, { quiet = false } = {}): Promise<T> {
  const sentWith = token;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT);
  let res: Response, text: string;
  try {
    res = await fetch(API_URL + path, {
      method, signal: abort.signal,
      headers: { Accept: 'application/json', ...authHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    text = await res.text();
  } catch { throw new OfflineError(); } finally { clearTimeout(timer); }
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* a proxy's HTML page */ }
  if (!res.ok) {
    // Only if this session is still the current one: a late 401 must not sign out the next person.
    if (res.status === 401 && sentWith && sentWith === token) onSignedOut();
    if (res.status >= 502 && res.status <= 504) throw new OfflineError();
    const why = (data as { error?: string } | null)?.error;
    throw new ApiError(res.status, why === 'membership_required' ? MEMBERS_ONLY : why ?? 'Something went wrong. Try again.');
  }
  if (!quiet) onReached();
  return data as T;
}
export const get = <T>(path: string) => request<T>('GET', path);
export const post = <T>(path: string, body: unknown = {}) => request<T>('POST', path, body);
export const put = <T>(path: string, body: unknown = {}) => request<T>('PUT', path, body);
export const del = <T>(path: string) => request<T>('DELETE', path);
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/**
 * The last good answer for a few screens, so this week's workouts open in a
 * basement. One file; wiped on sign-out.
 */
const CACHE = 'cache.json', KEEP = 60;
type Entry = { at: number; data: unknown };
let cache: Record<string, Entry> | null = null;
const loadCache = () => { try { return (cache ??= JSON.parse(readFile(CACHE) ?? '{}') as Record<string, Entry>); } catch { return (cache = {}); } };
export const cached = <T>(path: string): T | null => (loadCache()[path]?.data as T | undefined) ?? null;
export function remember(path: string, data: unknown) {
  const all = { ...loadCache(), [path]: { at: Date.now(), data } };
  cache = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP));
  writeFile(CACHE, JSON.stringify(cache));
}
export const forget = () => { cache = {}; removeFile(CACHE); };
