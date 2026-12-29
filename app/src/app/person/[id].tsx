import { router, useLocalSearchParams } from 'expo-router';
import { Linking, View } from 'react-native';
import { API_URL } from '@/lib/api';
import { firstName, type Person, type PersonBilling } from '@/lib/coach';
import { dayOf, noon } from '@/lib/days';
import { balance, dayShort, time, when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Selling } from '@/lib/selling';
import { Avatar, Body, Bone, BoneRows, Button, Head, Loaded, Page, Read, Row, Slab, Strong, Title } from '@/ui/kit';
import { PlanGlyph } from '@/ui/plates';
import { Status } from '@/ui/status';
import { gap } from '@/ui/theme';

/** One client: what a trainer wants to know just before seeing them. */
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(), at = encodeURIComponent(id);
  const person = useLoad<Person>(`/api/coach/clients/${at}`, { keep: true }), bill = useLoad<PersonBilling>(`/api/coach/clients/${at}/billing`);
  const selling = useLoad<Pick<Selling, 'plans'>>('/api/coach/plans', { keep: true }), plan = selling.data?.plans.find(p => p.id === person.data?.client.plan);
  const name = person.data?.client.name, first = firstName(name);
  return (
    <Page refreshing={person.refreshing} onRefresh={() => { void person.refresh(); void bill.refresh(); }}>
      <Head back={() => (router.canGoBack() ? router.back() : router.replace('/clients'))} title={name ?? ' '} right={name ? <View style={{ marginRight: 12 }}><Avatar name={name} /></View> : null}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 30 }}>{plan ? <><PlanGlyph plates={plan.plates} /><Body>{plan.name}</Body></> : null}</View>
      </Head>
      <Status offline={person.offline && !!person.data} updates={false} />
      <Loaded from={person} bones={<><Slab tone="steel" style={{ gap: gap.l }}><Bone w="34%" h={16} /><Bone w="70%" h={36} /><Bone w="100%" h={56} /></Slab><BoneRows rows={4} title /></>}>{p => {
        const k = p.latestCheckin, packs = bill.data?.packages.filter(x => x.status === 'active' && x.left > 0) ?? [], b = p.nextBooking, w = p.nextWorkout;
        const said = k ? [k.note, k.win ? `Went well: ${k.win}` : null, k.struggle ? `Struggled with: ${k.struggle}` : null].filter(Boolean) as string[] : [];
        return (
          <>
            <Slab tone="steel" style={{ gap: gap.m }}>
              <Strong>Next session</Strong>
              <Title size={36} heading={false}>{b ? `${dayShort(b.start)}, ${time(b.start)}` : 'Nothing booked'}</Title>
              {b?.typeName ? <Body>{b.typeName}</Body> : null}
              <Button title={`Message ${first}`} onPress={() => router.push({ pathname: '/chat/[id]', params: { id, name: p.client.name } })} />
              <View style={{ flexDirection: 'row', gap: gap.xs }}>
                <View style={{ flex: 1 }}><Button small kind="secondary" title="Book" onPress={() => router.push({ pathname: '/book', params: { client: id } })} /></View>
                <View style={{ flex: 1 }}><Button small kind="secondary" title="Payment" onPress={() => router.push({ pathname: '/pay', params: { client: id } })} /></View>
              </View>
            </Slab>
            {p.profile?.injuries ? <Slab style={{ gap: gap.xs }}><Strong>Take care with</Strong><Read>{p.profile.injuries}</Read></Slab> : null}
            <Slab title="Training" style={{ paddingBottom: 0 }}>
              <Row first title={w?.title ?? 'No workout planned'} detail={w ? `${w.completedAt ? 'Done' : 'Next workout'}, ${dayShort(noon(w.date))}` : null} onPress={w?.id ? () => router.push({ pathname: '/lift/[id]', params: { id: w.id!, name: p.client.name } }) : undefined} />
              <Row title="Last trained" value={p.client.lastWorkoutAt ? when(p.client.lastWorkoutAt) : 'Not yet'} />
              <Row title="Workouts" detail="What is coming, and programmes" onPress={() => router.push({ pathname: '/training/[id]', params: { id, name: p.client.name } })} />
              {b ? <Row title="Next session" value={dayShort(b.start)} onPress={() => router.push({ pathname: '/session/[id]', params: { id: b.id, day: dayOf(b.start) } })} /> : null}
            </Slab>
            {k ? (
              <Slab title="Check-in" right={when(k.submittedAt)} style={{ gap: gap.m }}>
                <View style={{ flexDirection: 'row', gap: gap.xl }}>{([['Energy', k.energy], ['Sleep', k.sleep], ['Stress', k.stress]] as const).filter(x => x[1]).map(x => <View key={x[0]} accessible accessibilityLabel={`${x[0]} ${x[1]} out of 5`}><Title size={30} heading={false}>{String(x[1])}</Title><Body>{x[0]}</Body></View>)}</View>
                {k.pain?.length ? <Read>Sore: {k.pain.join(', ').toLowerCase()}</Read> : null}
                {said.map(s => <Read key={s}>{s}</Read>)}
              </Slab>
            ) : null}
            {p.goals.length ? <Slab title="Goals" style={{ paddingBottom: 0 }}>{p.goals.slice(0, 3).map((g, i) => <Row key={g.id} first={!i} title={g.title} detail={g.remainingLabel} />)}</Slab> : null}
            {bill.data ? (
              <Slab title="Money" style={{ paddingBottom: 0 }}>
                <Row first title="Account" value={balance(bill.data.balancePence)} />
                {packs.map(x => <Row key={x.id} title={x.name} detail={`Use by ${dayShort(noon(x.expiresOn))}`} value={`${x.left} left`} />)}
              </Slab>
            ) : null}
            <Slab style={{ paddingVertical: 0 }}><Row first title="Open on the website" detail="Notes, letters, plan and everything else" onPress={() => { void Linking.openURL(`${API_URL}/desk#/clients/${at}`); }} /></Slab>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
