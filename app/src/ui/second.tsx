import { useState } from 'react';
import { Linking, Share, Text, View } from 'react-native';
import { post } from '@/lib/api';
import type { Second, SignedIn } from '@/lib/signin';
import { Body, Button, Card, Field, Label, Note, Serif, useAction } from './kit';
import { gap, type } from './theme';

/** A trainer's second step: the code from their authenticator app, or setting that up the first time. */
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
    <View style={{ gap: gap.xl }}>
      <Serif heading>{setup ? 'Set up your *sign-in code.*' : 'Enter your *code.*'}</Serif>
      <Body>{setup ? "You look after people's health details and payments, so signing in on a new device takes a code from an authenticator app as well." : 'The 6-digit code for JK Performance in your authenticator app, or one of your backup codes.'}</Body>
      {setup ? (
        <>
          <Button kind="secondary" title="Add to my authenticator app" onPress={add} />
          <Card style={{ gap: gap.s }}><Label>Or type this key into it</Label><Text selectable style={[type.body, { letterSpacing: 1 }]}>{setup.key}</Text></Card>
        </>
      ) : null}
      <Field label={setup ? 'The 6-digit code it shows' : 'Code'} value={code} onChangeText={setCode} autoFocus={!setup} keyboardType={setup ? 'number-pad' : 'default'} autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} returnKeyType="go" onSubmitEditing={() => { if (code.trim()) void send(); }} />
      {act.error ? <Note icon="person">{act.error}</Note> : null}
      <Button title={setup ? 'Finish' : 'Sign in'} busy={act.busy} disabled={!code.trim()} onPress={send} />
      <Button kind="quiet" title="Back" onPress={onBack} />
    </View>
  );
}
/** Shown once. */
export function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void | Promise<unknown> }) {
  const act = useAction();
  return (
    <View style={{ gap: gap.xl }}>
      <Serif heading>Keep these *safe.*</Serif>
      <Body>If you lose your phone, each of these signs you in once. Keep them somewhere other than this phone. You won't see them again.</Body>
      <Card style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: gap.m }}>{codes.map(x => <Text key={x} selectable style={[type.body, { width: '50%', fontVariant: ['tabular-nums'] }]}>{x}</Text>)}</Card>
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Button kind="secondary" title="Save or send them" onPress={() => act.run(() => Share.share({ message: `JK Performance backup codes\n\n${codes.join('\n')}\n\nEach works once.` }))} />
      <Button title="I've saved them" busy={act.busy} onPress={() => act.run(async () => onDone())} />
    </View>
  );
}
