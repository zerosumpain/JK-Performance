import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnread } from '@/lib/unread';
import { tab, tabStyle } from '@/ui/tabs';

/** Open on Today, not the first name in the alphabet. */
export const unstable_settings = { anchor: 'today' };

export default function ClientTabs() {
  const unread = useUnread();
  return (
    <Tabs screenOptions={tabStyle(useSafeAreaInsets().bottom)}>
      <Tabs.Screen name="today" options={tab('Today', 'dashboard')} />
      <Tabs.Screen name="plan" options={tab('Plan', 'flag')} />
      <Tabs.Screen name="review" options={tab('Review', 'progress')} />
      <Tabs.Screen name="jk" options={tab('JK', 'chat', unread)} />
    </Tabs>
  );
}
