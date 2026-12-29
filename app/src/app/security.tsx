import { router } from 'expo-router';
import { useState } from 'react';
import { del, post } from '@/lib/api';
import { when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { currentPushToken } from '@/lib/push';
import { useSession } from '@/lib/session';
import type { Second } from '@/lib/signin';
import { Body, BoneRows, Button, Field, Head, Loaded, Note, Page, Row, Slab, useAction } from '@/ui/kit';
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
        <Head back={() => { setAsk(null); act.setError(null); }} size={40} title={ask === 'codes' ? 'New backup codes' : 'A different authenticator'} line={ask === 'codes' ? 'The old ones stop working. Enter a code to carry on.' : 'For a new phone. Every other device is signed out. Lost the old one? Use a backup code here.'} />
        <Slab style={{ gap: gap.l }}>
          <Field label="Code from your authenticator app" value={code} onChangeText={setCode} autoFocus autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} />
          {act.error ? <Note icon="person">{act.error}</Note> : null}
          <Button title="Continue" busy={act.busy} disabled={!code.trim()} onPress={go} />
          <Button kind="quiet" title="Cancel" onPress={() => { setAsk(null); act.setError(null); }} />
        </Slab>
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
    <Page refreshing={s.refreshing} onRefresh={() => { void s.refresh(); }} news={said ?? act.error}>
      <Head back={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} title="Sign-in" />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Loaded from={s} bones={<><BoneRows rows={3} title /><BoneRows rows={2} title /></>}>{d => (
        <>
          {d.required ? (
            <Slab title="Sign-in code" style={{ paddingBottom: 0 }}>
              <Row first title="On" detail="Asked for on every new device" />
              <Row title="Backup codes" detail={`${d.backupLeft} left. Press to make new ones`} onPress={() => start('codes')} />
              <Row title="Use a different authenticator" detail="When you change phones" onPress={() => start('phone')} />
            </Slab>
          ) : <Slab title="Sign-in code"><Body>The demo trainer has no sign-in code. Real trainers enter one on every new device.</Body></Slab>}
          <Slab title="Where you're signed in" style={{ paddingBottom: 0 }}>{d.devices.slice(0, 8).map((x, i) => <Row key={`${x.signedInAt}${i}`} first={!i} title={x.kind === 'web' ? 'Website' : 'Phone app'} detail={`Signed in ${when(x.signedInAt)}`} value={x.here ? 'This one' : null} />)}</Slab>
          {others && d.required ? <Slab><Button kind="secondary" title="Sign out everywhere else" busy={act.busy} onPress={signOutOthers} /></Slab> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
