import { useState } from 'react';
import { put } from '@/lib/api';
import { useLoad } from '@/lib/load';
import type { News as Feed } from '@/lib/news';
import { pushState, turnOnPush } from '@/lib/push';
import { Bone, BoneRows, Empty, Head, Loaded, Note, Page, Slab, Toggle, useAction } from '@/ui/kit';
import { PostCard } from '@/ui/news';
import { Status } from '@/ui/status';

/** News, free events and offers from JK, for everyone. Notifications about them are off until someone asks for them. */
export default function News() {
  const feed = useLoad<Feed>('/api/news', { keep: true }), act = useAction();
  const [blocked, setBlocked] = useState(false);
  const notify = (on: boolean) => { void act.run(async () => {
    const r = await put<{ notify: boolean }>('/api/news/notify', { on });
    if (feed.data) feed.setData({ ...feed.data, notify: r.notify });
    if (on && (await pushState()) === 'off') await turnOnPush();
    setBlocked(on && (await pushState()) === 'blocked');
  }); };
  return (
    <Page refreshing={feed.refreshing} onRefresh={() => { void feed.refresh(); }}>
      <Head back size={44} title="News and offers" />
      <Status updates={false} offline={feed.offline && !!feed.data} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Loaded from={feed} bones={<><Slab><Bone w="30%" /><Bone w="80%" h={30} style={{ marginVertical: 12 }} /><Bone w="94%" /></Slab><BoneRows rows={1} /></>}>{d => (
        <>
          {d.news.length ? d.news.map(p => <PostCard key={p.id} post={p} steel={p === d.news.find(x => x.event && !x.event.joined && x.event.placesLeft)} onChange={feed.reload} />) : <Empty title="Nothing right now">Free events and offers from JK will appear here.</Empty>}
          <Slab style={{ paddingVertical: 0 }}><Toggle first title="Tell me about new ones" detail="A notification for news, free events and offers. Turn it off here at any time." value={d.notify} disabled={act.busy} onChange={notify} /></Slab>
          {blocked ? <Note icon="bell">Notifications are off for this app. Turn them on in your phone's settings.</Note> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
