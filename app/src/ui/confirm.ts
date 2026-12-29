import { Alert, Platform } from 'react-native';

/** Asks first; the browser preview has no native alert. Never "Cancel" beside "Cancel session". */
export const confirm = (title: string, message: string, yes: string, go: () => void, destructive = true) =>
  Platform.OS === 'web' ? (window.confirm(`${title}\n${message}`) ? go() : undefined) : Alert.alert(title, message, [{ text: /^cancel/i.test(yes) ? 'Keep it' : 'Cancel', style: 'cancel' }, { text: yes, style: destructive ? 'destructive' : 'default', onPress: go }]);
