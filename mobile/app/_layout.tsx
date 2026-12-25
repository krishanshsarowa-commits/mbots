import React, { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { parseMobilePairingUri } from '../../shared/mobile-protocol';
import {
  getPendingShareIntent,
  parseShareDeepLink,
  subscribeShareIntents,
} from '../src/share/shareIntent';
import { useMobileStore } from '../src/store/mobileStore';
import { useNothingTheme } from '../src/theme/useNothingTheme';

export default function RootLayout() {
  const hydrate = useMobileStore((s) => s.hydrate);
  const { palette, isDark } = useNothingTheme();
  const router = useRouter();
  const prevAppState = useRef(AppState.currentState);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // Bucket M.07: on foreground resume, automatically reconnect via 4-route waterfall if offline,
  // or probe for a faster direct route (e.g. LAN) when currently running over E2EE Relay.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasBackground =
        prevAppState.current === 'background' || prevAppState.current === 'inactive';
      prevAppState.current = nextState;
      if (wasBackground && nextState === 'active') {
        const st = useMobileStore.getState();
        if (!st.activeHostDeviceId) return;
        if (st.connectionState === 'offline') {
          void st.connectActiveComputer();
        } else if (
          st.connectionState === 'online' &&
          (st.activeRouteKind === 'relay' || st.activeRouteKind === 'cloudflare')
        ) {
          void st.probeFastestRoute();
        }
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = parseMobilePairingUri(url);
      if (parsed) {
        router.push({ pathname: '/pair', params: { uri: url } });
        return;
      }
      const shared = parseShareDeepLink(url);
      if (shared) {
        useMobileStore.getState().setPendingShare(shared);
        router.push('/share');
      }
    };

    void Linking.getInitialURL().then(handleUrl);
    const sub = Linking.addEventListener('url', (ev) => handleUrl(ev.url));

    // Bucket M.08: Android ACTION_SEND / ACTION_SEND_MULTIPLE Share-to-M-Bots (#8)
    void getPendingShareIntent().then((shared) => {
      if (shared) {
        useMobileStore.getState().setPendingShare(shared);
        router.push('/share');
      }
    });
    const shareSub = subscribeShareIntents((shared) => {
      useMobileStore.getState().setPendingShare(shared);
      router.push('/share');
    });

    const notifSub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as
        | { route?: string; segment?: string }
        | undefined;
      if (data?.route === '/(tabs)/inbox') {
        router.push({
          pathname: '/(tabs)/inbox',
          params: data.segment ? { segment: data.segment } : undefined,
        });
      }
    });
    return () => {
      sub.remove();
      shareSub();
      notifSub.remove();
    };
  }, [router]);

  return (
    <SafeAreaProvider>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: palette.canvas },
          animation: 'fade_from_bottom',
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="chat/[minionId]" />
        <Stack.Screen name="channel/[channelId]" />
        <Stack.Screen name="muse/index" />
        <Stack.Screen name="hire-bot" />
        <Stack.Screen name="bot/[minionId]" />
        <Stack.Screen name="apps" />
        <Stack.Screen name="spaces/[spaceId]" />
        <Stack.Screen name="usage" />
        <Stack.Screen name="crm/index" />
        <Stack.Screen name="crm/deal/[dealId]" />
        <Stack.Screen name="crm/contact/[contactId]" />
        <Stack.Screen name="browser/[minionId]" />
        <Stack.Screen
          name="share"
          options={{
            presentation: 'modal',
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="pair"
          options={{
            presentation: 'modal',
            headerShown: false,
          }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}
