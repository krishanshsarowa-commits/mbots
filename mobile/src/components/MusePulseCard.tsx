import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import type { CachedMusePulse } from '../storage/offlineDb';
import { MONO_FONT, type NothingPalette } from '../theme/tokens';

export interface MusePulseCardProps {
  pulse: CachedMusePulse | null;
  online: boolean;
  palette: NothingPalette;
  onPress: () => void;
}

function formatMoneyMinor(minor: number): string {
  const dollars = Math.round(minor / 100);
  if (dollars >= 1000) {
    return `$${(dollars / 1000).toFixed(dollars % 1000 === 0 ? 0 : 1)}k`;
  }
  return `$${dollars}`;
}

export function MusePulseCard({ pulse, online, palette, onPress }: MusePulseCardProps) {
  const pendingTotal =
    (pulse?.pendingApprovalsCount ?? 0) + (pulse?.pendingProposalsCount ?? 0);
  const unreadHeartbeats = pulse?.unreadHeartbeatsCount ?? 0;
  const needsAttention = pendingTotal > 0 || unreadHeartbeats > 0;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: palette.surface,
          borderColor: needsAttention ? palette.dangerBorder : palette.borderStrong,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <View
            style={[
              styles.redDot,
              { backgroundColor: needsAttention || online ? palette.danger : palette.statusOffline },
            ]}
          />
          <Text style={[styles.eyebrow, { color: palette.fgPrimary }]}>M MUSE</Text>
          <View
            style={[
              styles.badge,
              {
                backgroundColor: needsAttention ? palette.dangerSubtle : palette.subtle,
                borderColor: needsAttention ? palette.dangerBorder : palette.borderSubtle,
              },
            ]}
          >
            <Text
              style={[
                styles.badgeText,
                { color: needsAttention ? palette.dangerInk : palette.fgSecondary },
              ]}
            >
              {needsAttention ? `${pendingTotal + unreadHeartbeats} NEEDS YOU` : 'CALM'}
            </Text>
          </View>
        </View>
        <ChevronRight size={16} color={palette.fgMuted} />
      </View>

      <Text style={[styles.subtitle, { color: palette.fgSecondary }]}>
        {pulse
          ? 'Your simple assistant pulse across approvals, Spaces, and Heartbeats.'
          : 'Connect to sync M Muse pulse, Spaces, and proactive Heartbeats.'}
      </Text>

      <View style={styles.metricsGrid}>
        <MetricBox
          label="APPROVALS"
          value={String(pendingTotal)}
          attention={pendingTotal > 0}
          palette={palette}
        />
        <MetricBox
          label="SPACES"
          value={String(pulse?.spacesCount ?? 0)}
          attention={false}
          palette={palette}
        />
        <MetricBox
          label="HEARTBEATS"
          value={String(unreadHeartbeats)}
          attention={unreadHeartbeats > 0}
          palette={palette}
        />
        <MetricBox
          label="PIPELINE"
          value={
            pulse && pulse.openDealsCount > 0
              ? formatMoneyMinor(pulse.openDealsValueMinor)
              : '0'
          }
          attention={false}
          palette={palette}
        />
      </View>
    </Pressable>
  );
}

function MetricBox({
  label,
  value,
  attention,
  palette,
}: {
  label: string;
  value: string;
  attention: boolean;
  palette: NothingPalette;
}) {
  return (
    <View
      style={[
        styles.metricBox,
        {
          backgroundColor: palette.surface2,
          borderColor: attention ? palette.dangerBorder : palette.borderSubtle,
        },
      ]}
    >
      <Text
        style={[
          styles.metricValue,
          { color: attention ? palette.dangerInk : palette.fgPrimary },
        ]}
        numberOfLines={1}
      >
        {value}
      </Text>
      <Text style={[styles.metricLabel, { color: palette.fgMuted }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  redDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
  eyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  subtitle: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  metricsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  metricBox: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 2,
  },
  metricValue: {
    fontFamily: MONO_FONT,
    fontSize: 15,
    fontWeight: '700',
  },
  metricLabel: {
    fontFamily: MONO_FONT,
    fontSize: 8.5,
    letterSpacing: 0.5,
  },
});
