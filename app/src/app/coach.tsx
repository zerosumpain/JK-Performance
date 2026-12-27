import { router } from 'expo-router';
import { Linking } from 'react-native';
import { API_URL, post } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { SignedIn } from '@/lib/signin';
import { Body, Button, Card, Note, Page, Row, Serif, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';

/** Where a trainer lands. The client screens ask the server about "me", which means nothing for a trainer. */
export default function Coach() {
  const { me, signIn, signOut } = useSession();
  const act = useAction();
  return (
    <Page>
      <Status />
      <Serif heading size={32}>{`Hello,\n*${(me?.name ?? '').split(' ')[0] || 'coach'}.*`}</Serif>
      <Body>You're signed in as the trainer. The trainer screens aren't in this app yet, so look after your clients on the website for now.</Body>
      <Button title="Open the website" arrow onPress={() => Linking.openURL(`${API_URL}/desk`)} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Card style={{ paddingVertical: 0 }}>
        <Row first title="See what clients see" detail="Opens Sam, a made-up client. Sign out in Settings to come back" onPress={() => { void act.run(async () => signIn(await post<SignedIn>('/api/auth/demo-client'))); }} />
        <Row title="Settings" detail="Notifications and app version" onPress={() => router.push('/settings')} />
        <Row title="Sign out" onPress={() => { void act.run(signOut); }} />
      </Card>
    </Page>
  );
}
