import { router, useLocalSearchParams } from 'expo-router';
import { Linking, Text, View } from 'react-native';
import { API_URL } from '@/lib/api';
import type { Person, PersonBilling } from '@/lib/coach';
import { balance, dayShort, time, when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { Bar, Body, Button, Card, Label, Loaded, Page, Row } from '@/ui/kit';
import { gap, type } from '@/ui/theme';

/** One client: what a trainer wants to know just before seeing them. */
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(), at = encodeURIComponent(id);
  const person = useLoad<Person>(`/api/coach/clients/${at}`, { keep: true }), bill = useLoad<PersonBilling>(`/api/coach/clients/${at}/billing`);
  return (
    <Page refreshing={person.refreshing} onRefresh={() => { void person.refresh(); void bill.refresh(); }}>
      <Bar title={person.data?.client.name} onBack={() => (router.canGoBack() ? router.back() : router.replace('/clients'))} />
      <Loaded from={person}>{p => {
        const k = p.latestCheckin, packs = bill.data?.packages.filter(x => x.status === 'active' && x.left > 0) ?? [];
        const said = k ? [k.note, k.win ? `Went well: ${k.win}` : null, k.struggle ? `Struggled with: ${k.struggle}` : null].filter(Boolean) as string[] : [];
        return (
          <>
            <View style={{ flexDirection: 'row', gap: gap.m }}>
              <View style={{ flex: 1 }}><Button title="Message" onPress={() => router.push({ pathname: '/chat/[id]', params: { id, name: p.client.name } })} /></View>
              <View style={{ flex: 1 }}><Button kind="secondary" title="Take payment" onPress={() => router.push({ pathname: '/pay', params: { client: id } })} /></View>
            </View>
            <Section title="Training">
              <Row first title="Next workout" value={p.nextWorkout?.title ?? 'None planned'} detail={p.nextWorkout ? dayShort(`${p.nextWorkout.date}T12:00:00Z`) : null} />
              {p.nextBooking ? <Row title="Next session" value={`${dayShort(p.nextBooking.start)}, ${time(p.nextBooking.start)}`} /> : null}
              <Row title="Last trained" value={p.client.lastWorkoutAt ? when(p.client.lastWorkoutAt) : 'Not yet'} />
              {p.profile?.injuries ? <Row title="Take care with" detail={p.profile.injuries} /> : null}
            </Section>
            {k ? (
              <View style={{ gap: gap.m }}>
                <Label>{`Check-in · ${when(k.submittedAt)}`}</Label>
                <Card style={{ gap: gap.m }}>
                  <Text style={type.body}>{[['Energy', k.energy], ['Sleep', k.sleep], ['Stress', k.stress]].filter(x => x[1]).map(x => `${x[0]} ${x[1]}/5`).join('  ·  ')}</Text>
                  {k.pain?.length ? <Text style={type.body}>Sore: {k.pain.join(', ').toLowerCase()}</Text> : null}
                  {said.map(s => <Body key={s}>{s}</Body>)}
                </Card>
              </View>
            ) : null}
            {p.goals.length ? <Section title="Goals">{p.goals.slice(0, 3).map((g, i) => <Row key={g.id} first={!i} title={g.title} detail={g.remainingLabel} />)}</Section> : null}
            {bill.data ? (
              <Section title="Money">
                <Row first title="Account" value={balance(bill.data.balancePence)} />
                {packs.map(x => <Row key={x.id} title={x.name} detail={`Use by ${dayShort(`${x.expiresOn}T12:00:00Z`)}`} value={`${x.left} left`} />)}
              </Section>
            ) : null}
            <Button kind="quiet" title="Open on the website" arrow onPress={() => Linking.openURL(`${API_URL}/desk#/clients/${at}`)} />
          </>
        );
      }}</Loaded>
    </Page>
  );
}
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <View style={{ gap: gap.m }}><Label>{title}</Label><Card style={{ paddingVertical: 0 }}>{children}</Card></View>;
