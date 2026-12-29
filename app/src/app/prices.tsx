import { router } from 'expo-router';
import { View } from 'react-native';
import type { CoachPack } from '@/lib/coach';
import { money } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { figure, readPlans } from '@/lib/plans';
import { kindOf, type CoachPlan, type Selling, standing } from '@/lib/selling';
import { Body, Bone, Button, Head, Loaded, Name, Page, Row, Slab, Small, Strong, Title } from '@/ui/kit';
import { PlanGlyph } from '@/ui/plates';
import { Status } from '@/ui/status';
import { Studio } from '@/ui/trainer';
import { gap } from '@/ui/theme';

/** What the trainer sells, in their order. */
export default function Prices() {
  const list = useLoad<Selling>('/api/coach/plans', { keep: true }), packs = useLoad<{ packages: CoachPack[] }>('/api/billing/packages', { keep: true });
  const edit = (id: string) => router.push({ pathname: '/price/[id]', params: { id } });
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); void packs.refresh(); }}>
      <Head back title="Prices" line="Your website and the app change as soon as you save." />
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list} bones={<>{[0, 1, 2].map(i => <Slab key={i} style={{ gap: gap.m }}><Bone w="50%" h={24} /><Bone w="38%" h={40} /><Bone w="70%" h={14} /></Slab>)}</>}>{d => {
        const plans = readPlans(d).plans as CoachPlan[], sold = plans.filter(p => kindOf(p) !== 'free'), free = plans.find(p => kindOf(p) === 'free');
        return (
          <>
            {sold.map(p => <Sold key={p.id} plan={p} onPress={() => edit(p.id)} />)}
            <Slab><Button kind="secondary" title="Add a plan" disabled={d.canAdd === false} onPress={() => edit('new')} />{d.canAdd === false ? <Small style={{ marginTop: gap.s }}>You have as many plans as there is room for.</Small> : null}</Slab>
            {free ? <Slab style={{ paddingVertical: 0 }}><Row first title={free.name} detail={standing(free)} onPress={() => edit(free.id)} /></Slab> : null}
          </>
        );
      }}</Loaded>
      {packs.data ? (
        <Slab title="Packs" style={{ paddingBottom: 0 }}>
          <Small style={{ marginBottom: gap.s }}>Sessions paid for once, up front.</Small>
          {packs.data.packages.filter(p => p.active).map((p, i) => <Row key={p.id} first={!i} title={p.name} detail={`${p.listed === false ? 'Not on sale' : 'On sale'}. ${p.sessions} ${p.sessions === 1 ? 'session' : 'sessions'}, ${p.validDays} days to use ${p.sessions === 1 ? 'it' : 'them'}`} value={money(p.pricePence)} onPress={() => router.push({ pathname: '/pack/[id]', params: { id: p.id } })} />)}
          <Row first={!packs.data.packages.some(p => p.active)} title="Add a pack" onPress={() => router.push({ pathname: '/pack/[id]', params: { id: 'new' } })} />
        </Slab>
      ) : null}
      <Studio>Change the order, delete a plan or start again on the website.</Studio>
    </Page>
  );
}
/** A plan as people see it; the most popular one is the steel slab, as on the website and in the studio. */
function Sold({ plan: p, onPress }: { plan: CoachPlan; onPress: () => void }) {
  const { amount, words } = figure(p, null), lead = p.prices.find(x => x.text === p.priceText) ?? p.prices[0], more = p.prices.filter(x => x !== lead).map(x => x.text);
  return (
    <Slab tone={p.featured ? 'steel' : 'iron'} onPress={onPress} label={[`Change ${p.name}`, p.priceText, p.featured ? 'Most popular' : null, standing(p)].filter(Boolean).join('. ')} style={{ gap: gap.s }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: gap.m }}><PlanGlyph plates={p.plates} color={p.featured ? '#0A0A0A' : undefined} /><Name style={{ flex: 1, fontSize: 22, lineHeight: 28 }}>{p.name}</Name>{p.featured ? <Strong style={{ fontSize: 15 }}>Most popular</Strong> : null}</View>
      <Title size={amount ? 52 : 32} heading={false}>{amount ?? words}</Title>
      {amount || more.length ? <Body>{[amount ? words : null, ...more].filter(Boolean).join(' or ')}</Body> : null}
      <Small>{standing(p)}</Small>
    </Slab>
  );
}
