import { Tabs } from 'expo-router';
import { useUnread } from '@/lib/unread';
import { tab, tabStyle } from '@/ui/tabs';

/** Open on Today, not the first name in the alphabet. */
export const unstable_settings = { anchor: 'today' };

export default function ClientTabs() {
  const unread = useUnread();
  return (
    <Tabs screenOptions={tabStyle}>
      <Tabs.Screen name="today" options={tab('Today')} />
      <Tabs.Screen name="plan" options={tab('Plan')} />
      <Tabs.Screen name="review" options={tab('Review')} />
      <Tabs.Screen name="jk" options={tab('JK', unread)} />
    </Tabs>
  );
}
