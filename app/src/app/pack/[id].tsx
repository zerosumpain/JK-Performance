import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { get, post, put } from '@/lib/api';
import { bookable, type CoachPack, pence } from '@/lib/coach';
import { useLoad } from '@/lib/load';
import { pounds } from '@/lib/selling';
import { changes, check, unsure } from '@/lib/stale';
import type { SessionType } from '@/lib/types';
import { Picks } from '@/ui/choices';
import { Button, Empty, Field, Head, Loaded, Note, Page, Slab, Small, Toggle, useAction } from '@/ui/kit';
import { Studio, useLeave } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const PATH = '/api/billing/packages';
const back = () => (router.canGoBack() ? router.back() : router.replace('/prices'));
type Draft = { name: string; description: string; sessions: string; price: string; validDays: string; listed: boolean };
const draftOf = (p: CoachPack | null): Draft => ({ name: p?.name ?? '', description: p?.description ?? '', sessions: String(p?.sessions ?? 10), price: pounds(p?.pricePence), validDays: String(p?.validDays ?? 90), listed: p?.listed ?? true });
const bodyOf = (d: Draft) => ({ name: d.name.trim(), description: d.description.trim(), sessions: Number(d.sessions), pricePence: pence(d.price), validDays: Number(d.validDays), listed: d.listed });
const whole = (n: number, most: number) => Number.isInteger(n) && n >= 1 && n <= most;

/** Sessions paid for once, up front. */
export default function PackScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(), list = useLoad<{ packages: CoachPack[] }>(PATH);
  if (!list.data) return <Page><Head back={back} title={id === 'new' ? 'Add a pack' : ' '} size={40} /><Loaded from={list}>{() => null}</Loaded></Page>;
  const pack = list.data.packages.find(p => p.id === id) ?? null;
  return pack || id === 'new' ? <Form pack={pack} /> : <Page><Head back={back} title="Pack" size={40} /><Empty title="It has gone" action="See your prices" onPress={back}>This pack was removed.</Empty></Page>;
}
function Form({ pack: given }: { pack: CoachPack | null }) {
  const [pack] = useState(given), [d, set] = useState(() => draftOf(pack)), act = useAction();
  const types = useLoad<{ types: SessionType[] }>(pack ? null : '/api/session-types', { keep: true }), [good, setGood] = useState<string[]>([]);
  const was = bodyOf(draftOf(pack)), body = bodyOf(d), sent = pack ? changes(was, body) : { ...body, types: good.length ? good : null }, changed = Object.keys(changes(was, body)).length > 0;
  const [leave, guard] = useLeave(changed, back);
  const on = <K extends keyof Draft>(k: K) => (v: Draft[K]) => { set(x => ({ ...x, [k]: v })); act.setError(null); };
  const save = () => act.run(async () => {
    if (!body.name) throw new Error('Give the pack a name.');
    if (!body.pricePence) throw new Error('Put in a price in pounds, like 200 or 59.50.');
    if (!whole(body.sessions, 200)) throw new Error('Say how many sessions are in it, from 1 to 200.');
    if (!whole(body.validDays, 1000)) throw new Error('Say how many days they have to use them, from 1 to 1,000.');
    if (pack) {
      await check('pack', async () => { const p = (await get<{ packages: CoachPack[] }>(PATH)).packages.find(x => x.id === pack.id); return p && bodyOf(draftOf(p)); }, was, sent);
      await put(`${PATH}/${encodeURIComponent(pack.id)}`, sent);
    } else await post(PATH, sent).catch(unsure('your prices'));
    back();
  });
  return (
    <Page footer={<View style={{ gap: gap.m }}>{act.error ? <Note icon="price">{act.error}</Note> : null}<Button title={pack ? 'Save' : 'Add the pack'} busy={act.busy} disabled={!changed} onPress={save} /></View>}>
      {guard}
      <Head back={leave} size={40} title={pack ? pack.name : 'Add a pack'} line={pack ? pack.sold ? `${pack.sold} sold. People who have it keep what they bought.` : 'None sold yet.' : null} />
      <Slab style={{ gap: gap.l }}>
        <Field label="Name" value={d.name} onChangeText={on('name')} maxLength={80} placeholder="Ten sessions" />
        <Field label="Price in pounds" value={d.price} onChangeText={on('price')} keyboardType="decimal-pad" placeholder="450" />
        <Field label="How many sessions" value={d.sessions} onChangeText={on('sessions')} keyboardType="number-pad" maxLength={3} />
        <Field label="Days to use them" value={d.validDays} onChangeText={on('validDays')} keyboardType="number-pad" maxLength={4} />
        <Field label="In a few words, if you like" value={d.description} onChangeText={on('description')} maxLength={300} />
        {!pack && types.data ? <View style={{ gap: gap.s }}><Picks label="Good for" options={bookable(types.data.types).map(t => ({ id: t.id, name: t.name }))} value={good} onChange={setGood} /><Small>Pick none and it is good for any of them.</Small></View> : null}
      </Slab>
      <Slab style={{ paddingVertical: 0 }}><Toggle first title="On sale" detail="On your website and in the app" value={d.listed} onChange={on('listed')} /></Slab>
      <Studio>{pack ? 'What it is good for, and removing it, are on the website.' : 'The rest is on the website.'}</Studio>
    </Page>
  );
}
