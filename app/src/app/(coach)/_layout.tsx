import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnread } from '@/lib/unread';
import { tab, tabStyle } from '@/ui/tabs';

export const unstable_settings = { anchor: 'day' };

/** The same five as the studio on a phone; everything else is a row under More. (File names differ from the client tabs because both share one set of addresses.) */
export default function CoachTabs() {
  const unread = useUnread();
  return (
    <Tabs screenOptions={tabStyle(useSafeAreaInsets().bottom)}>
      <Tabs.Screen name="day" options={tab('Today', 'dashboard')} />
      <Tabs.Screen name="clients" options={tab('Clients', 'group')} />
      <Tabs.Screen name="inbox" options={tab('Messages', 'chat', unread)} />
      <Tabs.Screen name="calendar" options={tab('Calendar', 'calendar')} />
      <Tabs.Screen name="more" options={tab('More', 'more')} />
    </Tabs>
  );
}
