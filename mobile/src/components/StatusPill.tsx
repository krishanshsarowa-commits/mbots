import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { MobileRouteKind } from '../../../shared/mobile-protocol';
import type { ConnectionState } from '../store/mobileStore';
import { MONO_FONT, type NothingPalette } from '../theme/tokens';

export interface StatusPillProps {
  state: ConnectionState;
  routeKind: MobileRouteKind | null;
  pingMs: number | null;
  palette: NothingPalette;
}

function routeLabel(route: MobileRouteKind | null): string {
  switch (route) {
    case 'lan':
      return 'LAN';
    case 'tailscale':
      return 'TAILSCALE';
    case 'cloudflare':
      return 'TUNNEL';
    case 'relay':
      return 'RELAY';
    default:
      return 'E2EE';
  }
}

export function StatusPill({ state, routeKind, pingMs, palette }: StatusPillProps) {
  let dotColor = palette.statusOffline;
  let label = 'NOT PAIRED';
  let borderColor = palette.borderSubtle;
  let bgColor = palette.surface;
  let textColor = palette.fgSecondary;

  if (state === 'online') {
    dotColor = palette.statusOnline;
    const pingPart = pingMs != null ? ` · ${pingMs}MS` : '';
    label = `ONLINE · ${routeLabel(routeKind)}${pingPart}`;
    borderColor = palette.borderStrong;
    textColor = palette.fgPrimary;
  } else if (state === 'connecting') {
    dotColor = palette.danger;
    label = 'CONNECTING…';
    borderColor = palette.borderStrong;
    textColor = palette.fgPrimary;
  } else if (state === 'offline') {
    dotColor = palette.statusOffline;
    label = 'OFFLINE · CACHED';
    textColor = palette.fgMuted;
  } else if (state === 'revoked') {
    dotColor = palette.danger;
    label = 'ACCESS REVOKED';
    borderColor = palette.dangerBorder;
    bgColor = palette.dangerSubtle;
    textColor = palette.dangerInk;
  }

  return (
    <View style={[styles.pill, { backgroundColor: bgColor, borderColor }]}>
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <Text style={[styles.text, { color: textColor }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignSelf: 'flex-start',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  text: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
});
