import * as Apple from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { googleIdToken } from '../../modules/jk-google';
import { API_URL, post } from './api';
import type { Me } from './types';

export type SignedIn = { token: string; me: Me };
/** Each returns null when the person backs out: show nothing. */

export async function withApple(): Promise<SignedIn | null> {
  try {
    const c = await Apple.signInAsync({ requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME, Apple.AppleAuthenticationScope.EMAIL] });
    return await post<SignedIn>('/api/auth/apple', {
      identityToken: c.identityToken, authorizationCode: c.authorizationCode ?? undefined,
      fullName: c.fullName?.givenName ? { givenName: c.fullName.givenName, familyName: c.fullName.familyName ?? undefined } : undefined,
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
    throw e;
  }
}
export async function withGoogle(clientId: string): Promise<SignedIn | null> {
  const idToken = await googleIdToken(clientId);
  return idToken ? post<SignedIn>('/api/auth/google', { idToken }) : null;
}
/** Apple on Android: Apple's page in a browser tab; the server sends back a two-minute, single-use code. */
export async function withAppleWeb(): Promise<SignedIn | null> {
  const state = Crypto.randomUUID().replace(/-/g, '') + Crypto.randomUUID().replace(/-/g, '');
  const r = await WebBrowser.openAuthSessionAsync(`${API_URL}/api/auth/apple/web?state=${state}`, 'jkperformance://auth');
  if (r.type !== 'success') return null;
  const q = new URL(r.url).searchParams;
  // Only an answer carrying our own state counts; anything else is stale or forged.
  if (q.get('state') !== state) return null;
  if (q.get('error')) throw new Error(q.get('error')!);
  return post<SignedIn>('/api/auth/apple/finish', { code: q.get('code') });
}
export const withCode = (code: string) => post<SignedIn>('/api/auth/code', { code: code.trim() });
