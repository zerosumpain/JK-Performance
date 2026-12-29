import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { API_URL, del, post, put } from '@/lib/api';
import { exportMine } from '@/lib/export';
import { connectHealth, eraseHealth, healthAvailable, previewHealth, sourceName, syncHealth, useHealth } from '@/lib/health';
import { useLoad } from '@/lib/load';
import { pushState, turnOnPush, type PushState } from '@/lib/push';
import { useSession } from '@/lib/session';
import type { SignedIn } from '@/lib/signin';
import type { HealthDevices } from '@/lib/types';
import { checkForUpdate, restart, versionLine } from '@/lib/updates';
import { confirm } from '@/ui/confirm';
import { Head, Note, Page, Row, Slab, Toggle, useAction } from '@/ui/kit';

export default function Settings() {
  const { me, signOut, visit, visiting } = useSession();
  const health = useHealth(), act = useAction();
  const devices = useLoad<HealthDevices>(me?.role === 'client' ? '/api/health/devices' : null);
  const [push, setPush] = useState<PushState>('unavailable');
  const [canHealth, setCanHealth] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const look = useCallback(() => { pushState().then(setPush, () => {}); healthAvailable().then(setCanHealth, () => {}); }, []);
  useEffect(look, [look]);

  const connect = () => act.run(async () => {
    if (me?.isDemo) {
      const p = await previewHealth();
      setSaid(p ? `Read ${p.days} days and ${p.workouts} workouts from ${sourceName}. The demo account never sends them.` : null);
    } else if (await connectHealth(devices.data?.sharing ?? false)) { setSaid(`${sourceName} is connected.`); await devices.reload(); }
  });
  // The demo account is shared (store reviewers use it), so the button is there but the account stays.
  const erase = () => (me?.isDemo ? setSaid('On your own account this erases everything for good. The demo account is shared, so it stays.')
    : confirm('Delete your account?', me?.role === 'coach' ? 'This erases your account and everything in it for good.' : 'This erases your workouts, messages and health data for good.', 'Delete', () => { void act.run(async () => { await del('/api/me'); await signOut(); }); }));
  const update = () => act.run(async () => {
    const r = await checkForUpdate();
    if (r === 'ready') await restart();
    setSaid(r === 'current' ? 'You have the newest version.' : "Updates aren't on in this preview.");
  });

  return (
    <Page news={act.error ?? said}>
      <Head title="Settings" line={[me?.personName ?? me?.name, me?.membership?.planName ?? (me?.role === 'coach' ? 'Trainer' : null)].filter(Boolean).join(', ')} back={() => (router.canGoBack() ? router.back() : router.replace(me?.role === 'coach' ? '/day' : '/today'))} />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error || health.error ? <Note icon="offline">{act.error ?? health.error!}</Note> : null}
      {me?.role === 'client' ? (
        <Section>
          <Row first title="Progress" onPress={() => router.push('/progress')} />
          <Row title="Notes from JK" onPress={() => router.push('/letters')} />
          <Row title="Guides" onPress={() => router.push('/guides')} />
          <Row title="News and offers" onPress={() => router.push('/news')} />
          <Row title="Plans and prices" onPress={() => router.push('/billing')} />
          <Row title="Invoices" onPress={() => router.push('/invoices')} />
          <Row title="About JK" onPress={() => router.push('/about')} />
        </Section>
      ) : null}
      {me?.role === 'coach' ? (
        <Section>
          <Row first title="Sign-in" detail="Your code, backup codes and devices" onPress={() => router.push('/security')} />
          <Row title="Trainers" detail="Who works here, and what they can see" onPress={() => router.push('/team')} />
          <Row title="Open the website" detail="Everything else you do in the studio" onPress={() => { void Linking.openURL(`${API_URL}/desk`); }} />
          <Row title="See what clients see" detail="Opens Sam, a made-up client" onPress={() => { void act.run(async () => { await visit(await post<SignedIn>('/api/auth/demo-client')); router.replace('/today'); }); }} />
        </Section>
      ) : null}
      <Section title="Notifications">
        {push === 'off' ? <Row first title="Turn on notifications" detail={me?.role === 'coach' ? 'When a client needs you' : 'When JK replies, or a session changes'} onPress={() => { void act.run(async () => { await turnOnPush(); look(); }); }} />
          : push === 'blocked' ? <Row first title="Notifications are off" detail="Turn them on in your phone's settings" onPress={() => { void Linking.openSettings(); }} />
          : <Row first title="Notifications" value={push === 'on' ? 'On' : undefined} detail={push === 'on' ? null : 'Not on this device'} />}
      </Section>
      {me?.role === 'client' ? (
        <Section title="Health">
          {!canHealth ? <Row first title={sourceName} detail="Not on this device" />
            : health.on ? <Row first title={sourceName} detail={health.syncing ? 'Updating…' : health.lastSync ? `Updated ${new Date(health.lastSync).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Connected'} value="Update" onPress={() => { void syncHealth(); }} />
            : <Row first title={`Connect ${sourceName}`} detail="Fills in steps, sleep and workouts for you" onPress={() => { void connect(); }} />}
          {devices.data ? <Toggle title="Let JK see it" detail="You can change this at any time" value={devices.data.sharing} disabled={act.busy} onChange={share => { void act.run(async () => { devices.setData(await put<HealthDevices>('/api/health/sharing', { share })); }); }} /> : null}
          {health.on ? <Row danger title="Disconnect and erase" onPress={() => confirm('Erase your health data?', "Everything sent from this phone is removed from JK's side.", 'Erase', () => { void act.run(async () => { await eraseHealth(); await devices.reload(); }); })} /> : null}
        </Section>
      ) : null}
      <Section title="App">
        <Row first title="Version" detail={versionLine()} value={Constants.expoConfig?.version} />
        <Row title="Check for a new version" onPress={() => { void update(); }} />
        <Row title="Privacy" onPress={() => { void Linking.openURL(`${API_URL}/privacy`); }} />
        <Row title="Help" onPress={() => { void Linking.openURL(`${API_URL}/support`); }} />
      </Section>
      <Section title="Account">
        <Row first title={visiting ? 'Back to your clients' : 'Sign out'} onPress={() => { void act.run(async () => { await signOut(); if (visiting) router.replace('/day'); }); }} />
        <Row title="Export my data" detail="Everything we hold about you, as a file" onPress={() => { void act.run(exportMine); }} />
        <Row danger title="Delete my account" onPress={erase} />
      </Section>
    </Page>
  );
}
const Section = ({ title, children }: { title?: string; children: React.ReactNode }) => <Slab title={title} style={title ? { paddingBottom: 0 } : { paddingVertical: 0 }}>{children}</Slab>;
