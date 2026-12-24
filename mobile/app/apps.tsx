import React, { useEffect, useMemo, useState } from 'react';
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
  ArrowLeft,
  CheckCircle2,
  Plug,
  ShieldCheck,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileAppAccessMode } from '../../shared/mobile-protocol';
import { MinionAvatar } from '../src/components/MinionAvatar';
import { useMobileStore } from '../src/store/mobileStore';
import { MONO_FONT } from '../src/theme/tokens';
import { useNothingTheme } from '../src/theme/useNothingTheme';

const MODE_OPTIONS: Array<{ id: MobileAppAccessMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'read_only', label: 'Read' },
  { id: 'ask_to_act', label: 'Can act' },
];

export default function ConnectedAppsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const minions = useMobileStore((s) => s.minions);
  const connectedApps = useMobileStore((s) => s.connectedApps);
  const appPermissions = useMobileStore((s) => s.appPermissions);
  const connectionState = useMobileStore((s) => s.connectionState);
  const loadConnectedApps = useMobileStore((s) => s.loadConnectedApps);
  const setAppPermission = useMobileStore((s) => s.setAppPermission);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  useEffect(() => {
    void loadConnectedApps().catch(() => {});
  }, [connectionState, loadConnectedApps]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadConnectedApps();
    } finally {
      setRefreshing(false);
    }
  };

  const getBotMode = (minionId: string, appId: string): MobileAppAccessMode => {
    const hit = appPermissions.find((p) => p.minionId === minionId && p.appId === appId);
    if (!hit) return 'off';
    return hit.accessMode === 'ask_to_act' ? 'ask_to_act' : 'read_only';
  };

  const handleToggle = async (
    minionId: string,
    minionName: string,
    appId: string,
    appName: string,
    mode: MobileAppAccessMode,
  ) => {
    if (!canMutate || busyKey) return;
    const key = `${minionId}:${appId}`;
    setBusyKey(key);
    setErrorText(null);
    try {
      await setAppPermission(minionId, appId, mode);
      setNoticeText(
        `${minionName} → ${appName}: ${
          mode === 'off' ? 'Off' : mode === 'read_only' ? 'Read only' : 'Can act'
        }`,
      );
      setTimeout(() => setNoticeText(null), 2200);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to update permission.');
    } finally {
      setBusyKey(null);
    }
  };

  const connectedCount = connectedApps.filter((a) => a.status === 'connected').length;

  return (
    <View style={{ flex: 1, backgroundColor: palette.canvas }}>
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 8,
            backgroundColor: palette.surface,
            borderBottomColor: palette.borderSubtle,
          },
        ]}
      >
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          accessibilityLabel="Back"
          style={[
            styles.backBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]}>Connected Apps</Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            APP HEALTH & BOT ACCESS
          </Text>
        </View>
        <View
          style={[
            styles.liveBadge,
            {
              backgroundColor: isOnline ? palette.surface2 : palette.dangerSubtle,
              borderColor: isOnline ? palette.borderSubtle : palette.dangerBorder,
            },
          ]}
        >
          <View
            style={[
              styles.liveDot,
              { backgroundColor: isOnline ? palette.statusOnline : palette.statusOffline },
            ]}
          />
          <Text
            style={[
              styles.liveText,
              { color: isOnline ? palette.fgSecondary : palette.dangerInk },
            ]}
          >
            {isOnline ? 'LIVE' : 'CACHED'}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 28 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={palette.fgPrimary}
          />
        }
      >
        {/* Strict Desktop-Only Credentials Notice (D-M5) */}
        <View
          style={[
            styles.trustCard,
            { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
          ]}
        >
          <ShieldCheck size={17} color={palette.fgPrimary} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[styles.trustTitle, { color: palette.fgPrimary }]}>
              Credentials stay strictly on your desktop
            </Text>
            <Text style={[styles.trustBody, { color: palette.fgSecondary }]}>
              OAuth sign-ins, Composio keys, and MCP secrets never leave your PC. Add or reconnect
              apps on desktop; manage per-bot permissions live here.
            </Text>
          </View>
        </View>

        {/* Summary KPI Strip */}
        <View style={styles.kpiRow}>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
              {connectedApps.length}
            </Text>
            <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>TOTAL APPS</Text>
          </View>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.kpiValue, { color: palette.statusOnline }]}>
              {connectedCount}
            </Text>
            <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>CONNECTED</Text>
          </View>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
              {appPermissions.length}
            </Text>
            <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>BOT GRANTS</Text>
          </View>
        </View>

        {errorText ? (
          <View
            style={[
              styles.feedbackBanner,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={15} color={palette.dangerInk} />
            <Text style={[styles.feedbackText, { color: palette.dangerInk }]}>{errorText}</Text>
          </View>
        ) : null}

        {noticeText ? (
          <View
            style={[
              styles.feedbackBanner,
              { backgroundColor: palette.surface, borderColor: palette.statusOnline },
            ]}
          >
            <CheckCircle2 size={15} color={palette.statusOnline} />
            <Text style={[styles.feedbackText, { color: palette.fgPrimary }]}>{noticeText}</Text>
          </View>
        ) : null}

        {connectedApps.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Plug size={24} color={palette.fgMuted} />
            <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
              No Connected Apps configured
            </Text>
            <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
              Open M Bots on your desktop and connect Gmail, Stripe, Slack, or custom MCP servers in
              Settings → Connected Apps.
            </Text>
          </View>
        ) : (
          connectedApps.map((app) => {
            const statusColor =
              app.status === 'connected'
                ? palette.statusOnline
                : app.status === 'error'
                  ? palette.danger
                  : palette.fgMuted;
            return (
              <View
                key={app.id}
                style={[
                  styles.appCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <View style={styles.appHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.appName, { color: palette.fgPrimary }]}>{app.name}</Text>
                    <Text style={[styles.appMeta, { color: palette.fgMuted }]}>
                      {app.kind.toUpperCase()} · {app.category.toUpperCase()} · {app.toolCount}{' '}
                      {app.toolCount === 1 ? 'TOOL' : 'TOOLS'}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusPill,
                      { backgroundColor: palette.surface2, borderColor: statusColor },
                    ]}
                  >
                    <View style={[styles.liveDot, { backgroundColor: statusColor }]} />
                    <Text style={[styles.statusPillText, { color: statusColor }]}>
                      {app.status.replace('_', ' ').toUpperCase()}
                    </Text>
                  </View>
                </View>

                {app.lastError ? (
                  <View
                    style={[
                      styles.errorStrip,
                      { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
                    ]}
                  >
                    <Text style={[styles.errorStripText, { color: palette.dangerInk }]}>
                      {app.lastError}
                    </Text>
                  </View>
                ) : null}

                {/* Per-Bot Permission Matrix */}
                <View style={styles.botList}>
                  {minions.map((m) => {
                    const currentMode = getBotMode(m.id, app.id);
                    const isBusy = busyKey === `${m.id}:${app.id}`;
                    return (
                      <View
                        key={m.id}
                        style={[
                          styles.botPermRow,
                          { borderTopColor: palette.borderSubtle },
                        ]}
                      >
                        <View style={styles.botIdentity}>
                          <MinionAvatar
                            characterId={m.characterId}
                            paletteId={m.paletteId}
                            size={28}
                            mono={monoAvatars}
                            wellColor={palette.botWell}
                          />
                          <Text
                            style={[styles.botName, { color: palette.fgPrimary }]}
                            numberOfLines={1}
                          >
                            {m.name}
                          </Text>
                        </View>

                        <View style={styles.miniSegments}>
                          {MODE_OPTIONS.map((opt) => {
                            const selected = currentMode === opt.id;
                            return (
                              <Pressable
                                key={opt.id}
                                disabled={!canMutate || isBusy}
                                onPress={() =>
                                  void handleToggle(m.id, m.name, app.id, app.name, opt.id)
                                }
                                accessibilityLabel={`${m.name} ${app.name} ${opt.label}`}
                                style={[
                                  styles.miniPill,
                                  {
                                    backgroundColor: selected
                                      ? opt.id === 'ask_to_act'
                                        ? palette.danger
                                        : palette.accent
                                      : palette.surface2,
                                    borderColor: selected
                                      ? opt.id === 'ask_to_act'
                                        ? palette.danger
                                        : palette.accent
                                      : palette.borderSubtle,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.miniPillText,
                                    {
                                      color: selected
                                        ? opt.id === 'ask_to_act'
                                          ? '#FFFFFF'
                                          : palette.accentFg
                                        : palette.fgMuted,
                                    },
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  headerSub: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  liveText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  trustCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
  },
  trustTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  trustBody: {
    fontSize: 12,
    lineHeight: 17,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiCard: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 3,
  },
  kpiValue: {
    fontFamily: MONO_FONT,
    fontSize: 19,
    fontWeight: '700',
  },
  kpiLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 22,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  appCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  appHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  appName: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  appMeta: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusPillText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  errorStrip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  errorStripText: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  botList: {
    marginTop: 2,
  },
  botPermRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderTopWidth: 1,
    paddingTop: 9,
    marginTop: 9,
  },
  botIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  botName: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  miniSegments: {
    flexDirection: 'row',
    gap: 5,
  },
  miniPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  miniPillText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
});
