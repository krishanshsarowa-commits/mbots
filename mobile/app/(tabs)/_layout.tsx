import React from 'react';
import { Tabs } from 'expo-router';
import { Monitor, SlidersHorizontal, Users } from 'lucide-react-native';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

export default function TabsLayout() {
  const { palette } = useNothingTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.fgPrimary,
        tabBarInactiveTintColor: palette.fgMuted,
        tabBarStyle: {
          backgroundColor: palette.tabBarBg,
          borderTopColor: palette.borderSubtle,
          borderTopWidth: 1,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontFamily: MONO_FONT,
          fontSize: 10,
          fontWeight: '700',
          letterSpacing: 0.6,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'TEAM',
          tabBarIcon: ({ color, size }) => <Users size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="computers"
        options={{
          title: 'COMPUTERS',
          tabBarIcon: ({ color, size }) => <Monitor size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'SETTINGS',
          tabBarIcon: ({ color, size }) => <SlidersHorizontal size={size - 2} color={color} />,
        }}
      />
    </Tabs>
  );
}
