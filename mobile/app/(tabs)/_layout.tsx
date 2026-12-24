import React from 'react';
import { Tabs } from 'expo-router';
import { Inbox, Monitor, SlidersHorizontal, Users } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { computeInboxBadgeCount, useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

export default function TabsLayout() {
  const { palette } = useNothingTheme();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, 12);

  const approvalsInbox = useMobileStore((s) => s.approvalsInbox);
  const briefing = useMobileStore((s) => s.briefing);
  const heartbeats = useMobileStore((s) => s.heartbeats);
  const workspaceMode = useMobileStore((s) => s.workspaceMode);

  const inboxCount = computeInboxBadgeCount(approvalsInbox, briefing, heartbeats);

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
          height: 56 + bottomPad,
          paddingBottom: bottomPad,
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
          title: workspaceMode === 'muse' ? 'M MUSE' : 'TEAM',
          tabBarIcon: ({ color, size }) => <Users size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: 'INBOX',
          tabBarBadge: inboxCount > 0 ? (inboxCount > 99 ? '99+' : inboxCount) : undefined,
          tabBarBadgeStyle: {
            backgroundColor: palette.danger,
            color: '#FFFFFF',
            fontFamily: MONO_FONT,
            fontSize: 10,
            fontWeight: '700',
          },
          tabBarIcon: ({ color, size }) => <Inbox size={size - 2} color={color} />,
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
