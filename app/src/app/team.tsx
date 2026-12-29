import { router } from 'expo-router';
import { useState } from 'react';
import { ApiError, del, post } from '@/lib/api';
import { useLoad } from '@/lib/load';
import { confirm } from '@/ui/confirm';
import { BoneRows, Button, Field, Head, Loaded, Note, Page, Row, Slab, Small, useAction } from '@/ui/kit';
import { gap } from '@/ui/theme';

type Trainer = { id: string; name: string; email: string | null; clients: number; you: boolean };
type Team = { coaches: Trainer[]; emails: { email: string; source: 'server' | 'settings'; joined: boolean }[] };
const clients = (n: number) => `${n} ${n === 1 ? 'client' : 'clients'}`;

/** The main trainer adds another by email, and can hand the whole business over once they've signed in. */
export default function TeamScreen() {
  const team = useLoad<Team>('/api/coach/team'), act = useAction();
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [said, setSaid] = useState<string | null>(null);
  const [open, setOpen] = useState<Trainer | null>(null), [ask, setAsk] = useState<'hand-over' | 'remove' | null>(null);
  const close = () => { setOpen(null); setAsk(null); setCode(''); act.setError(null); };

  const add = (promote = false): Promise<unknown> => act.run(async () => {
    const to = email.trim();
    try { await post('/api/coach/team', { email: to, promote }); } catch (e) {
      if (e instanceof ApiError && e.status === 409 && !promote) { confirm('Make this client a trainer?', e.message, 'Make them a trainer', () => { setTimeout(() => { void add(true); }, 0); }, false); return; }
      throw e;
    }
    setEmail(''); setSaid(`${to} is added. They become a trainer when they sign in with it.`);
    await team.reload();
  });

  if (open && ask) {
    const over = ask === 'hand-over';
    const go = () => act.run(async () => {
      await post(`/api/coach/team/${encodeURIComponent(open.id)}/${ask}`, { code: code.trim() });
      close();
      if (over) router.replace('/day'); else { setSaid(`${open.name} is no longer a trainer.`); await team.reload(); }
    });
    return (
      <Page>
        <Head back={close} size={40} title={over ? 'Hand everything over?' : 'Remove this trainer?'} line={over ? `${open.name} gets all your clients, workouts, prices, invoices and messages, and new sign-ups go to them. You stay a trainer, with no clients. Only ${open.name} can give it back.`
          : `${open.name}'s account is deleted and they are signed out everywhere. Their ${clients(open.clients)} and everything they made here come to you.`} />
        <Slab style={{ gap: gap.l }}>
          <Field label="Code from your authenticator app" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} />
          {act.error ? <Note icon="person">{act.error}</Note> : null}
          <Button title={over ? `Hand over to ${open.name}` : `Remove ${open.name}`} busy={act.busy} disabled={!code.trim()} onPress={go} />
          <Button kind="quiet" title="Cancel" onPress={close} />
        </Slab>
      </Page>
    );
  }
  if (open) {
    return (
      <Page>
        <Head back={close} title={open.name} size={44} line={[open.email, clients(open.clients)].filter(Boolean).join('. ')} />
        <Slab style={{ paddingVertical: 0 }}>
          <Row first title="Hand everything over" detail="They become the main trainer" onPress={() => setAsk('hand-over')} />
          <Row danger title="Remove" onPress={() => setAsk('remove')} />
        </Slab>
      </Page>
    );
  }
  return (
    <Page refreshing={team.refreshing} onRefresh={() => { void team.refresh(); }} news={said ?? act.error}>
      <Head back={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} title="Trainers" />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error ? <Note icon="person">{act.error}</Note> : null}
      <Loaded from={team} bones={<BoneRows rows={2} />}>{d => {
        const waiting = d.emails.filter(e => !e.joined);
        return (
          <>
            <Slab style={{ paddingVertical: 0 }}>{d.coaches.map((t, i) => <Row key={t.id} first={!i} title={t.you ? `${t.name} (you)` : t.name} detail={[t.email, clients(t.clients)].filter(Boolean).join('. ')} onPress={t.you ? undefined : () => { setSaid(null); act.setError(null); setOpen(t); }} />)}</Slab>
            {waiting.length ? <Slab title="Waiting to sign in" style={{ paddingBottom: 0 }}>{waiting.map((e, i) => <Row key={e.email} first={!i} title={e.email} value={e.source === 'settings' ? 'Remove' : null}
              onPress={e.source === 'settings' ? () => confirm(`Remove ${e.email}?`, "They won't become a trainer if they sign in with it.", 'Remove', () => { void act.run(async () => { await del(`/api/coach/team/${encodeURIComponent(e.email)}`); setSaid(null); await team.reload(); }); }) : undefined} />)}</Slab> : null}
            <Slab title="Add a trainer" style={{ gap: gap.l }}>
              <Field label="Their email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="off" maxLength={254} placeholder="name@example.com" />
              <Button title="Add" busy={act.busy} disabled={!email.trim()} onPress={() => { setSaid(null); return add(); }} />
              <Small>The email on their Apple or Google account. With Apple, they must choose Share My Email. Once they've signed in, open them here to hand everything over.</Small>
            </Slab>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
