import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  Home,
  Monitor,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusPill } from '../../src/components/StatusPill';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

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
  const forgetComputer = useMobileStore((s) => s.forgetComputer);
  const pingActiveComputer = useMobileStore((s) => s.pingActiveComputer);

  const [pinging, setPinging] = useState(false);

  const handlePing = async () => {
    setPinging(true);
    try {
      await pingActiveComputer();
    } finally {
      setPinging(false);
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
                        {pinging ? 'Testing…' : 'Ping E2EE'}
                      </Text>
                    </Pressable>
                  )}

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
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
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
