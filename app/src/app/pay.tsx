import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { OfflineError, post } from '@/lib/api';
import { dueLine, matching, pence, type ClientRow, type How, type Pack, type PersonBilling } from '@/lib/coach';
import { dayShort, money, plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Invoice } from '@/lib/types';
import { Bar, Body, Button, Card, Field, Icon, Label, Loaded, Note, Page, Row, Serif, useAction } from '@/ui/kit';
import { gap, type } from '@/ui/theme';

/** What it's for: a bill they already have, a pack, or anything else. */
type For = { invoice: string } | { pack: string } | 'other';
const same = (a: For | null, b: For) => JSON.stringify(a) === JSON.stringify(b);

/** Who, what for, how. Nothing is charged here: it records money JK has been given, or sends the client a bill. */
export default function Pay() {
  const given = useLocalSearchParams<{ client?: string; invoice?: string }>();
  const people = useLoad<{ clients: ClientRow[] }>('/api/coach/clients', { keep: true });
  const packs = useLoad<{ packages: Pack[] }>('/api/billing/packages'), cards = useLoad<{ enabled: boolean }>('/api/payments');
  const [who, setWho] = useState(given.client ?? null), [find, setFind] = useState('');
  const bill = useLoad<PersonBilling>(who ? `/api/coach/clients/${encodeURIComponent(who)}/billing` : null);
  const [what, setWhat] = useState<For | null>(given.invoice ? { invoice: given.invoice } : null);
  const [words, setWords] = useState(''), [amount, setAmount] = useState('');
  const [how, setHow] = useState<How | null>(null), [done, setDone] = useState<Invoice | null>(null);
  const act = useAction(), sent = useRef({ key: '', id: '' });
  const close = () => (router.canGoBack() ? router.back() : router.replace('/money'));
  const name = people.data?.clients.find(p => p.id === who)?.name ?? '', first = plain(name).split(' ')[0] || 'They';

  if (done) {
    const link = how === 'link';
    return (
      <Page footer={<Button title="Done" onPress={close} />}>
        <Bar close onBack={close} />
        <Icon name="check" size={40} />
        <Serif heading size={34}>{link ? `Bill for ${money(done.outstandingPence)} *sent.*` : `${money(done.totalPence)} *paid.*`}</Serif>
        <Body>{link ? `${first} has it in their messages. It stays under Waiting to be paid until the money arrives.` : `${first} has a receipt in their messages.`}</Body>
      </Page>
    );
  }
  if (!who) {
    return (
      <Page>
        <Bar close title="Take payment" onBack={close} />
        <Serif heading size={30}>Who's *paying?*</Serif>
        <Loaded from={people}>{({ clients }) => {
          const shown = matching(clients, find);
          return (
            <>
              {clients.length > 8 ? <Field label="Find someone" value={find} onChangeText={setFind} autoCorrect={false} autoComplete="off" /> : null}
              {shown.length ? <Card style={{ paddingVertical: 0 }}>{shown.map((p, i) => <Row key={p.id} first={!i} title={p.name} onPress={() => setWho(p.id)} />)}</Card> : <Card><Body>Nobody by that name.</Body></Card>}
            </>
          );
        }}</Loaded>
      </Page>
    );
  }
  const owed = bill.data?.invoices.filter(v => v.status === 'issued' && v.outstandingPence > 0) ?? [], selling = packs.data?.packages.filter(p => p.active && p.pricePence > 0) ?? [];
  const total = !what ? null : what === 'other' ? pence(amount) : 'invoice' in what ? owed.find(v => v.id === what.invoice)?.outstandingPence ?? null : selling.find(p => p.id === what.pack)?.pricePence ?? null;
  const ready = !!total && !!how && (what !== 'other' || !!words.trim());
  const send = () => act.run(async () => {
    const body = { how, ...(what === 'other' ? { clientId: who, description: words.trim(), amountPence: total } : what && 'invoice' in what ? { invoiceId: what.invoice } : { clientId: who, packageId: (what as { pack: string }).pack }) };
    // The same payment keeps its id, so asking again after losing signal can't take it twice.
    const key = JSON.stringify(body);
    if (sent.current.key !== key) sent.current = { key, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` };
    try { setDone((await post<{ invoice: Invoice }>('/api/billing/take', { ...body, requestId: sent.current.id })).invoice); } catch (e) {
      throw e instanceof OfflineError ? new Error("No answer, so it may not have gone through. Press the button again when you have signal: it won't be counted twice.") : e;
    }
  });
  const pick = (f: For) => { setWhat(f); act.setError(null); };
  const chosen = (on: boolean) => (on ? <Icon name="check" size={20} /> : <View />);
  return (
    <Page footer={
      <View style={{ gap: gap.m }}>
        {act.error ? <Note icon="offline">{act.error}</Note> : null}
        <Button title={!total ? 'Take payment' : how === 'link' ? `Send a bill for ${money(total)}` : `Record ${money(total)}`} busy={act.busy} disabled={!ready} onPress={send} />
      </View>
    }>
      <Bar close title="Take payment" onBack={close} />
      <Card style={{ paddingVertical: 0 }}><Row first title={name || 'Client'} value={given.client ? null : 'Change'} right={null} onPress={given.client ? undefined : () => { setWho(null); setWhat(null); }} /></Card>
      <Loaded from={bill}>{() => (
        <Loaded from={packs}>{() => (
          <View style={{ gap: gap.m }}>
            <Label>What for</Label>
            <Card style={{ paddingVertical: 0 }}>
              {owed.map((v, i) => <Row key={v.id} first={!i} title={`Invoice ${v.number}`} detail={[money(v.outstandingPence), dueLine(v, dayShort)].filter(Boolean).join(' · ')} right={chosen(same(what, { invoice: v.id }))} onPress={() => pick({ invoice: v.id })} />)}
              {selling.map((p, i) => <Row key={p.id} first={!i && !owed.length} title={p.name} detail={money(p.pricePence)} right={chosen(same(what, { pack: p.id }))} onPress={() => pick({ pack: p.id })} />)}
              <Row first={!owed.length && !selling.length} title="Something else" right={chosen(what === 'other')} onPress={() => pick('other')} />
            </Card>
            {what === 'other' ? <><Field label="What is it?" value={words} onChangeText={setWords} maxLength={200} placeholder="One session" /><Field label="Amount in pounds" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="55" /></> : null}
          </View>
        )}</Loaded>
      )}</Loaded>
      {total ? (
        <View style={{ gap: gap.m }}>
          <Label>How</Label>
          <Card style={{ paddingVertical: 0 }}>
            {([['cash', 'Cash', null], ['bank', 'Bank transfer', "It's in your account"], ['card', 'Card', 'You took it on your own card machine'], ['link', 'Not paid yet: send a bill', cards.data?.enabled ? 'They can pay by card from their messages' : 'With your bank details, in their messages']] as [How, string, string | null][])
              .map(([k, t, d], i) => <Row key={k} first={!i} title={t} detail={d} right={chosen(how === k)} onPress={() => { setHow(k); act.setError(null); }} />)}
          </Card>
          {how && how !== 'link' ? <Text style={type.small}>{first} gets a receipt in their messages.</Text> : null}
        </View>
      ) : null}
    </Page>
  );
}
