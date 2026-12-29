import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from './kit';
import { c, font } from './theme';

/** As the studio's on a phone: an icon over its word, a steel line on top of where you are (it is there at once, it does not slide), and how many are new beside the icon. */
export const tab = (name: string, icon: IconName, unread = 0) => ({
  tabBarAccessibilityLabel: unread ? `${name}, ${unread} new` : name,
  title: name,
  tabBarIcon: ({ focused }: { focused: boolean }) => <Face name={name} icon={icon} unread={unread} on={focused} />,
});
function Face({ name, icon, unread, on }: { name: string; icon: IconName; unread: number; on: boolean }) {
  const ink = on ? c.text : c.third;
  return (
    <View style={s.face}>
      {on ? <View style={s.line} /> : null}
      <View><Icon name={icon} size={24} color={ink} />{unread ? <Text style={s.count} maxFontSizeMultiplier={1.1}>{unread > 99 ? '99+' : unread}</Text> : null}</View>
      <View style={s.wide}><Text style={[s.word, { color: ink }]} maxFontSizeMultiplier={1.05} numberOfLines={1}>{name}</Text></View>
    </View>
  );
}
/** Pass the bottom inset (useSafeAreaInsets): the bar is 64 high above it. */
export const tabStyle = (bottom: number): ComponentProps<typeof Tabs>['screenOptions'] => ({
  headerShown: false, animation: 'none', sceneStyle: { backgroundColor: c.bg }, tabBarShowLabel: false, tabBarIconStyle: { width: '100%', height: 64 }, tabBarItemStyle: { height: 64, padding: 0 },
  tabBarStyle: { backgroundColor: c.surface, borderTopWidth: 0, elevation: 0, height: 64 + bottom, paddingTop: 0, overflow: 'hidden' },
});
const s = StyleSheet.create({
  face: { width: '100%', height: 64, alignItems: 'center', justifyContent: 'center', gap: 3 },
  line: { position: 'absolute', top: 0, width: 56, height: 4, backgroundColor: c.silver },
  // Wider than its box, so five words fit side by side on a phone 360 wide ("Messages", "Calendar").
  wide: { alignSelf: 'stretch', marginHorizontal: -8 },
  word: { fontFamily: font.strong, fontSize: 13, lineHeight: 18, letterSpacing: -0.2, textAlign: 'center' },
  count: { position: 'absolute', left: 25, top: -5, fontFamily: font.name, fontSize: 14, lineHeight: 18, color: c.text },
});
