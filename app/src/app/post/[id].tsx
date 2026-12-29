import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { del, get, post, put } from '@/lib/api';
import { many, type OwnPost } from '@/lib/coach';
import { addDays, noon } from '@/lib/days';
import { dayShort, isoDay } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { APPLIES, bodyOf, draftOf, type Kind, KIND, type PostDraft, unfinished } from '@/lib/posts';
import { changes, check, unsure } from '@/lib/stale';
import { Choices } from '@/ui/choices';
import { confirm } from '@/ui/confirm';
import { Button, Empty, Field, Head, Loaded, Note, Page, Read, Slab, Small, Strong, Toggle, useAction } from '@/ui/kit';
import { DayStrip, Fold, useLeave } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const PATH = '/api/news', KINDS = Object.keys(KIND) as Kind[], EG: Record<Kind, string> = { news: 'New studio hours', event: 'Saturday park workout', offer: 'January offer' };
const back = () => (router.canGoBack() ? router.back() : router.replace('/posts'));
export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(), list = useLoad<{ news: OwnPost[] }>(PATH);
  if (id !== 'new' && !list.data) return <Page><Head back={back} title=" " size={40} /><Loaded from={list}>{() => null}</Loaded></Page>;
  const p = list.data?.news.find(x => x.id === id) ?? null;
  return p || id === 'new' ? <Form p={p} /> : <Page><Head back={back} title="Post" size={40} /><Empty title="It has gone" action="See your news" onPress={back}>This post was taken down.</Empty></Page>;
}
function Form({ p: given }: { p: OwnPost | null }) {
  const [p] = useState(given), today = isoDay(new Date()), [d, set] = useState(() => draftOf(p, addDays(today, 7))), act = useAction();
  const was = bodyOf(draftOf(p, d.day), p), body = bodyOf(d, p), changed = p ? Object.keys(changes(was, body)).length > 0 : !!(d.title.trim() || d.body.trim());
  const [leave, guard] = useLeave(changed, back), path = p ? `${PATH}/${encodeURIComponent(p.id)}` : PATH;
  const on = <K extends keyof PostDraft>(k: K) => (v: PostDraft[K]) => { set(x => ({ ...x, [k]: v })); act.setError(null); };
  const sure = (sent: object) => check('post', async () => { const x = (await get<{ news: OwnPost[] }>(PATH)).news.find(y => y.id === p!.id); return x && bodyOf(draftOf(x, d.day), x); }, was, sent);
  const save = () => act.run(async () => {
    const wrong = unfinished(d, p);
    if (wrong) throw new Error(wrong);
    if (p) { const sent = changes(was, body); await sure(sent); await put(path, sent); } else await post(PATH, body).catch(unsure('your news'));
    back();
  });
  const coming = p?.event?.going?.length ?? 0, live = !!p && !p.over && p.kind !== 'news', event = d.kind === 'event' && (!p || 'start' in body);
  const down = () => confirm('Take it down?', !live ? 'It goes from the app straight away.' : p!.kind === 'offer' ? 'The offer ends now, and prices go back to normal.' : `The event is cancelled${coming ? `, and ${many(coming, 'person is', 'people are')} told` : ''}.`, 'Take down', () => { void act.run(async () => { await sure({}); await del(path); back(); }); });
  return (
    <Page footer={<View style={{ gap: gap.m }}>{act.error ? <Note icon="news">{act.error}</Note> : null}<Button title={p ? 'Save' : 'Post it'} busy={act.busy} disabled={!changed} onPress={save} /></View>}>
      {guard}
      <Head back={leave} size={40} title={p ? KIND[p.kind] : 'Write something'} line={p?.over ? 'This one is over.' : null} />
      <Slab style={{ gap: gap.l }}>
        {p ? null : <Choices across options={KINDS.map(k => KIND[k])} value={KINDS.indexOf(d.kind)} onChange={i => on('kind')(KINDS[i])} />}
        <Field label="Title" value={d.title} onChangeText={on('title')} maxLength={80} placeholder={EG[d.kind]} />
        <Field label="Message" value={d.body} onChangeText={on('body')} maxLength={1000} multiline />
      </Slab>
      {event ? (
        <>
          <Slab title="Which day" right={dayShort(noon(d.day))}><DayStrip day={d.day} min={today} onChange={on('day')} /></Slab>
          <Slab style={{ gap: gap.l }}>
            <View style={{ flexDirection: 'row', gap: gap.m }}><View style={{ flex: 1 }}><Field label="Starts" value={d.from} onChangeText={on('from')} maxLength={8} autoCorrect={false} /></View><View style={{ flex: 1 }}><Field label="Ends" value={d.to} onChangeText={on('to')} maxLength={8} autoCorrect={false} /></View></View>
            <Field label="Where" value={d.location} onChangeText={on('location')} maxLength={80} placeholder="The park" />
            <Field label="Places" value={d.places} onChangeText={on('places')} keyboardType="number-pad" maxLength={3} />
            {p ? <Small>{`${many(coming, 'person', 'people')} coming${coming ? `: ${p.event!.going!.map(g => g.name).join(', ')}. They are told if the time or place changes` : ''}.`}</Small> : null}
          </Slab>
        </>
      ) : null}
      {d.kind === 'offer' && !p ? (
        <>
          <Slab style={{ gap: gap.l }}>
            <Choices across label="Take off" options={['A percentage', 'An amount']} value={d.off === 'percent' ? 0 : 1} onChange={i => on('off')(i ? 'fixed' : 'percent')} />
            <Field label={d.off === 'percent' ? 'Percent off' : 'Pounds off'} value={d.amount} onChangeText={on('amount')} keyboardType="decimal-pad" placeholder="20" maxLength={8} />
            <Fold title="What it is on" value={d.appliesTo} options={Object.entries(APPLIES).map(([id, name]) => ({ id, name }))} onChange={x => on('appliesTo')(x as PostDraft['appliesTo'])} />
          </Slab>
          <Slab title="Last day" right={dayShort(noon(d.endsOn))}><DayStrip day={d.endsOn} min={today} onChange={on('endsOn')} /></Slab>
          <Slab><Small>The lower price shows by itself, once for each person. A plan paid by the session is left out.</Small></Slab>
        </>
      ) : null}
      {p?.offer ? <Slab style={{ gap: gap.xs }}><Strong>{p.offer.label}</Strong><Read>{`${APPLIES[p.offer.appliesTo]}${p.offer.endsOn ? `, until ${dayShort(noon(p.offer.endsOn))}` : ''}`}</Read><Small>What it takes off can't change once people have seen it.</Small></Slab> : null}
      {p ? <Slab><Button kind="quiet" title="Take it down" onPress={down} /></Slab> : <Slab style={{ paddingVertical: 0 }}><Toggle first title="Send a notification" detail="To people who asked for news" value={d.notify} onChange={on('notify')} /></Slab>}
    </Page>
  );
}
