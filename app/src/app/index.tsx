import * as Apple from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { get } from '@/lib/api';
import { useSession } from '@/lib/session';
import { withApple, withAppleWeb, withCode, withGoogle, type Answer, type Second } from '@/lib/signin';
import { Body, Button, Field, Note, Page, Serif, useAction } from '@/ui/kit';
import { SecondStep } from '@/ui/second';
import { gap, gutter } from '@/ui/theme';

type Config = { google: boolean; googleClientId: string | null; apple: boolean };

export default function Welcome() {
  const { signIn } = useSession();
  const inset = useSafeAreaInsets();
  const act = useAction();
  const [config, setConfig] = useState<Config | null>(null);
  const [code, setCode] = useState<string | null>(null), [second, setSecond] = useState<Second | null>(null);
  useEffect(() => { if (Platform.OS === 'android') get<Config>('/api/android/config').then(setConfig, () => {}); }, []);
  const go = (how: () => Promise<Answer | null>) => act.run(async () => { const r = await how(); if (!r) return; if ('second' in r) setSecond(r.second); else await signIn(r); });

  if (second) return <Page><SecondStep key={second.ticket} second={second} onDone={signIn} onBack={() => { setSecond(null); setCode(null); }} /></Page>;
  if (code !== null) {
    return (
      <Page>
        <Serif heading>Enter your *code.*</Serif>
        <Field label="Code" value={code} onChangeText={setCode} autoFocus autoCapitalize="none" autoCorrect={false} autoComplete="off" returnKeyType="go" onSubmitEditing={() => { if (code.trim()) void go(() => withCode(code)); }} />
        {act.error ? <Note icon="person">{act.error}</Note> : null}
        <Button title="Continue" busy={act.busy} disabled={!code.trim()} onPress={() => go(() => withCode(code))} />
        <Button kind="quiet" title="Back" onPress={() => { act.setError(null); setCode(null); }} />
      </Page>
    );
  }
  return (
    <View style={[s.page, { paddingTop: inset.top + 40, paddingBottom: Math.max(inset.bottom, 20) + 8 }]}>
      <View style={s.middle}>
        <Image source={require('@assets/mark.png')} style={s.mark} accessibilityLabel="JK Performance" />
        <Serif heading size={34} style={{ textAlign: 'center' }}>Plan. *Act.* Review.</Serif>
        <Body style={{ textAlign: 'center', maxWidth: 280 }}>One-to-one coaching with JK, in a simple rhythm you can keep.</Body>
      </View>
      <View style={{ gap: gap.m }}>
        {act.error ? <Note icon="person">{act.error}</Note> : null}
        {Platform.OS === 'ios' ? (
          <Apple.AppleAuthenticationButton buttonType={Apple.AppleAuthenticationButtonType.SIGN_IN} buttonStyle={Apple.AppleAuthenticationButtonStyle.WHITE} cornerRadius={26} style={{ height: 52 }} onPress={() => { void go(withApple); }} />
        ) : null}
        {config?.google && config.googleClientId ? <Button title="Continue with Google" busy={act.busy} onPress={() => go(() => withGoogle(config.googleClientId!))} /> : null}
        {config?.apple ? <Button kind="secondary" title="Continue with Apple" disabled={act.busy} onPress={() => go(withAppleWeb)} /> : null}
        <Button kind={Platform.OS === 'web' ? 'primary' : 'secondary'} title="Continue with a code" disabled={act.busy} onPress={() => { act.setError(null); setCode(''); }} />
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#0A0A0A', paddingHorizontal: gutter },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: gap.l },
  mark: { width: 120, height: 120, borderRadius: 26, marginBottom: gap.l },
});
