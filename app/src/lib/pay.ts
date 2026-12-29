import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { post } from './api';
import { setPaying } from './links';

const RETURN = 'jkperformance://billing';
export const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
export type Paid = 'success' | 'cancelled' | 'closed';

/**
 * Opens a page of Stripe's that the server made (checkout, or managing a payment). Card details never touch the app.
 * 'closed' means the sheet was shut before Stripe sent them back: they may still have paid, so look again either way.
 */
export async function openStripe(path: string, body: object = {}): Promise<Paid> {
  const { url } = await post<{ url: string }>(path, { ...body, platform });
  if (platform === 'web') {
    // The browser preview only: expo-web-browser's pop-up needs https there.
    const w = window.open(url);
    while (w && !w.closed) await wait(500);
    return 'closed';
  }
  setPaying(true);
  // The link that brings them back can arrive a moment after this has its answer.
  const r = await WebBrowser.openAuthSessionAsync(url, RETURN).finally(() => { setTimeout(() => setPaying(false), 1000); });
  if (r.type !== 'success') return 'closed';
  return new URL(r.url).searchParams.get('status') === 'success' ? 'success' : 'cancelled';
}
/** Stripe tells our server a moment after the person: ask until it knows, for up to 20 seconds. */
export async function confirmed(known: () => Promise<boolean>, tries = 10) {
  for (let i = 0; i < tries; i++) {
    if (await known().catch(() => false)) return true;
    await wait(2000);
  }
  return false;
}
