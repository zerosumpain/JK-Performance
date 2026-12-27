import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';
import { API_URL, del, put } from '@/lib/api';
import { connectHealth, eraseHealth, healthAvailable, previewHealth, sourceName, syncHealth, useHealth } from '@/lib/health';
import { useLoad } from '@/lib/load';
import { pushState, turnOnPush, type PushState } from '@/lib/push';
import { useSession } from '@/lib/session';
import type { HealthDevices } from '@/lib/types';
import { checkForUpdate, restart, versionLine } from '@/lib/updates';
import { Bar, Card, Label, Note, Page, Row, Toggle, useAction } from '@/ui/kit';
import { gap } from '@/ui/theme';

/** Asks first; the browser preview has no native alert. */
const confirm = (title: string, message: string, yes: string, go: () => void) =>
  Platform.OS === 'web' ? (window.confirm(`${title}\n${message}`) ? go() : undefined) : Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: yes, style: 'destructive', onPress: go }]);

export default function Settings() {
  const { me, signOut } = useSession();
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
    } else if (await connectHealth(devices.data?.sharing ?? true)) { setSaid(`${sourceName} is connected.`); await devices.reload(); }
  });
  const update = () => act.run(async () => {
    const r = await checkForUpdate();
    if (r === 'ready') await restart();
    setSaid(r === 'current' ? 'You have the newest version.' : "Updates aren't on in this preview.");
  });

  return (
    <Page>
      <Bar title="Settings" onBack={() => (router.canGoBack() ? router.back() : router.replace(me?.role === 'coach' ? '/coach' : '/today'))} />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error || health.error ? <Note icon="offline">{act.error ?? health.error!}</Note> : null}
      <Section title="You">
        <Row first title={me?.name ?? ''} detail={me?.membership?.planName ?? (me?.role === 'coach' ? 'Trainer' : null)} />
      </Section>
      {me?.role === 'client' ? (
        <Section title="Yours">
          <Row first title="Progress" onPress={() => router.push('/progress')} />
          <Row title="Notes from JK" onPress={() => router.push('/letters')} />
          <Row title="Guides" onPress={() => router.push('/guides')} />
          <Row title="Invoices" onPress={() => router.push('/invoices')} />
        </Section>
      ) : null}
      <Section title="Notifications">
        {push === 'off' ? <Row first title="Turn on notifications" detail={me?.role === 'coach' ? 'When a client needs you' : 'When JK replies, or a session changes'} onPress={() => { void act.run(async () => { await turnOnPush(); look(); }); }} />
          : push === 'blocked' ? <Row first title="Notifications are off" detail="Turn them on in your phone's settings" onPress={() => { void Linking.openSettings(); }} />
          : <Row first title="Notifications" value={push === 'on' ? 'On' : 'Not on this device'} />}
      </Section>
      {me?.role === 'client' ? (
        <Section title="Health">
          {!canHealth ? <Row first title={sourceName} value="Not on this device" />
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
        <Row first title="Sign out" onPress={() => { void act.run(signOut); }} />
        {!me?.isDemo && me?.role === 'client' ? <Row danger title="Delete my account" onPress={() => confirm('Delete your account?', 'This erases your workouts, messages and health data for good.', 'Delete', () => { void act.run(async () => { await del('/api/me'); await signOut(); }); })} /> : null}
      </Section>
    </Page>
  );
}
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <View style={{ gap: gap.m }}><Label>{title}</Label><Card style={{ paddingVertical: 0 }}>{children}</Card></View>;
