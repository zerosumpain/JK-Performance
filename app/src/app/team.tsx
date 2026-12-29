import { router } from 'expo-router';
import { useState } from 'react';
import { ApiError, del, post } from '@/lib/api';
import { useLoad } from '@/lib/load';
import { useSession } from '@/lib/session';
import { Choices } from '@/ui/choices';
import { confirm } from '@/ui/confirm';
import { BoneRows, Button, Field, Head, Loaded, Note, Page, Row, Slab, Small, useAction } from '@/ui/kit';
import { gap } from '@/ui/theme';

type Trainer = { id: string; name: string; email: string | null; clients: number; you: boolean; main?: boolean; admin?: boolean };
type Team = { coaches: Trainer[]; emails: { email: string; source: 'server' | 'settings'; joined: boolean; admin?: boolean }[] };
type Ask = 'add' | 'admin' | 'hand-over' | 'remove';
const clients = (n: number) => `${n} ${n === 1 ? 'client' : 'clients'}`;
const what = (t: Trainer) => (t.main ? `Main trainer, ${clients(t.clients)}` : t.admin ? 'Full admin' : clients(t.clients));

/** Who works here. A full admin shares everything with the main trainer; anyone else has only their own clients. */
export default function TeamScreen() {
  const team = useLoad<Team>('/api/coach/team'), act = useAction(), { reload } = useSession();
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [said, setSaid] = useState<string | null>(null);
  const [open, setOpen] = useState<Trainer | null>(null), [ask, setAsk] = useState<Ask | null>(null), [full, setFull] = useState(false);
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

  if (ask) {
    const to = email.trim(), name = open?.name ?? to, main = team.data?.coaches.find(t => t.main);
    const words: Record<Ask, { title: string; line: string; button: string; said: string }> = {
      add: { title: 'Give full admin?', line: `${to} will see and change everything you can, including clients, money and who works here. If they use the app as a client now, that account becomes their admin account.`,
        button: 'Add full admin', said: `${to} is added. They get full admin when they sign in with it.` },
      admin: { title: 'Give full admin?', line: `${name} will see and change everything you can, including clients, money and who works here. ${open?.clients ? `Their ${clients(open.clients)} and what they made join yours.` : 'What they made joins yours.'} Where you both have a price or setting, yours stays.`,
        button: `Make ${name} a full admin`, said: `${name} is now a full admin.` },
      'hand-over': { title: open?.you ? 'Become the main trainer?' : 'Change the main trainer?', line: `Clients see ${open?.you ? 'your' : `${name}'s`} name as their coach, and new sign-ups go to ${open?.you ? 'you' : 'them'}. ${main?.you ? 'You stay' : `${main?.name ?? 'The main trainer'} stays`} a full admin and still ${main?.you ? 'see' : 'sees'} everything. You can change it back.`,
        button: open?.you ? 'Become the main trainer' : `Make ${name} the main trainer`, said: '' },
      remove: { title: 'Remove this trainer?', line: `${name}'s account is deleted and they are signed out everywhere. ${open?.admin ? 'Everything they worked on stays here.' : `Their ${clients(open?.clients ?? 0)} and everything they made here come to you.`}`,
        button: `Remove ${name}`, said: `${name} is no longer a trainer.` },
    };
    const w = words[ask];
    const go = () => act.run(async () => {
      if (ask === 'add') await post('/api/coach/team', { email: to, promote: true, admin: true, code: code.trim() });
      else await post(`/api/coach/team/${encodeURIComponent(open!.id)}/${ask}`, { code: code.trim(), ...(ask === 'admin' ? { admin: true } : {}) });
      if (ask === 'add') { setEmail(''); setFull(false); }
      close();
      if (ask === 'hand-over') { await reload(); router.replace('/day'); } else { setSaid(w.said); await team.reload(); }
    });
    return (
      <Page>
        <Head back={close} size={40} title={w.title} line={w.line} />
        <Slab style={{ gap: gap.l }}>
          <Field label="Code from your authenticator app" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} />
          {act.error ? <Note icon="person">{act.error}</Note> : null}
          <Button title={w.button} busy={act.busy} disabled={!code.trim()} onPress={go} />
          <Button kind="quiet" title="Cancel" onPress={close} />
        </Slab>
      </Page>
    );
  }
  if (open) {
    const off = () => confirm(`Take full admin away from ${open.name}?`, 'They stay a trainer, with no clients. Everything they worked on stays here.', 'Take it away', () => { void act.run(async () => {
      await post(`/api/coach/team/${encodeURIComponent(open.id)}/admin`, { admin: false }); setSaid(`${open.name} is no longer a full admin.`); close(); await team.reload(); }); });
    return (
      <Page>
        <Head back={close} title={open.name} size={44} line={[open.email, what(open)].filter(Boolean).join('. ')} />
        {act.error ? <Note icon="person">{act.error}</Note> : null}
        <Slab style={{ paddingVertical: 0 }}>
          {open.admin ? <Row first title={open.you ? 'Become the main trainer' : 'Make them the main trainer'} detail="The name clients see. You both keep full admin" onPress={() => setAsk('hand-over')} />
            : <Row first title="Make full admin" detail="They see and change everything you can" onPress={() => setAsk('admin')} />}
          {open.admin && !open.you ? <Row title="Take full admin away" onPress={off} /> : null}
          {open.you ? null : <Row danger title="Remove" onPress={() => setAsk('remove')} />}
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
            <Slab style={{ paddingVertical: 0 }}>{d.coaches.map((t, i) => <Row key={t.id} first={!i} title={t.you ? `${t.name} (you)` : t.name} detail={[t.email, what(t)].filter(Boolean).join('. ')} onPress={t.main || (t.you && !t.admin) ? undefined : () => { setSaid(null); act.setError(null); setOpen(t); }} />)}</Slab>
            {waiting.length ? <Slab title="Waiting to sign in" style={{ paddingBottom: 0 }}>{waiting.map((e, i) => <Row key={e.email} first={!i} title={e.email} detail={e.admin ? 'Full admin' : null} value={e.source === 'settings' ? 'Remove' : null}
              onPress={e.source === 'settings' ? () => confirm(`Remove ${e.email}?`, "They won't become a trainer if they sign in with it.", 'Remove', () => { void act.run(async () => { await del(`/api/coach/team/${encodeURIComponent(e.email)}`); setSaid(null); await team.reload(); }); }) : undefined} />)}</Slab> : null}
            <Slab title="Add a trainer" style={{ gap: gap.l }}>
              <Field label="Their email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="off" maxLength={254} placeholder="name@example.com" />
              <Choices label="What can they see?" options={['Only their own clients', 'Everything, as a full admin']} value={full ? 1 : 0} onChange={i => setFull(i === 1)} />
              <Button title="Add" busy={act.busy} disabled={!email.trim()} onPress={() => { setSaid(null); act.setError(null); if (full) { setCode(''); setAsk('add'); return undefined; } return add(); }} />
              <Small>The email on their Apple or Google account. With Apple, they must choose Share My Email. You can change what they see here later.</Small>
            </Slab>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
