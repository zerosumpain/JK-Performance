import { router } from 'expo-router';
import { View } from 'react-native';
import { many, type OwnPost } from '@/lib/coach';
import { noon } from '@/lib/days';
import { dayShort, plain, time, when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { BoneRows, Button, Empty, Head, Loaded, Name, Page, Read, Slab, Small, Strong } from '@/ui/kit';
import { Status } from '@/ui/status';
import { APPLIES, KIND } from '@/lib/posts';
import { gap } from '@/ui/theme';

const edit = (id: string) => router.push({ pathname: '/post/[id]', params: { id } });
const facts = (p: OwnPost) => (p.event ? [`${dayShort(p.event.start)}, ${time(p.event.start)} to ${time(p.event.end)}`, p.event.location, `${p.event.going?.length ?? 0} of ${p.event.capacity} coming`]
  : p.offer ? [`${p.offer.label}. ${APPLIES[p.offer.appliesTo]}`, p.offer.endsOn ? `Until ${dayShort(noon(p.offer.endsOn))}` : null, p.offer.used ? `Used ${many(p.offer.used, 'time')}` : 'Not used yet'] : []).filter(Boolean).join('\n');

/** News, free events and offers: what everyone in the app sees, free members too. */
export default function Posts() {
  const list = useLoad<{ news: OwnPost[] }>('/api/news', { keep: true });
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Head back title="News and offers" size={40} line="Everyone in the app sees these, free members too." />
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list} bones={<><BoneRows rows={1} /><BoneRows rows={1} /><BoneRows rows={1} /></>}>{({ news }) => (
        <>
          {news.length ? <Slab><Button title="Write something" onPress={() => edit('new')} /></Slab> : <Empty title="Nothing posted yet" action="Write something" onPress={() => edit('new')}>Tell people about a free event, an offer or what is new.</Empty>}
          {news.map(p => (
            <Slab key={p.id} onPress={() => edit(p.id)} label={`${KIND[p.kind]}${p.over ? ', over' : ''}. ${p.title}`} style={{ gap: gap.xs }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: gap.m }}><Strong style={{ fontSize: 15 }}>{KIND[p.kind]}</Strong><Small>{p.over ? 'Over' : when(p.at)}</Small></View>
              <Name style={{ fontSize: 22, lineHeight: 28 }}>{plain(p.title)}</Name>
              {facts(p) ? <Read>{facts(p)}</Read> : null}
              {p.body ? <Small lines={3}>{p.body}</Small> : null}
            </Slab>
          ))}
        </>
      )}</Loaded>
    </Page>
  );
}
