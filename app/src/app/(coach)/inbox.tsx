import { router } from 'expo-router';
import { useEffect } from 'react';
import { preview, type ThreadRow } from '@/lib/coach';
import { when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { setUnread } from '@/lib/unread';
import { Body, Card, Loaded, Page, Row, Serif } from '@/ui/kit';
import { Status } from '@/ui/status';

/** Conversations, newest first. To write to someone new, open them in Clients. */
export default function Inbox() {
  const list = useLoad<{ threads: ThreadRow[] }>('/api/threads', { keep: true });
  const threads = list.data?.threads;
  useEffect(() => { if (threads) setUnread(threads.reduce((n, t) => n + t.unread, 0)); }, [threads]);
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Serif heading size={32}>Your *messages.*</Serif>
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list}>{d => {
        const talked = d.threads.filter(t => t.last);
        return talked.length ? <Card style={{ paddingVertical: 0 }}>{talked.map((t, i) => {
          const line = preview(t.last);
          return <Row key={t.client.id} first={!i} title={t.client.name} detail={line.length > 60 ? `${line.slice(0, 60).trim()}…` : line} value={t.unread ? `${t.unread} new` : when(t.last!.at)} right={null} onPress={() => router.push({ pathname: '/chat/[id]', params: { id: t.client.id, name: t.client.name } })} />;
        })}</Card> : <Card><Body>No messages yet. Open someone in Clients to write to them.</Body></Card>;
      }}</Loaded>
    </Page>
  );
}
