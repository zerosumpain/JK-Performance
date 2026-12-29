import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';
import { preview, type ThreadRow } from '@/lib/coach';
import { when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { setUnread } from '@/lib/unread';
import { Avatar, BoneRows, Empty, Head, Loaded, Name, Page, Slab, Small, Strong } from '@/ui/kit';
import { Press } from '@/ui/motion';
import { Status } from '@/ui/status';
import { c, font, gap } from '@/ui/theme';

/** Conversations, newest first. To write to someone new, open them in Clients. */
export default function Inbox() {
  const list = useLoad<{ threads: ThreadRow[] }>('/api/threads', { keep: true });
  const threads = list.data?.threads, unread = threads?.reduce((n, t) => n + t.unread, 0);
  useEffect(() => { if (unread !== undefined) setUnread(unread); }, [unread]);
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Head title="Messages" line={unread === undefined ? ' ' : unread ? `${unread} new` : 'Nothing new'} />
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list} bones={<BoneRows rows={7} left />}>{d => {
        const talked = d.threads.filter(t => t.last);
        return talked.length ? <Slab style={{ paddingVertical: 0 }}>{talked.map((t, i) => <Talk key={t.client.id} t={t} first={!i} />)}</Slab>
          : <Empty title="No messages yet" action="See your clients" onPress={() => router.navigate('/clients')}>Open someone in Clients to write to them.</Empty>;
      }}</Loaded>
    </Page>
  );
}
function Talk({ t, first }: { t: ThreadRow; first: boolean }) {
  const line = preview(t.last), at = when(t.last!.at);
  return (
    <Press onPress={() => router.push({ pathname: '/chat/[id]', params: { id: t.client.id, name: t.client.name } })} label={[t.client.name, t.unread ? `${t.unread} new` : null, line, at].filter(Boolean).join(', ')}
      style={[{ flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 76, paddingVertical: gap.m }, !first && { borderTopWidth: 1, borderTopColor: c.hairline }]}>
      <Avatar name={t.client.name} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: gap.s }}><Name lines={1} style={{ flex: 1 }}>{t.client.name}</Name><Small>{at}</Small></View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: gap.s }}>
          <Small lines={2} style={[{ flex: 1 }, t.unread ? { color: c.text, fontFamily: font.strong } : null]}>{line}</Small>
          {t.unread ? <Strong style={{ fontSize: 15 }}>{`${t.unread} new`}</Strong> : null}
        </View>
      </View>
    </Press>
  );
}
