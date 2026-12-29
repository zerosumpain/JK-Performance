import { useState } from 'react';
import { Linking, Share, Text, View } from 'react-native';
import { post } from '@/lib/api';
import { useBack } from '@/lib/in-view';
import type { Second, SignedIn } from '@/lib/signin';
import { Button, Field, Head, Note, Slab, Small, Strong, useAction } from './kit';
import { gap, type } from './theme';

/** Fills a Page of slabs. A trainer's second step: the code from their authenticator app, or setting that up the first time. */
export function SecondStep({ second, onDone, onBack }: { second: Second; onDone: (r: SignedIn) => void | Promise<unknown>; onBack: () => void }) {
  const act = useAction(), { setup } = second;
  const [code, setCode] = useState(''), [out, setOut] = useState<(SignedIn & { backupCodes?: string[] }) | null>(null);
  if (out?.backupCodes) return <BackupCodes codes={out.backupCodes} onDone={() => onDone(out)} />;
  const send = () => act.run(async () => {
    const r = await post<SignedIn & { backupCodes?: string[] }>('/api/auth/second', { ticket: second.ticket, code: code.trim() }).catch(e => { setCode(''); throw e; });
    if (r.backupCodes) setOut(r); else await onDone(r);
  });
  const add = () => act.run(async () => {
    await Linking.openURL(setup!.uri).catch(() => { throw new Error('No authenticator app found on this phone. Install Google Authenticator or Microsoft Authenticator, then press this again.'); });
  });
  return (
    <>
      <Head back={onBack} size={40} title={setup ? 'Set up your sign-in code' : 'Enter your code'} line={setup ? "You look after people's health details and payments, so signing in on a new device takes a code from an authenticator app as well." : 'The 6-digit code for JK Performance in your authenticator app, or one of your backup codes.'} />
      {act.error ? <Note icon="person">{act.error}</Note> : null}
      {setup ? (
        <Slab style={{ gap: gap.l }}>
          <Button kind="secondary" title="Add to my authenticator app" onPress={add} />
          <View style={{ gap: gap.xs }}><Small>Or type this key into it</Small><Strong select style={{ letterSpacing: 1 }}>{setup.key}</Strong></View>
        </Slab>
      ) : null}
      <Slab style={{ gap: gap.l, flexGrow: 1 }}>
        <Field label={setup ? 'The 6-digit code it shows' : 'Code'} value={code} onChangeText={setCode} autoFocus={!setup} keyboardType={setup ? 'number-pad' : 'default'} autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} returnKeyType="go" onSubmitEditing={() => { if (code.trim()) void send(); }} />
        <Button title={setup ? 'Finish' : 'Sign in'} busy={act.busy} disabled={!code.trim()} onPress={send} />
      </Slab>
    </>
  );
}
const stay = () => {};
/** Shown once, so leaving takes the button that says they are saved. */
export function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void | Promise<unknown> }) {
  useBack(stay);
  const act = useAction();
  return (
    <>
      <Head size={40} title="Keep these safe" line="If you lose your phone, each of these signs you in once. Keep them somewhere other than this phone. You won't see them again." />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Slab style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: gap.m }}>{codes.map(x => <Text key={x} selectable style={[type.strong, { width: '50%', fontVariant: ['tabular-nums'] }]}>{x}</Text>)}</Slab>
      <Slab style={{ gap: gap.s, flexGrow: 1 }}>
        <Button kind="secondary" title="Save or send them" onPress={() => act.run(() => Share.share({ message: `JK Performance backup codes\n\n${codes.join('\n')}\n\nEach works once.` }))} />
        <Button title="I've saved them" busy={act.busy} onPress={() => act.run(async () => onDone())} />
      </Slab>
    </>
  );
}
