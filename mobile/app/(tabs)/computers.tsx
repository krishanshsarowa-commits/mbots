import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  Home,
  Monitor,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileRouteKind } from '../../../shared/mobile-protocol';
import { StatusPill } from '../../src/components/StatusPill';
import { ROUTE_PRIORITY } from '../../src/lib/routeWaterfall';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

const ROUTE_SHORT_LABEL: Record<MobileRouteKind, string> = {
  lan: 'LAN',
  tailscale: 'TAILSCALE',
  cloudflare: 'CLOUDFLARE',
  relay: 'RELAY',
};

export default function ComputersScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { palette } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const activeRouteKind = useMobileStore((s) => s.activeRouteKind);
  const lastPingMs = useMobileStore((s) => s.lastPingMs);
  const selectComputer = useMobileStore((s) => s.selectComputer);
  const setHomeComputer = useMobileStore((s) => s.setHomeComputer);
  const updateComputerRelayUrl = useMobileStore((s) => s.updateComputerRelayUrl);
  const probeFastestRoute = useMobileStore((s) => s.probeFastestRoute);
  const forgetComputer = useMobileStore((s) => s.forgetComputer);
  const pingActiveComputer = useMobileStore((s) => s.pingActiveComputer);

  const [pinging, setPinging] = useState(false);
  const [probingRoute, setProbingRoute] = useState(false);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);
  const [editingRelayHostId, setEditingRelayHostId] = useState<string | null>(null);
  const [relayDraft, setRelayDraft] = useState('');
  const [savingRelay, setSavingRelay] = useState(false);
  const [relayError, setRelayError] = useState<string | null>(null);

  const handlePing = async () => {
    setPinging(true);
    setRouteNotice(null);
    try {
      await pingActiveComputer();
    } finally {
      setPinging(false);
    }
  };

  const handleProbeFastest = async () => {
    setProbingRoute(true);
    setRouteNotice(null);
    try {
      const res = await probeFastestRoute();
      setRouteNotice(res.message);
    } finally {
      setProbingRoute(false);
    }
  };

  const openRelayEditor = (hostDeviceId: string, currentEndpoint: string) => {
    setEditingRelayHostId(hostDeviceId);
    setRelayDraft(currentEndpoint);
    setRelayError(null);
  };

  const handleSaveRelay = async (hostDeviceId: string) => {
    setSavingRelay(true);
    setRelayError(null);
    try {
      await updateComputerRelayUrl(hostDeviceId, relayDraft);
      setEditingRelayHostId(null);
      setRouteNotice(
        relayDraft.trim()
          ? 'Saved E2EE Relay fallback for cellular access.'
          : 'Cleared E2EE Relay fallback (direct routes only).',
      );
    } catch (err) {
      setRelayError(err instanceof Error ? err.message : 'Invalid Relay URL.');
    } finally {
      setSavingRelay(false);
    }
  };

  const confirmForget = (id: string, name: string) => {
    Alert.alert(
      `Forget ${name}?`,
      'This removes the saved session key and cached team for this computer from your phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Forget',
          style: 'destructive',
          onPress: () => void forgetComputer(id),
        },
      ],
    );
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      contentContainerStyle={[
        styles.container,
        { paddingTop: insets.top + 14, paddingBottom: insets.bottom + 24 },
      ]}
    >
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.eyebrow, { color: palette.fgMuted }]}>PAIRED HOSTS</Text>
          <Text style={[styles.title, { color: palette.fgPrimary }]}>Computers</Text>
        </View>
        <Pressable
          onPress={() => router.push('/pair')}
          style={({ pressed }) => [
            styles.addBtn,
            { backgroundColor: palette.danger, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Plus size={15} color="#FFFFFF" />
          <Text style={styles.addBtnText}>Add PC</Text>
        </Pressable>
      </View>

      {computers.length === 0 ? (
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
          ]}
        >
          <Monitor size={28} color={palette.fgMuted} />
          <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
            No computers paired yet
          </Text>
          <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
            Pair your Home computer (and any work laptops) to switch between them anytime from one
            phone.
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {computers.map((comp) => {
            const isActive = comp.hostDeviceId === activeHostDeviceId;
            return (
              <View
                key={comp.hostDeviceId}
                style={[
                  styles.card,
                  {
                    backgroundColor: palette.surface,
                    borderColor: isActive ? palette.borderStrong : palette.borderSubtle,
                  },
                ]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.nameRow}>
                    <Monitor size={17} color={palette.fgPrimary} />
                    <Text style={[styles.compName, { color: palette.fgPrimary }]} numberOfLines={1}>
                      {comp.displayName}
                    </Text>
                    {comp.isHome ? (
                      <View
                        style={[
                          styles.homeBadge,
                          { backgroundColor: palette.subtle, borderColor: palette.borderStrong },
                        ]}
                      >
                        <Home size={10} color={palette.fgPrimary} />
                        <Text style={[styles.homeBadgeText, { color: palette.fgPrimary }]}>
                          HOME
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View
                    style={[
                      styles.scopeBadge,
                      { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <Text style={[styles.scopeText, { color: palette.fgSecondary }]}>
                      {comp.scope === 'read_only' ? 'READ ONLY' : 'FULL CONTROL'}
                    </Text>
                  </View>
                </View>

                {isActive ? (
                  <StatusPill
                    state={connectionState}
                    routeKind={activeRouteKind ?? comp.activeRouteKind}
                    pingMs={lastPingMs}
                    palette={palette}
                  />
                ) : comp.status === 'revoked' ? (
                  <StatusPill state="revoked" routeKind={comp.activeRouteKind} pingMs={null} palette={palette} />
                ) : null}

                {isActive && routeNotice ? (
                  <View
                    style={[
                      styles.noticeBanner,
                      { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
                    ]}
                  >
                    <Text style={[styles.noticeText, { color: palette.fgPrimary }]}>
                      {routeNotice}
                    </Text>
                  </View>
                ) : null}

                {/* Bucket M.07: 4-Route Waterfall Priority Strip (LAN -> Tailscale -> Cloudflare -> Relay) */}
                <View style={styles.waterfallWrap}>
                  <Text style={[styles.waterfallLabel, { color: palette.fgMuted }]}>
                    4-ROUTE WATERFALL PRIORITY
                  </Text>
                  <View style={styles.waterfallRow}>
                    {ROUTE_PRIORITY.map((rk) => {
                      const matched = comp.availableRoutes.find((r) => r.routeKind === rk);
                      const configured =
                        Boolean(matched?.enabled && matched?.endpoint) ||
                        (comp.activeRouteKind === rk && Boolean(comp.wsUrl));
                      const isLiveRoute =
                        isActive &&
                        connectionState === 'online' &&
                        (activeRouteKind ?? comp.activeRouteKind) === rk;
                      return (
                        <View
                          key={rk}
                          style={[
                            styles.routePill,
                            {
                              backgroundColor: isLiveRoute
                                ? palette.accent
                                : configured
                                  ? palette.surface2
                                  : palette.canvas,
                              borderColor: isLiveRoute
                                ? palette.accent
                                : configured
                                  ? palette.borderStrong
                                  : palette.borderSubtle,
                              opacity: isLiveRoute || configured ? 1 : 0.55,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.routeDot,
                              {
                                backgroundColor: isLiveRoute
                                  ? palette.danger
                                  : configured
                                    ? palette.fgPrimary
                                    : palette.fgMuted,
                              },
                            ]}
                          />
                          <Text
                            style={[
                              styles.routePillText,
                              {
                                color: isLiveRoute
                                  ? palette.accentFg
                                  : configured
                                    ? palette.fgPrimary
                                    : palette.fgMuted,
                              },
                            ]}
                          >
                            {ROUTE_SHORT_LABEL[rk]}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>

                <View
                  style={[
                    styles.metaBox,
                    { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                  ]}
                >
                  <View style={styles.metaRow}>
                    <ShieldCheck size={13} color={palette.fgMuted} />
                    <Text style={[styles.metaLabel, { color: palette.fgMuted }]}>FINGERPRINT</Text>
                    <Text style={[styles.metaVal, { color: palette.fgPrimary }]}>
                      {comp.hostFingerprint}
                    </Text>
                  </View>
                  <Text style={[styles.endpointText, { color: palette.fgSecondary }]} numberOfLines={1}>
                    {comp.wsUrl}
                  </Text>
                </View>

                {editingRelayHostId === comp.hostDeviceId ? (
                  <View
                    style={[
                      styles.relayEditor,
                      { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
                    ]}
                  >
                    <Text style={[styles.waterfallLabel, { color: palette.fgMuted }]}>
                      SELF-HOSTED ZERO-KNOWLEDGE RELAY URL
                    </Text>
                    <TextInput
                      value={relayDraft}
                      onChangeText={(t) => {
                        setRelayDraft(t);
                        setRelayError(null);
                      }}
                      placeholder="https://relay.yourdomain.com"
                      placeholderTextColor={palette.fgMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      accessibilityLabel="Self-hosted Relay URL"
                      style={[
                        styles.relayInput,
                        {
                          color: palette.fgPrimary,
                          backgroundColor: palette.canvas,
                          borderColor: palette.borderStrong,
                        },
                      ]}
                    />
                    {relayError ? (
                      <Text style={[styles.relayErrorText, { color: palette.dangerInk }]}>
                        {relayError}
                      </Text>
                    ) : null}
                    <View style={styles.relayBtnRow}>
                      <Pressable
                        onPress={() => void handleSaveRelay(comp.hostDeviceId)}
                        disabled={savingRelay}
                        style={[styles.actionBtn, { backgroundColor: palette.accent }]}
                      >
                        {savingRelay ? (
                          <ActivityIndicator size="small" color={palette.accentFg} />
                        ) : (
                          <Text style={[styles.actionBtnText, { color: palette.accentFg }]}>
                            Save Relay
                          </Text>
                        )}
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setRelayDraft('');
                          void updateComputerRelayUrl(comp.hostDeviceId, '').then(() => {
                            setEditingRelayHostId(null);
                            setRouteNotice('Cleared E2EE Relay fallback.');
                          });
                        }}
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor: palette.canvas,
                            borderWidth: 1,
                            borderColor: palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text style={[styles.actionBtnText, { color: palette.fgSecondary }]}>
                          Clear
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setEditingRelayHostId(null)}
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor: palette.canvas,
                            borderWidth: 1,
                            borderColor: palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text style={[styles.actionBtnText, { color: palette.fgSecondary }]}>
                          Cancel
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                <View style={styles.actionsRow}>
                  {!isActive ? (
                    <Pressable
                      onPress={() => void selectComputer(comp.hostDeviceId)}
                      style={[styles.actionBtn, { backgroundColor: palette.accent }]}
                    >
                      <Text style={[styles.actionBtnText, { color: palette.accentFg }]}>
                        Switch Here
                      </Text>
                    </Pressable>
                  ) : (
                    <>
                      <Pressable
                        onPress={() => void handleProbeFastest()}
                        disabled={probingRoute}
                        accessibilityLabel="Check Fastest Route"
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor: palette.accent,
                            opacity: probingRoute ? 0.75 : 1,
                          },
                        ]}
                      >
                        {probingRoute ? (
                          <ActivityIndicator size="small" color={palette.accentFg} />
                        ) : (
                          <RefreshCw size={13} color={palette.accentFg} />
                        )}
                        <Text style={[styles.actionBtnText, { color: palette.accentFg }]}>
                          {probingRoute
                            ? 'Checking…'
                            : connectionState === 'online'
                              ? 'Check Fastest Route'
                              : 'Reconnect Waterfall'}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => void handlePing()}
                        disabled={pinging}
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor: palette.surface2,
                            borderWidth: 1,
                            borderColor: palette.borderStrong,
                          },
                        ]}
                      >
                        <Activity size={13} color={palette.fgPrimary} />
                        <Text style={[styles.actionBtnText, { color: palette.fgPrimary }]}>
                          {pinging ? 'Testing…' : 'Ping'}
                        </Text>
                      </Pressable>
                    </>
                  )}

                  <Pressable
                    onPress={() => {
                      const currentRelay =
                        comp.availableRoutes.find((r) => r.routeKind === 'relay')?.endpoint ?? '';
                      openRelayEditor(comp.hostDeviceId, currentRelay);
                    }}
                    accessibilityLabel={`Configure E2EE Relay for ${comp.displayName}`}
                    style={[
                      styles.actionBtn,
                      {
                        backgroundColor: palette.surface2,
                        borderWidth: 1,
                        borderColor: palette.borderSubtle,
                      },
                    ]}
                  >
                    <Radio size={13} color={palette.fgSecondary} />
                    <Text style={[styles.actionBtnText, { color: palette.fgSecondary }]}>
                      Relay
                    </Text>
                  </Pressable>

                  {!comp.isHome ? (
                    <Pressable
                      onPress={() => setHomeComputer(comp.hostDeviceId)}
                      style={[
                        styles.actionBtn,
                        {
                          backgroundColor: palette.surface2,
                          borderWidth: 1,
                          borderColor: palette.borderSubtle,
                        },
                      ]}
                    >
                      <Home size={13} color={palette.fgSecondary} />
                      <Text style={[styles.actionBtnText, { color: palette.fgSecondary }]}>
                        Set Home
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    onPress={() => confirmForget(comp.hostDeviceId, comp.displayName)}
                    accessibilityLabel={`Forget ${comp.displayName}`}
                    style={[
                      styles.trashBtn,
                      { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <Trash2 size={14} color={palette.dangerInk} />
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    gap: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  list: {
    gap: 12,
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  compName: {
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  homeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  homeBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9,
    fontWeight: '700',
  },
  scopeBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scopeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  metaBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  metaVal: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: '700',
    marginLeft: 'auto',
  },
  endpointText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  noticeBanner: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  noticeText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  waterfallWrap: {
    gap: 6,
  },
  waterfallLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  waterfallRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  routeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  routePillText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  relayEditor: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  relayInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  relayErrorText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  relayBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  actionBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  trashBtn: {
    marginLeft: 'auto',
    borderWidth: 1,
    borderRadius: 999,
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
