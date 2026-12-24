import React from 'react';
import {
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
  ArrowLeftRight,
  BellRing,
  ChevronRight,
  Clock,
  MessageSquare,
  Monitor,
  Palette,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarGroup } from '../../src/components/AvatarGroup';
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
  const channels = useMobileStore((s) => s.channels);
  const minionExpressions = useMobileStore((s) => s.minionExpressions);
  const outbox = useMobileStore((s) => s.outbox);
  const musePulse = useMobileStore((s) => s.musePulse);
  const museThreads = useMobileStore((s) => s.museThreads);
  const approvalsInbox = useMobileStore((s) => s.approvalsInbox);
  const heartbeats = useMobileStore((s) => s.heartbeats);
  const workspaceMode = useMobileStore((s) => s.workspaceMode);
  const connectionState = useMobileStore((s) => s.connectionState);
  const activeRouteKind = useMobileStore((s) => s.activeRouteKind);
  const lastPingMs = useMobileStore((s) => s.lastPingMs);
  const connectionError = useMobileStore((s) => s.connectionError);
  const syncing = useMobileStore((s) => s.syncing);
  const avatarStyle = useMobileStore((s) => s.avatarStyle);
  const setAvatarStyle = useMobileStore((s) => s.setAvatarStyle);
  const setWorkspaceMode = useMobileStore((s) => s.setWorkspaceMode);
  const refreshActiveComputer = useMobileStore((s) => s.refreshActiveComputer);
  const connectActiveComputer = useMobileStore((s) => s.connectActiveComputer);
  const flushOutbox = useMobileStore((s) => s.flushOutbox);

  const activeComputer =
    computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? computers[0] ?? null;

  const pendingApprovalsCount =
    approvalsInbox.actionApprovals.length +
    approvalsInbox.pendingProposals.length +
    approvalsInbox.highRiskMessengerLocks.length;
  const unreadHeartbeatsCount = heartbeats.unreadRuns.filter((r) => r.unread).length;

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

  const isMuseArea = workspaceMode === 'muse';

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
        {/* Top bar — Top-left brand button switches cleanly between M BOTS and M MUSE areas */}
        <View style={styles.topBar}>
          <Pressable
            onPress={() => setWorkspaceMode(isMuseArea ? 'mbots' : 'muse')}
            accessibilityLabel={
              isMuseArea ? 'Switch from M Muse to M Bots' : 'Switch from M Bots to M Muse'
            }
            style={({ pressed }) => [
              styles.brandSwitchBtn,
              {
                backgroundColor: isMuseArea ? palette.dangerSubtle : palette.surface,
                borderColor: isMuseArea ? palette.dangerBorder : palette.borderStrong,
                opacity: pressed ? 0.82 : 1,
              },
            ]}
          >
            <View style={[styles.brandDot, { backgroundColor: palette.danger }]} />
            <Text style={[styles.brandTitle, { color: palette.fgPrimary }]}>
              {isMuseArea ? 'M MUSE' : 'M BOTS'}
            </Text>
            <ArrowLeftRight
              size={13}
              color={isMuseArea ? palette.dangerInk : palette.fgMuted}
            />
          </Pressable>

          <View style={styles.topActions}>
            {!isMuseArea ? (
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
            ) : null}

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

        {/* Revoked / Offline banners */}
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
                Showing cached workspace offline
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

        {/* Queued Offline Outbox Banner */}
        {outbox.length > 0 ? (
          <View
            style={[
              styles.alertBanner,
              { backgroundColor: palette.surface, borderColor: palette.borderStrong },
            ]}
          >
            <Clock size={15} color={palette.danger} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.alertTitle, { color: palette.fgPrimary }]}>
                {outbox.length} queued {outbox.length === 1 ? 'message' : 'messages'}
              </Text>
              <Text style={[styles.alertBody, { color: palette.fgMuted }]}>
                {connectionState === 'online'
                  ? 'Delivering to desktop in order…'
                  : 'Will send automatically in FIFO order once reconnected.'}
              </Text>
            </View>
            {connectionState === 'online' ? (
              <Pressable
                onPress={() => void flushOutbox()}
                style={[styles.inlineBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={[styles.inlineBtnDarkText, { color: palette.accentFg }]}>Send</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* ================= SEPARATE M MUSE AREA ================= */}
        {isMuseArea ? (
          <>
            <MusePulseCard
              pulse={musePulse}
              online={connectionState === 'online'}
              palette={palette}
              onPress={() => router.push('/muse')}
            />

            <Pressable
              onPress={() => router.push('/muse')}
              style={({ pressed }) => [
                styles.museChatCta,
                { backgroundColor: palette.danger, opacity: pressed ? 0.88 : 1 },
              ]}
            >
              <Sparkles size={17} color="#FFFFFF" />
              <Text style={styles.museChatCtaText}>Open M Muse Chat & Proposals</Text>
              <ChevronRight size={17} color="#FFFFFF" />
            </Pressable>

            {/* Quick Inbox jump if approvals or Heartbeats need attention */}
            {pendingApprovalsCount > 0 || unreadHeartbeatsCount > 0 ? (
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/inbox',
                    params: {
                      segment: pendingApprovalsCount > 0 ? 'approvals' : 'heartbeats',
                    },
                  })
                }
                style={({ pressed }) => [
                  styles.attentionCard,
                  {
                    backgroundColor: palette.dangerSubtle,
                    borderColor: palette.dangerBorder,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <BellRing size={16} color={palette.dangerInk} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.alertTitle, { color: palette.dangerInk }]}>
                    {pendingApprovalsCount > 0
                      ? `${pendingApprovalsCount} pending ${pendingApprovalsCount === 1 ? 'approval' : 'approvals'}`
                      : `${unreadHeartbeatsCount} unread Heartbeat ${unreadHeartbeatsCount === 1 ? 'alert' : 'alerts'}`}
                  </Text>
                  <Text style={[styles.alertBody, { color: palette.fgPrimary }]}>
                    Tap to inspect and decide live in Inbox.
                  </Text>
                </View>
                <ChevronRight size={16} color={palette.dangerInk} />
              </Pressable>
            ) : null}

            {/* Recent M Muse Conversations */}
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: palette.fgMuted }]}>
                M MUSE CONVERSATIONS · {museThreads.length}
              </Text>
              <Text style={[styles.sectionMeta, { color: palette.fgMuted }]}>SIMPLE MODE</Text>
            </View>

            {museThreads.length === 0 ? (
              <View
                style={[
                  styles.emptyRosterCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.emptyRosterTitle, { color: palette.fgPrimary }]}>
                  Start your first M Muse conversation
                </Text>
                <Text style={[styles.emptyRosterBody, { color: palette.fgSecondary }]}>
                  Ask M Muse for a business pulse, propose hiring a new bot, or schedule recurring
                  briefings. Tap “M MUSE ⇄” at top-left anytime to return to M Bots.
                </Text>
              </View>
            ) : (
              <View style={styles.rosterList}>
                {museThreads.slice(0, 6).map((th) => (
                  <Pressable
                    key={th.id}
                    onPress={() => router.push('/muse')}
                    style={({ pressed }) => [
                      styles.channelRow,
                      {
                        backgroundColor: palette.surface,
                        borderColor: palette.borderSubtle,
                        opacity: pressed ? 0.84 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.museThreadIcon,
                        { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <MessageSquare size={15} color={palette.fgPrimary} />
                    </View>
                    <View style={styles.channelBody}>
                      <Text
                        style={[styles.channelName, { color: palette.fgPrimary }]}
                        numberOfLines={1}
                      >
                        {th.title}
                      </Text>
                      <Text
                        style={[styles.channelPreview, { color: palette.fgSecondary }]}
                        numberOfLines={1}
                      >
                        {th.lastMessagePreview || 'Open M Muse conversation'}
                      </Text>
                    </View>
                    <ChevronRight size={16} color={palette.fgMuted} />
                  </Pressable>
                ))}
              </View>
            )}
          </>
        ) : (
          /* ================= SEPARATE M BOTS AREA ================= */
          <>
            {/* Compact Needs You shortcut when real approvals are waiting */}
            {pendingApprovalsCount > 0 ? (
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/(tabs)/inbox', params: { segment: 'approvals' } })
                }
                style={({ pressed }) => [
                  styles.attentionCard,
                  {
                    backgroundColor: palette.dangerSubtle,
                    borderColor: palette.dangerBorder,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View style={[styles.brandDot, { backgroundColor: palette.danger }]} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.alertTitle, { color: palette.dangerInk }]}>
                    {pendingApprovalsCount}{' '}
                    {pendingApprovalsCount === 1 ? 'action needs' : 'actions need'} your approval
                  </Text>
                  <Text style={[styles.alertBody, { color: palette.fgPrimary }]}>
                    Review full verification details in Inbox before approving.
                  </Text>
                </View>
                <ChevronRight size={16} color={palette.dangerInk} />
              </Pressable>
            ) : null}

            {/* Group Channels Section */}
            {channels.length > 0 ? (
              <>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, { color: palette.fgMuted }]}>
                    GROUP CHANNELS · {channels.length}
                  </Text>
                  <Text style={[styles.sectionMeta, { color: palette.fgMuted }]}>
                    @MENTION READY
                  </Text>
                </View>

                <View style={styles.rosterList}>
                  {channels.map((ch) => (
                    <Pressable
                      key={ch.id}
                      onPress={() =>
                        router.push({
                          pathname: '/channel/[channelId]',
                          params: { channelId: ch.id },
                        })
                      }
                      style={({ pressed }) => [
                        styles.channelRow,
                        {
                          backgroundColor: palette.surface,
                          borderColor: palette.borderSubtle,
                          opacity: pressed ? 0.84 : 1,
                        },
                      ]}
                    >
                      <AvatarGroup
                        members={ch.members}
                        size={30}
                        mono={monoAvatars}
                        palette={palette}
                      />
                      <View style={styles.channelBody}>
                        <Text
                          style={[styles.channelName, { color: palette.fgPrimary }]}
                          numberOfLines={1}
                        >
                          # {ch.name}
                        </Text>
                        <Text
                          style={[styles.channelPreview, { color: palette.fgSecondary }]}
                          numberOfLines={1}
                        >
                          {ch.lastMessagePreview ||
                            ch.members.map((m) => m.name).join(', ') ||
                            ch.description}
                        </Text>
                      </View>
                      <ChevronRight size={16} color={palette.fgMuted} />
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            {/* Minion Team Roster */}
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: palette.fgMuted }]}>
                YOUR TEAM · {minions.length} {minions.length === 1 ? 'BOT' : 'BOTS'}
              </Text>
              <Text style={[styles.sectionMeta, { color: palette.fgMuted }]}>TAP TO CHAT</Text>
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
                  Tap “M BOTS ⇄” at top-left to switch to M Muse and hire a bot, or pull down to
                  refresh once connected.
                </Text>
              </View>
            ) : (
              <View style={styles.rosterList}>
                {minions.map((m) => (
                  <MinionRow
                    key={m.id}
                    minion={m}
                    expression={minionExpressions[m.id] ?? 'idle'}
                    palette={palette}
                    monoAvatars={monoAvatars}
                    onPress={() =>
                      router.push({ pathname: '/chat/[minionId]', params: { minionId: m.id } })
                    }
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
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
  brandSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  brandDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
  },
  brandTitle: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.3,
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
    gap: 7,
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
    maxWidth: 146,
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
  attentionCard: {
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
  museChatCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  museChatCtaText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  museThreadIcon: {
    width: 34,
    height: 34,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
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
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  channelBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  channelName: {
    fontSize: 15,
    fontWeight: '600',
  },
  channelPreview: {
    fontSize: 12.5,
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
});
