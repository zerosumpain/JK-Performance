import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { OfflineError, post } from '@/lib/api';
import { dueLine, pence, type ClientRow, type How, type Pack, type PersonBilling } from '@/lib/coach';
import { dayShort, money, plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Invoice } from '@/lib/types';
import { Body, BoneRows, Button, Field, Head, Icon, Loaded, Note, Page, Row, Slab, Small, useAction } from '@/ui/kit';
import { People } from '@/ui/trainer';
import { gap } from '@/ui/theme';

/** What it's for: a bill they already have, a pack, or anything else. */
type For = { invoice: string } | { pack: string } | 'other';
const same = (a: For | null, b: For) => JSON.stringify(a) === JSON.stringify(b);

/** Who, what for, how. Nothing is charged here: it records money JK has been given, or sends the client a bill. */
export default function Pay() {
  const given = useLocalSearchParams<{ client?: string; invoice?: string }>();
  const people = useLoad<{ clients: ClientRow[] }>('/api/coach/clients', { keep: true });
  const packs = useLoad<{ packages: Pack[] }>('/api/billing/packages'), cards = useLoad<{ enabled: boolean }>('/api/payments');
  const [who, setWho] = useState(given.client ?? null);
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
        <Head close back={close} size={52} title={link ? `Bill for ${money(done.outstandingPence)} sent` : `${money(done.totalPence)} paid`} />
        <Slab style={{ gap: gap.m }}><Icon name="check" size={32} /><Body>{link ? `${first} has it in their messages. It stays under Waiting to be paid until the money arrives.` : `${first} has a receipt in their messages.`}</Body></Slab>
      </Page>
    );
  }
  if (!who) {
    return (
      <Page>
        <Head close back={close} title="Who's paying?" size={40} />
        <Loaded from={people} bones={<BoneRows rows={7} left />}>{({ clients }) => <People clients={clients} onPick={p => setWho(p.id)} />}</Loaded>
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
  const chosen = (on: boolean) => (on ? <Icon name="check" /> : <View />);
  const said = (words: string, on: boolean) => (on ? `${words}, chosen` : words);
  return (
    <Page footer={
      <View style={{ gap: gap.m }}>
        {act.error ? <Note icon="offline">{act.error}</Note> : null}
        <Button title={!total ? 'Take payment' : how === 'link' ? `Send a bill for ${money(total)}` : `Record ${money(total)}`} busy={act.busy} disabled={!ready} onPress={send} />
      </View>
    }>
      <Head close back={close} title="Take payment" size={40} />
      <Slab style={{ paddingVertical: 0 }}><Row first title={name || 'Client'} right={given.client ? null : <Small>Change</Small>} onPress={given.client ? undefined : () => { setWho(null); setWhat(null); }} /></Slab>
      <Loaded from={bill}>{() => (
        <Loaded from={packs}>{() => (
          <Slab title="What for" style={{ paddingBottom: what === 'other' ? undefined : 0 }}>
            {owed.map((v, i) => <Row key={v.id} first={!i} title={`Invoice ${v.number}`} detail={[money(v.outstandingPence), dueLine(v, dayShort)].filter(Boolean).join('. ')} right={chosen(same(what, { invoice: v.id }))} label={said(`Invoice ${v.number}, ${money(v.outstandingPence)}`, same(what, { invoice: v.id }))} onPress={() => pick({ invoice: v.id })} />)}
            {selling.map((p, i) => <Row key={p.id} first={!i && !owed.length} title={p.name} detail={money(p.pricePence)} right={chosen(same(what, { pack: p.id }))} label={said(`${p.name}, ${money(p.pricePence)}`, same(what, { pack: p.id }))} onPress={() => pick({ pack: p.id })} />)}
            <Row first={!owed.length && !selling.length} title="Something else" right={chosen(what === 'other')} label={said('Something else', what === 'other')} onPress={() => pick('other')} />
            {what === 'other' ? <View style={{ gap: gap.l, paddingTop: gap.s }}><Field label="What is it?" value={words} onChangeText={setWords} maxLength={200} placeholder="One session" /><Field label="Amount in pounds" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="55" /></View> : null}
          </Slab>
        )}</Loaded>
      )}</Loaded>
      {total ? (
        <Slab title="How" style={{ paddingBottom: 0 }}>
          {([['cash', 'Cash', null], ['bank', 'Bank transfer', "It's in your account"], ['card', 'Card', 'You took it on your own card machine'], ['link', 'Not paid yet: send a bill', cards.data?.enabled ? 'They can pay by card from their messages' : 'With your bank details, in their messages']] as [How, string, string | null][])
            .map(([k, t, d], i) => <Row key={k} first={!i} title={t} detail={d} right={chosen(how === k)} label={said([t, d].filter(Boolean).join(', '), how === k)} onPress={() => { setHow(k); act.setError(null); }} />)}
          {how && how !== 'link' ? <Small style={{ paddingBottom: gap.l }}>{first} gets a receipt in their messages.</Small> : null}
        </Slab>
      ) : null}
    </Page>
  );
}
