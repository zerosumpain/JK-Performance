import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { c } from './theme';

/** Words, not icons: the tab you're on is bright with a silver dot under it. */
export const tab = (name: string, unread = 0) => ({
  tabBarAccessibilityLabel: unread ? `${name}, ${unread} new` : name,
  title: name,
  tabBarIcon: () => null,
  tabBarLabel: ({ focused }: { focused: boolean }) => (
    <View style={{ alignItems: 'center', gap: 6 }}>
      <Text style={[s.word, { color: focused ? c.text : c.third }]} maxFontSizeMultiplier={1.4}>{unread ? `${name} (${unread})` : name}</Text>
      <View style={[s.dot, { backgroundColor: focused ? c.silver : 'transparent' }]} />
    </View>
  ),
});
export const tabStyle: ComponentProps<typeof Tabs>['screenOptions'] = { headerShown: false, sceneStyle: { backgroundColor: c.bg }, tabBarIconStyle: { display: 'none' }, tabBarStyle: { backgroundColor: c.bg, borderTopColor: c.hairline }, tabBarItemStyle: { justifyContent: 'center' }, tabBarLabelPosition: 'beside-icon' };
const s = StyleSheet.create({ word: { fontSize: 13, fontWeight: '600', letterSpacing: 0.3 }, dot: { width: 4, height: 4, borderRadius: 2 } });
