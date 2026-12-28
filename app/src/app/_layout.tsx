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
  const coach = me?.role === 'coach';
  useNotificationTaps(show && !!me, coach);
  if (!show) return null;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
      {/* No redirects: when a guard flips, the router opens the first screen still allowed. A <Redirect> here is lost on Android and leaves a blank screen. */}
      <Stack.Protected guard={!me}><Stack.Screen name="index" options={{ animation: 'fade' }} /></Stack.Protected>
      <Stack.Protected guard={!!me && !coach}>
        <Stack.Screen name="(client)" options={{ animation: 'fade' }} />
        <Stack.Screen name="workout/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="form/[id]" options={{ presentation: 'modal' }} />
        {['sessions', 'workouts', 'progress', 'letters', 'letter/[id]', 'guides', 'guide/[id]', 'invoices', 'billing', 'news'].map(name => <Stack.Screen key={name} name={name} />)}
      </Stack.Protected>
      <Stack.Protected guard={coach}>
        <Stack.Screen name="(coach)" options={{ animation: 'fade' }} />
        <Stack.Screen name="pay" options={{ presentation: 'modal' }} />
        {['person/[id]', 'chat/[id]', 'security', 'team'].map(name => <Stack.Screen key={name} name={name} />)}
      </Stack.Protected>
      <Stack.Protected guard={!!me}><Stack.Screen name="settings" /></Stack.Protected>
    </Stack>
  );
}
export default function Root() {
  const [loaded, failed] = useFonts({ Newsreader: require('@assets/fonts/Newsreader-Roman.ttf'), 'Newsreader-Italic': require('@assets/fonts/Newsreader-Italic.ttf') });
  return <SessionProvider><StatusBar style="light" /><Screens fonts={loaded || !!failed} /></SessionProvider>;
}
