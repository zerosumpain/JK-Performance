import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { SessionProvider, useSession } from '@/lib/session';
import { useNotificationTaps } from '@/lib/taps';
import { Opening } from '@/ui/mark';
import { c } from '@/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 220 });
const hide = () => { SplashScreen.hideAsync().catch(() => {}); };

function Screens({ fonts }: { fonts: boolean }) {
  const { ready, me } = useSession();
  const show = ready && fonts;
  // Ready within a quarter of a second: straight from the splash to the page. Any longer, and the splash's own logo starts lifting.
  const [slow, setSlow] = useState(false), [gone, setGone] = useState(false), went = useCallback(() => setGone(true), []);
  useEffect(() => { if (show) return; const t = setTimeout(() => setSlow(true), 250); return () => clearTimeout(t); }, [show]);
  useEffect(() => { if (show && !slow) hide(); }, [show, slow]);
  const coach = me?.role === 'coach';
  useNotificationTaps(show && !!me, coach);
  return <>{show ? <Pages signedIn={!!me} coach={coach} /> : null}{slow && !gone ? <Opening ready={show} onUp={hide} onGone={went} /> : null}</>;
}
/** Comes up from below. An iPhone's own sheet starts under the top of the screen, where the keyboard would cover the button at its foot, so there it is the whole screen. */
const UP = Platform.OS === 'ios' ? 'fullScreenModal' : 'modal';
function Pages({ signedIn, coach }: { signedIn: boolean; coach: boolean }) {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
      {/* No redirects: when a guard flips, the router opens the first screen still allowed. A <Redirect> here is lost on Android and leaves a blank screen. */}
      <Stack.Protected guard={!signedIn}><Stack.Screen name="index" options={{ animation: 'none' }} /></Stack.Protected>
      <Stack.Protected guard={signedIn && !coach}>
        <Stack.Screen name="(client)" options={{ animation: 'none' }} />
        <Stack.Screen name="workout/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="form/[id]" options={{ presentation: UP }} />
        {['sessions', 'workouts', 'progress', 'letters', 'letter/[id]', 'guides', 'guide/[id]', 'invoices', 'billing', 'about', 'news'].map(name => <Stack.Screen key={name} name={name} />)}
      </Stack.Protected>
      <Stack.Protected guard={coach}>
        <Stack.Screen name="(coach)" options={{ animation: 'none' }} />
        {['pay', 'book', 'programme'].map(name => <Stack.Screen key={name} name={name} options={{ presentation: UP }} />)}
        {['person/[id]', 'chat/[id]', 'security', 'team', 'money', 'session/[id]', 'prices', 'price/[id]', 'pack/[id]', 'posts', 'post/[id]', 'website', 'page/[part]', 'training/index', 'training/[id]', 'lift/[id]'].map(name => <Stack.Screen key={name} name={name} />)}
      </Stack.Protected>
      <Stack.Protected guard={signedIn}><Stack.Screen name="settings" /></Stack.Protected>
    </Stack>
  );
}
export default function Root() {
  // The key is the font's name on Android and the name inside the file on iOS, so they are the same word (scripts/make-fonts.py).
  const [loaded, failed] = useFonts({ 'JKCast-Poster': require('@assets/fonts/JKCast-Poster.ttf'), 'JKCast-Name': require('@assets/fonts/JKCast-Name.ttf'), 'JKCast-Strong': require('@assets/fonts/JKCast-Strong.ttf'), 'JKCast-Body': require('@assets/fonts/JKCast-Body.ttf') });
  return <SessionProvider><StatusBar style="light" /><Screens fonts={loaded || !!failed} /></SessionProvider>;
}
