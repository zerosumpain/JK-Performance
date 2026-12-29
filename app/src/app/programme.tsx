import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { post } from '@/lib/api';
import { firstName, many, type Programme } from '@/lib/coach';
import { addDays, noon } from '@/lib/days';
import { dayLong, dayShort, isoDay } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { unsure } from '@/lib/stale';
import { Body, Button, Empty, Head, Loaded, Note, Page, Row, Slab, Small, Toggle, useAction } from '@/ui/kit';
import { DayStrip } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const line = (p: Programme) => [many(p.weeks, 'week'), `${many(p.daysPerWeek, 'day')} a week`, many(p.workouts.length, 'workout')].join(', ');
/** Lay one of the trainer's programmes onto a client's days. */
export default function GiveProgramme() {
  const { client, name } = useLocalSearchParams<{ client: string; name?: string }>(), first = firstName(name) || 'They', today = isoDay(new Date());
  const list = useLoad<{ programs: Programme[] }>('/api/programs'), act = useAction();
  const [picked, setPicked] = useState<string | null>(null), [day, setDay] = useState(addDays(today, 1)), [now, setNow] = useState(false), [made, setMade] = useState<number | null>(null);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/training'));
  const give = () => act.run(async () => { setMade((await post<{ created: number }>(`/api/programs/${encodeURIComponent(picked!)}/assign`, { clientId: client, startDate: day, publish: now }).catch(unsure(`${first}'s workouts`))).created); });
  if (made !== null) {
    return (
      <Page footer={<Button title="Done" onPress={close} />}>
        <Head close back={close} title={`${many(made, 'workout')} added`} size={44} />
        <Slab><Body>{now ? `${first} can see them now.` : `Only you can see them. Send them to ${first} when you have looked them over.`}</Body></Slab>
      </Page>
    );
  }
  return (
    <Page footer={<View style={{ gap: gap.m }}>{act.error ? <Note icon="dumbbell">{act.error}</Note> : null}<Button title={picked ? `Start ${dayShort(noon(day))}` : 'Pick a programme'} busy={act.busy} disabled={!picked} onPress={give} /></View>}>
      <Head close back={close} title="Give a programme" size={40} line={name ? `To ${name}` : null} />
      <Loaded from={list}>{({ programs }) => (programs.length ? (
        <>
          <Slab style={{ paddingVertical: 0 }}>{programs.filter(p => !picked || p.id === picked).map((p, i) => <Row key={p.id} first={!i} title={p.name} detail={line(p)} right={picked ? <Small>Change</Small> : undefined} label={picked ? `${p.name}. Change` : undefined} onPress={() => { setPicked(picked ? null : p.id); act.setError(null); }} />)}</Slab>
          {picked ? <Slab title="First day" right={dayLong(noon(day))}><DayStrip day={day} min={today} onChange={setDay} /></Slab> : null}
          {picked ? <Slab style={{ paddingVertical: 0 }}><Toggle first title={`${first === 'They' ? 'They see' : `${first} sees`} it straight away`} detail="Off: only you see the workouts until you send them" value={now} onChange={setNow} /></Slab> : null}
        </>
      ) : <Empty title="No programmes yet">Write one on the website, under Workouts.</Empty>)}</Loaded>
    </Page>
  );
}
