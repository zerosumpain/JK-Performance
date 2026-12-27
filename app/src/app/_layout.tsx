import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SessionProvider, useSession } from '@/lib/session';
import { useNotificationTaps } from '@/lib/taps';
import { c } from '@/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Screens({ fonts }: { fonts: boolean }) {
  const { ready, me } = useSession();
  const show = ready && fonts;
  useEffect(() => { if (show) SplashScreen.hideAsync().catch(() => {}); }, [show]);
  useNotificationTaps(show && !!me);
  if (!show) return null;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
      {/* No redirects: when a guard flips, the router opens the first screen still allowed. A <Redirect> here is lost on Android and leaves a blank screen. */}
      <Stack.Protected guard={!me}><Stack.Screen name="index" options={{ animation: 'fade' }} /></Stack.Protected>
      <Stack.Protected guard={!!me}>
        <Stack.Screen name="(client)" options={{ animation: 'fade' }} />
        <Stack.Screen name="workout/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="form/[id]" options={{ presentation: 'modal' }} />
        {['settings', 'sessions', 'workouts', 'progress', 'letters', 'letter/[id]', 'guides', 'guide/[id]', 'invoices'].map(name => <Stack.Screen key={name} name={name} />)}
      </Stack.Protected>
    </Stack>
  );
}
export default function Root() {
  const [loaded, failed] = useFonts({ Newsreader: require('@assets/fonts/Newsreader-Roman.ttf'), 'Newsreader-Italic': require('@assets/fonts/Newsreader-Italic.ttf') });
  return <SessionProvider><StatusBar style="light" /><Screens fonts={loaded || !!failed} /></SessionProvider>;
}
