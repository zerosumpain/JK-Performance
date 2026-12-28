import { Tabs } from 'expo-router';
import { useUnread } from '@/lib/unread';
import { tab, tabStyle } from '@/ui/tabs';

export const unstable_settings = { anchor: 'day' };

/** The trainer's four screens. Building programmes and changing prices stay on the website. (File names differ from the client tabs because both share one set of addresses.) */
export default function CoachTabs() {
  const unread = useUnread();
  return (
    <Tabs screenOptions={tabStyle}>
      <Tabs.Screen name="day" options={tab('Today')} />
      <Tabs.Screen name="clients" options={tab('Clients')} />
      <Tabs.Screen name="inbox" options={tab('Messages', unread)} />
      <Tabs.Screen name="money" options={tab('Money')} />
    </Tabs>
  );
}
