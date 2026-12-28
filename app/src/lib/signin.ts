import * as Apple from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { googleIdToken } from '../../modules/jk-google';
import { API_URL, post } from './api';
import type { Me } from './types';

export type SignedIn = { token: string; me: Me };
/** A trainer isn't signed in until the code from their authenticator app is right too; `setup` is there the first time. */
export type Second = { ticket: string; setup: { key: string; uri: string } | null };
export type Answer = SignedIn | { second: Second };
/** Each returns null when the person backs out: show nothing. */

export async function withApple(): Promise<Answer | null> {
  try {
    const c = await Apple.signInAsync({ requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME, Apple.AppleAuthenticationScope.EMAIL] });
    return await post<Answer>('/api/auth/apple', {
      identityToken: c.identityToken, authorizationCode: c.authorizationCode ?? undefined,
      fullName: c.fullName?.givenName ? { givenName: c.fullName.givenName, familyName: c.fullName.familyName ?? undefined } : undefined,
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
    throw e;
  }
}
export async function withGoogle(clientId: string): Promise<Answer | null> {
  const idToken = await googleIdToken(clientId);
  return idToken ? post<Answer>('/api/auth/google', { idToken }) : null;
}
/** Apple on Android: Apple's page in a browser tab; the server sends back a two-minute, single-use code. */
export async function withAppleWeb(): Promise<Answer | null> {
  const state = Crypto.randomUUID().replace(/-/g, '') + Crypto.randomUUID().replace(/-/g, '');
  const r = await WebBrowser.openAuthSessionAsync(`${API_URL}/api/auth/apple/web?state=${state}`, 'jkperformance://auth');
  if (r.type !== 'success') return null;
  const q = new URL(r.url).searchParams;
  // Only an answer carrying our own state counts; anything else is stale or forged.
  if (q.get('state') !== state) return null;
  if (q.get('error')) throw new Error(q.get('error')!);
  return post<Answer>('/api/auth/apple/finish', { code: q.get('code') });
}
export const withCode = (code: string) => post<Answer>('/api/auth/code', { code: code.trim() });
