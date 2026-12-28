import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { post } from '@/lib/api';
import { plain, when } from '@/lib/format';
import { placesLine, postLine, type Post } from '@/lib/news';
import { Body, Button, Card, Label, Note, Serif, Small, useAction } from './kit';
import { gap, type } from './theme';

const KIND = { news: 'News', event: 'Free event', offer: 'Offer' };

export function PostCard({ post: p, onChange }: { post: Post; onChange: () => Promise<void> }) {
  const act = useAction(), line = postLine(p), e = p.event;
  const go = (what: 'join' | 'leave') => { void act.run(async () => { await post(`/api/classes/${e!.bookingId}/${what}`); await onChange(); }); };
  return (
    <Card style={{ gap: gap.m }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Label>{KIND[p.kind]}</Label>{p.kind === 'news' ? <Small>{when(p.at)}</Small> : null}</View>
      <Serif size={22}>{plain(p.title)}</Serif>
      {line ? <Text style={type.body}>{line}</Text> : null}
      {p.body ? <Body>{p.body}</Body> : null}
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      {e ? <Small>{placesLine(e)}</Small> : null}
      {e ? e.joined ? <Button kind="secondary" title="I can't make it" busy={act.busy} onPress={() => go('leave')} /> : e.placesLeft ? <Button title="I'm coming" busy={act.busy} onPress={() => go('join')} /> : null : null}
      {p.offer ? p.offer.used ? <Small>You've used this one.</Small> : p.offer.newMembersOnly ? <Small>For people joining. You already have a membership.</Small> : <Button kind="secondary" title="See prices" onPress={() => router.push('/billing')} /> : null}
    </Card>
  );
}
