import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  AlertTriangle,
  Monitor,
  Palette,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileMinionSummary } from '../../../shared/mobile-protocol';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { MinionRow } from '../../src/components/MinionRow';
import { MusePulseCard } from '../../src/components/MusePulseCard';
import { StatusPill } from '../../src/components/StatusPill';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

function formatSyncTime(ts: number | null | undefined): string {
  if (!ts) return 'Not synced yet';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'Synced just now';
  if (diffSec < 60) return `Synced ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Synced ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Synced ${hrs}h ago`;
}

export default function TeamHomeScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const minions = useMobileStore((s) => s.minions);
  const musePulse = useMobileStore((s) => s.musePulse);
  const connectionState = useMobileStore((s) => s.connectionState);
  const activeRouteKind = useMobileStore((s) => s.activeRouteKind);
  const lastPingMs = useMobileStore((s) => s.lastPingMs);
  const connectionError = useMobileStore((s) => s.connectionError);
  const syncing = useMobileStore((s) => s.syncing);
  const avatarStyle = useMobileStore((s) => s.avatarStyle);
  const setAvatarStyle = useMobileStore((s) => s.setAvatarStyle);
  const refreshActiveComputer = useMobileStore((s) => s.refreshActiveComputer);
  const connectActiveComputer = useMobileStore((s) => s.connectActiveComputer);

  const [museModalOpen, setMuseModalOpen] = useState(false);
  const [selectedMinion, setSelectedMinion] = useState<MobileMinionSummary | null>(null);

  const activeComputer =
    computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? computers[0] ?? null;

  // Unpaired onboarding screen
  if (!activeComputer) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: palette.canvas }}
        contentContainerStyle={[
          styles.emptyContainer,
          { paddingTop: insets.top + 36, paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={styles.brandRow}>
          <View style={[styles.brandDot, { backgroundColor: palette.danger }]} />
          <Text style={[styles.brandTitle, { color: palette.fgPrimary }]}>M BOTS MOBILE</Text>
        </View>

        <View
          style={[
            styles.showcaseCard,
            { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
          ]}
        >
          <View style={styles.avatarRow}>
            <MinionAvatar
              characterId="bramble"
              paletteId="sky"
              size={60}
              mono={monoAvatars}
              wellColor={palette.botWell}
            />
            <MinionAvatar
              characterId="mochi"
              paletteId="lilac"
              size={68}
              mono={monoAvatars}
              wellColor={palette.botWell}
            />
            <MinionAvatar
              characterId="cobalt"
              paletteId="amber"
              size={60}
              mono={monoAvatars}
              wellColor={palette.botWell}
            />
          </View>
          <Text style={[styles.heroHeading, { color: palette.fgPrimary }]}>
            Run your AI team away from your desk
          </Text>
          <Text style={[styles.heroBody, { color: palette.fgSecondary }]}>
            Pair directly with M Bots on your computer. Scan the QR code in Desktop Settings → Phone
            Access to connect over end-to-end encryption.
          </Text>
        </View>

        <View style={styles.ctaStack}>
          <Pressable
            onPress={() => router.push('/pair')}
            style={({ pressed }) => [
              styles.primaryCta,
              { backgroundColor: palette.danger, opacity: pressed ? 0.88 : 1 },
            ]}
          >
            <QrCode size={18} color="#FFFFFF" />
            <Text style={styles.primaryCtaText}>Scan Desktop QR Code</Text>
          </Pressable>

          <Pressable
            onPress={() => router.push({ pathname: '/pair', params: { tab: 'manual' } })}
            style={({ pressed }) => [
              styles.secondaryCta,
              {
                backgroundColor: palette.surface,
                borderColor: palette.borderStrong,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text style={[styles.secondaryCtaText, { color: palette.fgPrimary }]}>
              Enter Pairing Code Manually
            </Text>
          </Pressable>
        </View>

        <View
          style={[
            styles.trustStrip,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ShieldCheck size={16} color={palette.fgSecondary} />
          <Text style={[styles.trustText, { color: palette.fgMuted }]}>
            End-to-end encrypted directly to your PC. AI logins, app tokens, and browser cookies
            never leave your desktop.
          </Text>
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.canvas }}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: insets.top + 14, paddingBottom: insets.bottom + 24 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => void refreshActiveComputer()}
            tintColor={palette.fgPrimary}
          />
        }
      >
        {/* Top bar */}
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <View style={[styles.brandDot, { backgroundColor: palette.danger }]} />
            <Text style={[styles.brandTitle, { color: palette.fgPrimary }]}>M BOTS</Text>
          </View>

          <View style={styles.topActions}>
            <Pressable
              onPress={() => setAvatarStyle(avatarStyle === 'colour' ? 'mono' : 'colour')}
              accessibilityLabel="Toggle Colour or Mono pixel avatars"
              style={[
                styles.iconPill,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <Palette size={14} color={palette.fgPrimary} />
              <Text style={[styles.iconPillText, { color: palette.fgPrimary }]}>
                {avatarStyle === 'mono' ? 'MONO' : 'COLOUR'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => router.push('/(tabs)/computers')}
              style={[
                styles.computerPill,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <Monitor size={13} color={palette.fgPrimary} />
              <Text
                style={[styles.computerPillText, { color: palette.fgPrimary }]}
                numberOfLines={1}
              >
                {activeComputer.displayName}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Live connection status + sync timestamp */}
        <View style={styles.statusRow}>
          <StatusPill
            state={connectionState}
            routeKind={activeRouteKind ?? activeComputer.activeRouteKind}
            pingMs={lastPingMs}
            palette={palette}
          />
          <Text style={[styles.syncText, { color: palette.fgMuted }]}>
            {formatSyncTime(activeComputer.lastSyncedAt)}
          </Text>
        </View>

        {/* Revoked banner */}
        {connectionState === 'revoked' ? (
          <View
            style={[
              styles.alertBanner,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={16} color={palette.dangerInk} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.alertTitle, { color: palette.dangerInk }]}>
                Phone access was revoked on desktop
              </Text>
              <Text style={[styles.alertBody, { color: palette.fgPrimary }]}>
                {connectionError || 'Generate a fresh QR code in Settings → Phone Access to pair again.'}
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/pair')}
              style={[styles.inlineBtn, { backgroundColor: palette.danger }]}
            >
              <Text style={styles.inlineBtnLightText}>Pair</Text>
            </Pressable>
          </View>
        ) : connectionState === 'offline' ? (
          <View
            style={[
              styles.alertBanner,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.alertTitle, { color: palette.fgPrimary }]}>
                Showing cached team offline
              </Text>
              <Text style={[styles.alertBody, { color: palette.fgMuted }]} numberOfLines={2}>
                {connectionError || 'Desktop is asleep or on another network.'}
              </Text>
            </View>
            <Pressable
              onPress={() => void connectActiveComputer()}
              style={[
                styles.inlineBtn,
                { backgroundColor: palette.accent, flexDirection: 'row', gap: 5 },
              ]}
            >
              <RefreshCw size={12} color={palette.accentFg} />
              <Text style={[styles.inlineBtnDarkText, { color: palette.accentFg }]}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Pinned M Muse Bot Section */}
        <MusePulseCard
          pulse={musePulse}
          online={connectionState === 'online'}
          palette={palette}
          onPress={() => setMuseModalOpen(true)}
        />

        {/* Minion Team Roster */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: palette.fgMuted }]}>
            YOUR TEAM · {minions.length} {minions.length === 1 ? 'BOT' : 'BOTS'}
          </Text>
          {musePulse && musePulse.channelsCount > 0 ? (
            <Text style={[styles.sectionMeta, { color: palette.fgMuted }]}>
              {musePulse.channelsCount} CHANNELS
            </Text>
          ) : null}
        </View>

        {minions.length === 0 ? (
          <View
            style={[
              styles.emptyRosterCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.emptyRosterTitle, { color: palette.fgPrimary }]}>
              No bots synced yet
            </Text>
            <Text style={[styles.emptyRosterBody, { color: palette.fgSecondary }]}>
              Hire bots on M Bots Desktop (or pull down to refresh once connected). Hiring directly
              from your phone arrives in Bucket M.05.
            </Text>
          </View>
        ) : (
          <View style={styles.rosterList}>
            {minions.map((m) => (
              <MinionRow
                key={m.id}
                minion={m}
                palette={palette}
                monoAvatars={monoAvatars}
                onPress={() => setSelectedMinion(m)}
              />
            ))}
          </View>
        )}
      </ScrollView>

      {/* M Muse Pulse Preview Modal */}
      <Modal
        visible={museModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMuseModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: palette.surface, borderColor: palette.borderStrong },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={styles.brandRow}>
                <View style={[styles.brandDot, { backgroundColor: palette.danger }]} />
                <Text style={[styles.brandTitle, { color: palette.fgPrimary }]}>M MUSE PULSE</Text>
              </View>
              <Pressable onPress={() => setMuseModalOpen(false)} hitSlop={10}>
                <X size={20} color={palette.fgPrimary} />
              </Pressable>
            </View>

            <Text style={[styles.modalBody, { color: palette.fgSecondary }]}>
              Live snapshot synced over end-to-end encryption from {activeComputer.displayName} (
              {musePulse?.museNamespaceVersion ?? 'muse-v1'}).
            </Text>

            <View
              style={[
                styles.detailTable,
                { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
              ]}
            >
              <DetailLine
                label="Pending approvals"
                value={String(musePulse?.pendingApprovalsCount ?? 0)}
                palette={palette}
              />
              <DetailLine
                label="Pending hire/schedule proposals"
                value={String(musePulse?.pendingProposalsCount ?? 0)}
                palette={palette}
              />
              <DetailLine
                label="Open CRM deals"
                value={String(musePulse?.openDealsCount ?? 0)}
                palette={palette}
              />
              <DetailLine
                label="Pinned Spaces"
                value={String(musePulse?.spacesCount ?? 0)}
                palette={palette}
              />
              <DetailLine
                label="Unread Heartbeats"
                value={String(musePulse?.unreadHeartbeatsCount ?? 0)}
                palette={palette}
              />
            </View>

            <Text style={[styles.modalNote, { color: palette.fgMuted }]}>
              Next buckets unlock interactive M Muse chat & proposals (M.03), high-risk approval
              cards & Heartbeat alerts (M.04), and live Pinned Spaces (M.05).
            </Text>
          </View>
        </View>
      </Modal>

      {/* Minion Preview Modal */}
      <Modal
        visible={selectedMinion !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedMinion(null)}
      >
        <View style={styles.modalOverlay}>
          {selectedMinion ? (
            <View
              style={[
                styles.modalCard,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <View style={styles.modalHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <MinionAvatar
                    characterId={selectedMinion.characterId}
                    paletteId={selectedMinion.paletteId}
                    size={48}
                    mono={monoAvatars}
                    wellColor={palette.botWell}
                  />
                  <View>
                    <Text style={[styles.modalName, { color: palette.fgPrimary }]}>
                      {selectedMinion.name}
                    </Text>
                    <Text style={[styles.modalSub, { color: palette.fgSecondary }]}>
                      Role: {selectedMinion.roleId}
                    </Text>
                  </View>
                </View>
                <Pressable onPress={() => setSelectedMinion(null)} hitSlop={10}>
                  <X size={20} color={palette.fgPrimary} />
                </Pressable>
              </View>

              <View
                style={[
                  styles.detailTable,
                  { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                ]}
              >
                <DetailLine
                  label="Permission mode"
                  value={selectedMinion.permissionLevel}
                  palette={palette}
                />
                <DetailLine
                  label="Computer assignment"
                  value={
                    selectedMinion.computerAssignmentMode === 'auto'
                      ? 'Auto (eligible computers)'
                      : selectedMinion.assignedComputerId ?? activeComputer.displayName
                  }
                  palette={palette}
                />
                <DetailLine
                  label="Pinned"
                  value={selectedMinion.pinned ? 'Yes' : 'No'}
                  palette={palette}
                />
              </View>

              <Text style={[styles.modalNote, { color: palette.fgMuted }]}>
                Cached offline in your phone database. Live 1-on-1 streaming chat, voice dictation,
                and offline message outbox unlock in Bucket M.03.
              </Text>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

function DetailLine({
  label,
  value,
  palette,
}: {
  label: string;
  value: string;
  palette: ReturnType<typeof useNothingTheme>['palette'];
}) {
  return (
    <View style={styles.detailLine}>
      <Text style={[styles.detailLabel, { color: palette.fgSecondary }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: palette.fgPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyContainer: {
    flexGrow: 1,
    paddingHorizontal: 20,
    gap: 20,
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    gap: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
  },
  brandTitle: {
    fontFamily: MONO_FONT,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  showcaseCard: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 22,
    gap: 14,
    alignItems: 'center',
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    marginBottom: 4,
  },
  heroHeading: {
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  heroBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  ctaStack: {
    gap: 10,
  },
  primaryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 999,
    paddingVertical: 15,
    paddingHorizontal: 20,
  },
  primaryCtaText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryCta: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  secondaryCtaText: {
    fontSize: 14,
    fontWeight: '600',
  },
  trustStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  trustText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  iconPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  iconPillText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  computerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 150,
  },
  computerPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  syncText: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
  },
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  alertTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  alertBody: {
    fontSize: 12,
    lineHeight: 16,
  },
  inlineBtn: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  inlineBtnLightText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  inlineBtnDarkText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  sectionMeta: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '600',
  },
  rosterList: {
    gap: 9,
  },
  emptyRosterCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  emptyRosterTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  emptyRosterBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalName: {
    fontSize: 17,
    fontWeight: '700',
  },
  modalSub: {
    fontSize: 12.5,
  },
  modalBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  detailTable: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  detailLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  detailLabel: {
    fontSize: 12.5,
  },
  detailValue: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    fontWeight: '700',
  },
  modalNote: {
    fontSize: 12,
    lineHeight: 17,
  },
});
