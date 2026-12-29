import { router } from 'expo-router';
import { View } from 'react-native';
import { post } from '@/lib/api';
import { plain, when } from '@/lib/format';
import { placesLine, postLine, type Post } from '@/lib/news';
import { Body, Button, Note, Read, Slab, Small, Strong, Title, useAction } from './kit';
import { c, gap } from './theme';

const KIND = { news: 'News', event: 'Free event', offer: 'Offer' };

/** One thing from JK. An event you can still join is the one on steel, when the page says so. */
export function PostCard({ post: p, onChange, steel = false }: { post: Post; onChange: () => Promise<void>; steel?: boolean }) {
  const act = useAction(), line = postLine(p), e = p.event;
  const go = (what: 'join' | 'leave') => { void act.run(async () => { await post(`/api/classes/${e!.bookingId}/${what}`); await onChange(); }); };
  return (
    <Slab tone={steel ? 'steel' : 'iron'} style={{ gap: gap.m }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Strong style={steel ? undefined : { color: c.second }}>{KIND[p.kind]}</Strong>{p.kind === 'news' ? <Small>{when(p.at)}</Small> : null}</View>
      <Title size={30}>{plain(p.title)}</Title>
      {line ? <Read>{line}</Read> : null}
      {p.body ? <Body>{plain(p.body)}</Body> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      {e ? <Strong>{placesLine(e)}</Strong> : null}
      {e ? e.joined ? <Button kind="secondary" title="I can't make it" busy={act.busy} onPress={() => go('leave')} /> : e.placesLeft ? <Button kind={steel ? 'primary' : 'secondary'} title="I'm coming" busy={act.busy} onPress={() => go('join')} /> : null : null}
      {p.offer ? p.offer.used ? <Small>You've used this one.</Small> : p.offer.newMembersOnly ? <Small>For people joining. You already have a membership.</Small> : <Button kind="secondary" title="See prices" onPress={() => router.push('/billing')} /> : null}
    </Slab>
  );
}
