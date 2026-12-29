import * as Apple from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, get } from '@/lib/api';
import { ladder } from '@/lib/plates';
import { useSession } from '@/lib/session';
import { withApple, withAppleWeb, withCode, withGoogle, type Answer, type Second } from '@/lib/signin';
import { Button, Field, Head, Note, Page, Read, Slab, Title, useAction } from '@/ui/kit';
import { Mark } from '@/ui/mark';
import { Barbell, BigPlate } from '@/ui/plates';
import { SecondStep } from '@/ui/second';
import { corner, gap, gutter } from '@/ui/theme';

type Config = { google: boolean; googleClientId: string | null; apple: boolean };
/** How it works, on a bar, as on the website. */
const RHYTHM = ladder(['Plan', 'Act', 'Review'], { tall: 128, width: 46 });

export default function Welcome() {
  const { signIn } = useSession();
  const inset = useSafeAreaInsets(), { width, height } = useWindowDimensions();
  const act = useAction();
  const [config, setConfig] = useState<Config | null>(null);
  const [code, setCode] = useState<string | null>(null), [second, setSecond] = useState<Second | null>(null);
  useEffect(() => { if (Platform.OS === 'android') get<Config>('/api/android/config').then(setConfig, () => {}); }, []);
  const go = (how: () => Promise<Answer | null>) => act.run(async () => { const r = await how(); if (!r) return; if ('second' in r) setSecond(r.second); else await signIn(r); });

  // The server's "not valid or has expired" doesn't say what to do next.
  const byCode = () => withCode(code ?? '').catch((e: unknown) => { throw e instanceof ApiError && e.status === 401 ? new Error("That code didn't work. Check it, or ask JK for a new one.") : e; });

  if (second) return <Page><SecondStep key={second.ticket} second={second} onDone={signIn} onBack={() => { setSecond(null); setCode(null); }} /></Page>;
  if (code !== null) {
    return (
      <Page>
        <Head title="Enter your code" size={40} line="JK gives you this code." back={() => { act.setError(null); setCode(null); }} />
        {act.error ? <Note icon="person">{act.error}</Note> : null}
        <Slab style={{ gap: gap.l, flexGrow: 1 }}>
          <Field label="Code" value={code} onChangeText={setCode} autoFocus autoCapitalize="none" autoCorrect={false} autoComplete="off" returnKeyType="go" onSubmitEditing={() => { if (code.trim()) void go(byCode); }} />
          <Button title="Continue" busy={act.busy} disabled={!code.trim()} onPress={() => go(byCode)} />
        </Slab>
      </Page>
    );
  }
  // The website's first view: "Train with" standing on the logo, which fills the page unless the phone is a short one.
  const tall = Math.min((width - gutter * 2) * 0.53, height * 0.24);
  const google = config?.google && config.googleClientId;
  return (
    <Page top={false}>
      <View style={{ flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: gutter, paddingTop: inset.top + gap.xl, gap: gap.s, overflow: 'hidden' }}>
        <BigPlate size={width * 1.25} style={{ position: 'absolute', right: -width * 0.5, bottom: 120 + tall * 0.35 }} />
        <Title land size={Math.round(tall * 0.27)}>Train with</Title>
        <Mark height={tall} />
        <Barbell plates={RHYTHM} height={150} once="welcome" locked start={gutter} label="Plan, act, review" style={{ marginHorizontal: -gutter }} />
      </View>
      {act.error ? <Note icon="person">{act.error}</Note> : null}
      <Slab style={{ gap: gap.s, paddingBottom: Math.max(inset.bottom + gap.xs, gutter) }}>
        <Read style={{ paddingBottom: gap.s }}>Your plan, your sessions and your messages with JK, in one app.</Read>
        {Platform.OS === 'ios' ? (
          <Apple.AppleAuthenticationButton buttonType={Apple.AppleAuthenticationButtonType.CONTINUE} buttonStyle={Apple.AppleAuthenticationButtonStyle.WHITE} cornerRadius={corner} style={{ height: 56 }} onPress={() => { void go(withApple); }} />
        ) : null}
        {google ? <Button title="Continue with Google" busy={act.busy} onPress={() => go(() => withGoogle(config.googleClientId!))} /> : null}
        {config?.apple ? <Button kind={google ? 'secondary' : 'primary'} title="Continue with Apple" disabled={act.busy} onPress={() => go(withAppleWeb)} /> : null}
        <Button kind={Platform.OS === 'web' || (config && !google && !config.apple) ? 'primary' : 'secondary'} title="Continue with a code" disabled={act.busy} onPress={() => { act.setError(null); setCode(''); }} />
      </Slab>
    </Page>
  );
}
