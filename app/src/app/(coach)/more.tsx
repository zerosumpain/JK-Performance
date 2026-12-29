import { router, type Href } from 'expo-router';
import { Linking } from 'react-native';
import { API_URL } from '@/lib/api';
import { Head, Icon, type IconName, Page, Row, Slab } from '@/ui/kit';
import { Status } from '@/ui/status';

const LISTS: [title: string, detail: string, icon: IconName, to: Href][][] = [
  [
    ['Money', 'Take a payment, and see who owes you', 'money', '/money'],
    ['Prices', 'Your plans and packs', 'price', '/prices'],
    ['News and offers', 'What everyone sees in the app', 'news', '/posts'],
    ['Workouts', 'Give a programme, and see what is coming', 'dumbbell', '/training'],
    ['Website', 'Your public page', 'globe', '/website'],
  ],
  [['Settings', 'Notifications, sign-in and trainers', 'settings', '/settings']],
];
export default function More() {
  return (
    <Page>
      <Head title="More" />
      <Status updates={false} />
      {LISTS.map((list, n) => (
        <Slab key={n} style={{ paddingVertical: 0 }}>
          {list.map(([title, detail, icon, to], i) => <Row key={title} first={!i} title={title} detail={detail} left={<Icon name={icon} />} onPress={() => router.push(to)} />)}
          {n ? <Row title="Open the studio" detail="Everything else is on the website" left={<Icon name="link" />} onPress={() => { void Linking.openURL(`${API_URL}/desk`); }} /> : null}
        </Slab>
      ))}
    </Page>
  );
}
