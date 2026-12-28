import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { del, post } from '@/lib/api';
import { when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { currentPushToken } from '@/lib/push';
import { useSession } from '@/lib/session';
import type { Second } from '@/lib/signin';
import { Bar, Body, Button, Card, Field, Label, Loaded, Note, Page, Row, Serif, useAction } from '@/ui/kit';
import { BackupCodes, SecondStep } from '@/ui/second';
import { gap } from '@/ui/theme';

type Security = { required: boolean; since: string | null; backupLeft: number; devices: { kind: 'web' | 'app'; signedInAt: string; here: boolean }[] };
type Ask = 'codes' | 'phone';

/** The trainer's sign-in code: backup codes, a new authenticator, and signing other devices out. */
export default function SecurityScreen() {
  const { signIn } = useSession(), act = useAction();
  const s = useLoad<Security>('/api/auth/security');
  const [ask, setAsk] = useState<Ask | null>(null), [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null), [second, setSecond] = useState<Second | null>(null), [said, setSaid] = useState<string | null>(null);
  const start = (a: Ask) => { setAsk(a); setCode(''); setSaid(null); act.setError(null); };
  const finish = (words: string) => { setAsk(null); setCodes(null); setSecond(null); setSaid(words); void s.reload(); };

  if (second) return <Page><SecondStep second={second} onBack={() => setSecond(null)} onDone={async r => { await signIn(r); finish('Your new authenticator is set up. Every other device is signed out.'); }} /></Page>;
  if (codes) return <Page><BackupCodes codes={codes} onDone={() => finish('Your new backup codes are ready. The old ones no longer work.')} /></Page>;
  if (ask) {
    const go = () => act.run(async () => {
      if (ask === 'codes') setCodes((await post<{ backupCodes: string[] }>('/api/auth/backup-codes', { code: code.trim() })).backupCodes);
      else setSecond((await post<{ second: Second }>('/api/auth/second/replace', { code: code.trim() })).second);
      setAsk(null);
    });
    return (
      <Page>
        <Serif heading>{ask === 'codes' ? 'New *backup codes.*' : 'A different *authenticator.*'}</Serif>
        <Body>{ask === 'codes' ? 'The old ones stop working. Enter a code to carry on.' : 'For a new phone. Every other device is signed out. Lost the old one? Use a backup code here.'}</Body>
        <Field label="Code from your authenticator app" value={code} onChangeText={setCode} autoFocus autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} />
        {act.error ? <Note icon="person">{act.error}</Note> : null}
        <Button title="Continue" busy={act.busy} disabled={!code.trim()} onPress={go} />
        <Button kind="quiet" title="Cancel" onPress={() => { setAsk(null); act.setError(null); }} />
      </Page>
    );
  }
  const others = s.data?.devices.filter(d => !d.here).length ?? 0;
  const signOutOthers = () => act.run(async () => {
    const token = await currentPushToken();
    await del(`/api/auth/sessions${token ? `?push=${encodeURIComponent(token)}` : ''}`);
    finish('Every other device is signed out.');
  });
  return (
    <Page refreshing={s.refreshing} onRefresh={() => { void s.refresh(); }}>
      <Bar title="Sign-in" onBack={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Loaded from={s}>{d => (
        <>
          <View style={{ gap: gap.m }}><Label>Sign-in code</Label>{d.required ? (
            <Card style={{ paddingVertical: 0 }}>
              <Row first title="On" detail="Asked for on every new device" />
              <Row title="Backup codes" detail={`${d.backupLeft} left. Press to make new ones`} onPress={() => start('codes')} />
              <Row title="Use a different authenticator" detail="When you change phones" onPress={() => start('phone')} />
            </Card>
          ) : <Card><Body>The demo trainer has no sign-in code. Real trainers enter one on every new device.</Body></Card>}</View>
          <View style={{ gap: gap.m }}><Label>Where you're signed in</Label>
            <Card style={{ paddingVertical: 0 }}>{d.devices.slice(0, 8).map((x, i) => <Row key={`${x.signedInAt}${i}`} first={!i} title={x.kind === 'web' ? 'Website' : 'Phone app'} detail={`Signed in ${when(x.signedInAt)}`} value={x.here ? 'This one' : null} />)}</Card>
          </View>
          {others && d.required ? <Button kind="secondary" title="Sign out everywhere else" busy={act.busy} onPress={signOutOthers} /> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
