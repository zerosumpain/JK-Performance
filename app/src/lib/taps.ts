import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { pushData } from './push';

/** Where tapping one of JK's notifications lands. */
export function useNotificationTaps(ready: boolean, coach: boolean) {
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const open = (r: Notifications.NotificationResponse) => {
      const { kind, id, clientId } = pushData(r.notification);
      if (coach) {
        if (clientId && kind === 'message') router.navigate({ pathname: '/chat/[id]', params: { id: clientId } });
        else if (clientId && kind !== 'booking') router.navigate({ pathname: '/person/[id]', params: { id: clientId } });
        else router.navigate('/day');
        return;
      }
      if (kind === 'report' && id) router.navigate({ pathname: '/letter/[id]', params: { id } });
      else if (kind === 'form' && id) router.navigate({ pathname: '/form/[id]', params: { id } });
      else if (kind === 'booking') router.navigate('/sessions');
      else if (kind === 'news') router.navigate('/news');
      else router.navigate(kind === 'message' ? '/jk' : '/today');
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) { Notifications.clearLastNotificationResponse(); open(last); }
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [ready, coach]);
}
