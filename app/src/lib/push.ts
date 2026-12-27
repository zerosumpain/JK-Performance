import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { put } from './api';

/**
 * Phones register their own APNs / FCM token with JK's server, which sends
 * straight to Apple and Google (server/push.mjs). Nothing goes through Expo.
 */
const supported = Platform.OS === 'ios' || Platform.OS === 'android';
let token: string | null = null;
export const currentPushToken = async () => token;

if (supported) {
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
}

export type PushState = 'on' | 'off' | 'blocked' | 'unavailable';
export async function pushState(): Promise<PushState> {
  if (!supported) return 'unavailable';
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'on' : p.canAskAgain ? 'off' : 'blocked';
}

async function register() {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('coach', { name: 'From JK', importance: Notifications.AndroidImportance.HIGH });
  const t = await Notifications.getDevicePushTokenAsync();
  token = String(t.data);
  const env = Platform.OS === 'ios' && (await Application.getIosPushNotificationServiceEnvironmentAsync()) === 'development' ? 'sandbox' : 'production';
  await put('/api/push/token', { token, platform: Platform.OS, env });
}

/** Ask (once) and register. Throws a readable reason if this build can't. */
export async function turnOnPush(): Promise<PushState> {
  if (!supported) return 'unavailable';
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('coach', { name: 'From JK', importance: Notifications.AndroidImportance.HIGH });
  const p = await Notifications.requestPermissionsAsync();
  if (p.granted) await register();
  return pushState();
}

/** Tokens change; send the current one whenever the app opens. */
export async function refreshPush() {
  try { if ((await pushState()) === 'on') await register(); } catch { /* no Firebase file or no signal: next time */ }
}

/** `kind`, `id` and `clientId` sit at the top of Apple's payload and in Google's data. */
export function pushData(n: Notifications.Notification): { kind?: string; id?: string; clientId?: string } {
  const trigger = n.request.trigger as { payload?: Record<string, unknown>; remoteMessage?: { data?: Record<string, unknown> } } | null;
  return { ...(trigger?.payload ?? {}), ...(trigger?.remoteMessage?.data ?? {}), ...(n.request.content.data ?? {}) } as { kind?: string };
}
