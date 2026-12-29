import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { get, post, put } from '@/lib/api';
import { useLoad } from '@/lib/load';
import { readPlans } from '@/lib/plans';
import { bodyOf, draftOf, kindOf, newPrice, type CoachPlan, type PlanDraft, type PriceDraft, type Selling, unfinished, wholePlan } from '@/lib/selling';
import { changes, check, unsure } from '@/lib/stale';
import { Choices, Picks } from '@/ui/choices';
import { Body, Button, Empty, Field, Head, IconButton, Loaded, Note, Page, Slab, Small, Toggle, useAction } from '@/ui/kit';
import { Fold, Studio, useLeave } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const PATH = '/api/coach/plans';
const back = () => (router.canGoBack() ? router.back() : router.replace('/prices'));
/** One plan, or a new one: its name, price and words, and whether it is on sale. */
export default function PlanScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(), list = useLoad<Selling>(PATH);
  if (!list.data) return <Page><Head back={back} title={id === 'new' ? 'Add a plan' : ' '} size={40} /><Loaded from={list}>{() => null}</Loaded></Page>;
  const plan = (readPlans(list.data).plans as CoachPlan[]).find(p => p.id === id) ?? null;
  return plan || id === 'new' ? <Form key={id} plan={plan} all={list.data} /> : <Page><Head back={back} title="Plan" size={40} /><Empty title="It has gone" action="See your prices" onPress={back}>This plan was deleted.</Empty></Page>;
}

function Form({ plan: given, all }: { plan: CoachPlan | null; all: Selling }) {
  // As it was when it was opened: a later answer must not change what is being typed, or what is compared with.
  const [plan] = useState(given), [d, set] = useState<PlanDraft>(() => draftOf(plan)), act = useAction(), kind = kindOf(plan);
  const was = bodyOf(draftOf(plan), kind), body = bodyOf(d, kind), sent = plan ? changes(was, body) : body, changed = Object.keys(changes(was, body)).length > 0;
  const [leave, guard] = useLeave(changed, back);
  const on = <K extends keyof PlanDraft>(k: K) => (v: PlanDraft[K]) => { set(x => ({ ...x, [k]: v })); act.setError(null); };
  const price = (i: number, part: Partial<PriceDraft>) => on('prices')(d.prices.map((p, n) => (n === i ? { ...p, ...part } : p)));
  const save = () => act.run(async () => {
    const wrong = unfinished(d, kind, all.limits);
    if (wrong) throw new Error(wrong);
    if (plan) {
      await check('plan', async () => { const p = (readPlans(await get<Selling>(PATH)).plans as CoachPlan[]).find(x => x.id === plan.id); return p && bodyOf(draftOf(p), kindOf(p)); }, was, sent);
      await put(`${PATH}/${encodeURIComponent(plan.id)}`, sent);
    } else await post(PATH, body).catch(unsure('your prices'));
    back();
  });
  const word = (every: string) => all.frequencies.find(f => f.id === every)?.label ?? every;
  // As you go stands alone, so it is only there to pick while there is one price.
  const options = (every?: string) => all.frequencies.filter(f => f.id === every || (!d.prices.some(p => p.every === f.id) && (f.id !== 'adhoc' || (every && d.prices.length === 1)))).map(f => ({ id: f.id, name: f.label }));
  const next = options()[0], adhoc = d.prices[0]?.every === 'adhoc', sessions = d.features.includes('sessions');
  const per = [{ id: 'week', name: 'A week' }, { id: 'month', name: 'A month' }, ...(wholePlan(d) ? [{ id: 'plan', name: 'In the whole plan' }] : [])];

  return (
    <Page footer={<View style={{ gap: gap.m }}>{act.error ? <Note icon="price">{act.error}</Note> : null}<Button title={plan ? 'Save' : 'Add the plan'} busy={act.busy} disabled={!changed} onPress={save} /></View>}>
      {guard}
      <Head back={leave} size={40} title={plan ? plan.name : 'Add a plan'} line={plan?.inUse ? `${plan.inUse} ${plan.inUse === 1 ? 'person is' : 'people are'} on it. They keep the price they joined on.` : null} />
      <Slab style={{ gap: gap.l }}>
        <Field label="Name" value={d.name} onChangeText={on('name')} maxLength={30} placeholder="What you call it" />
        {kind === 'session' ? <><Field label="Price for one session, in pounds" value={d.session} onChangeText={on('session')} keyboardType="decimal-pad" placeholder="45" />
          <Choices across label="Most days a week" options={['1', '2', '3', '4', '5']} value={d.maxPerWeek - 1} onChange={i => on('maxPerWeek')(i + 1)} /></> : null}
        {kind === 'free' ? <Body>This is what someone has before they join. It is always free.</Body> : null}
      </Slab>
      {kind === 'plan' ? d.prices.map((p, i) => (
        <Slab key={p.every} title={d.prices.length > 1 ? word(p.every) : 'Price'} right={d.prices.length > 1 ? <IconButton name="trash" label={`Remove the ${word(p.every).toLowerCase()} price`} onPress={() => on('prices')(d.prices.filter((_, n) => n !== i))} /> : undefined} style={{ gap: gap.m }}>
          <Field label={p.every === 'adhoc' ? 'Price in pounds, if you want to show one' : 'Price in pounds'} value={p.amount} onChangeText={amount => price(i, { amount })} keyboardType="decimal-pad" placeholder={p.every === 'adhoc' ? 'Empty: people ask you' : '99'} />
          {p.every === 'adhoc' ? <Small>You agree each payment with them. Nothing is taken by itself.</Small> : null}
          <Fold first title="How often" value={p.every} options={options(p.every)} onChange={every => price(i, { every })} />
          {p.every === 'once' ? <><Field label={`How many ${p.unit}s it lasts`} value={p.count} onChangeText={count => price(i, { count })} keyboardType="number-pad" maxLength={3} /><Choices across options={['Weeks', 'Months']} value={p.unit === 'week' ? 0 : 1} onChange={n => price(i, { unit: n ? 'month' : 'week' })} /></> : null}
        </Slab>
      )) : null}
      {kind === 'plan' && next && !adhoc ? <Slab><Button kind="quiet" title="Add another way to pay" onPress={() => on('prices')([...d.prices, newPrice(['month', 'year', 'quarter'].find(x => options().some(o => o.id === x)) ?? next.id)])} /></Slab> : null}
      {kind === 'free' ? null : (
        <Slab style={{ paddingVertical: 0 }}>
          <Toggle first title="On sale" detail="Off: nobody new can join, and people on it keep it" value={d.listed} onChange={on('listed')} />
          <Toggle title="Most popular" detail="One plan at a time has the mark" value={d.featured} onChange={on('featured')} />
        </Slab>
      )}
      <Slab title="In your words" style={{ gap: gap.l }}>
        <Field label="In a few words" value={d.detail} onChangeText={on('detail')} maxLength={90} placeholder="A plan and weekly feedback" />
        <Field label="Who it is for" value={d.pitch} onChangeText={on('pitch')} maxLength={400} multiline />
        <Field label="Anything else they get, one on each line" value={d.lines} onChangeText={on('lines')} multiline placeholder="A plan for race day" />
      </Slab>
      <Slab title="What is in it" style={{ gap: gap.l }}>
        <Picks options={all.features.filter(f => kind !== 'session' || f.id !== 'sessions').map(f => ({ id: f.id, name: f.title }))} value={d.features}
          onChange={ids => { const has = kind === 'session' ? all.features.map(f => f.id).filter(f => f === 'sessions' || ids.includes(f)) : ids; set(x => ({ ...x, features: has, ...(has.includes('sessions') && !sessions ? { credits: adhoc ? '0' : '4' } : {}) })); act.setError(null); }} />
        {sessions && kind === 'plan' ? <><Field label="How many sessions with you" value={d.credits} onChangeText={on('credits')} keyboardType="number-pad" maxLength={3} /><Choices across options={per.map(x => x.name)} value={per.findIndex(x => x.id === d.creditsPer)} onChange={i => on('creditsPer')(per[i].id)} /></> : null}
        {!sessions && kind === 'plan' && all.features.some(f => f.id === 'sessions') ? <Small>Without 1:1 sessions in it, it sells on your website and not in the app.</Small> : null}
      </Slab>
      <Studio>{kind === 'plan' ? 'Which kinds of session it covers, the order and deleting it are on the website.' : 'The rest is on the website.'}</Studio>
    </Page>
  );
}
