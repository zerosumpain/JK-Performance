import { router } from 'expo-router';
import { useState } from 'react';
import { matching, type ClientRow } from '@/lib/coach';
import { when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { Body, Card, Field, Loaded, Page, Row, Serif } from '@/ui/kit';
import { Status } from '@/ui/status';

export default function Clients() {
  const list = useLoad<{ clients: ClientRow[] }>('/api/coach/clients', { keep: true }), [find, setFind] = useState('');
  return (
    <Page refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }}>
      <Serif heading size={32}>Your *clients.*</Serif>
      <Status offline={list.offline && !!list.data} updates={false} />
      <Loaded from={list}>{({ clients }) => {
        const shown = matching(clients, find);
        return (
          <>
            {clients.length > 8 ? <Field label="Find someone" value={find} onChangeText={setFind} autoCorrect={false} autoComplete="off" /> : null}
            {shown.length ? <Card style={{ paddingVertical: 0 }}>{shown.map((p, i) => <Row key={p.id} first={!i} title={p.name} detail={p.lastWorkoutAt ? `Last trained ${when(p.lastWorkoutAt)}` : 'No workouts yet'} value={p.unread ? `${p.unread} new` : null} onPress={() => router.push({ pathname: '/person/[id]', params: { id: p.id } })} />)}</Card>
              : <Card><Body>{clients.length ? 'Nobody by that name.' : 'People who join from the app appear here.'}</Body></Card>}
          </>
        );
      }}</Loaded>
    </Page>
  );
}
