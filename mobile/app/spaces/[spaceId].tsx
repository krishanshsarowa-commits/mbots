import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  ArrowLeft,
  CheckSquare,
  Pin,
  PinOff,
  Square,
  Trash2,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

export default function MuseSpaceDetailScreen() {
  const { spaceId: rawId } = useLocalSearchParams<{ spaceId: string }>();
  const spaceId = Array.isArray(rawId) ? rawId[0] ?? '' : rawId ?? '';

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const museSpaces = useMobileStore((s) => s.museSpaces);

  const loadMuseSpaces = useMobileStore((s) => s.loadMuseSpaces);
  const toggleMuseChecklist = useMobileStore((s) => s.toggleMuseChecklist);
  const toggleMuseSpacePin = useMobileStore((s) => s.toggleMuseSpacePin);
  const deleteMuseSpace = useMobileStore((s) => s.deleteMuseSpace);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const space = useMemo(
    () => museSpaces.find((s) => s.id === spaceId) ?? null,
    [museSpaces, spaceId],
  );

  const [refreshing, setRefreshing] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    void loadMuseSpaces().catch(() => {});
  }, [connectionState, loadMuseSpaces]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadMuseSpaces();
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleChecklist = async (widgetId: string, itemId: string) => {
    if (!canMutate || busyItemId) return;
    setBusyItemId(itemId);
    setErrorText(null);
    try {
      await toggleMuseChecklist(widgetId, itemId);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to toggle checklist item.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleTogglePin = async () => {
    if (!canMutate || !space) return;
    setErrorText(null);
    try {
      await toggleMuseSpacePin(space.id);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to update pin status.');
    }
  };

  const handleDelete = () => {
    if (!canMutate || !space) return;
    Alert.alert(
      'Delete Space?',
      `Remove "${space.title}" from M Muse on desktop?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteMuseSpace(space.id)
              .then(() => router.back())
              .catch((err) =>
                setErrorText(err instanceof Error ? err.message : 'Failed to delete Space.'),
              );
          },
        },
      ],
    );
  };

  const sortedWidgets = useMemo(
    () => [...(space?.widgets ?? [])].sort((a, b) => a.widgetOrder - b.widgetOrder),
    [space],
  );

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
          accessibilityLabel="Back to M Muse"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>

        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]} numberOfLines={1}>
            {space?.title ?? 'M Muse Space'}
          </Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            {space?.pinned ? 'PINNED SPACE' : 'M MUSE SPACE'} · {sortedWidgets.length}{' '}
            {sortedWidgets.length === 1 ? 'WIDGET' : 'WIDGETS'}
          </Text>
        </View>

        {space ? (
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => void handleTogglePin()}
              disabled={!canMutate}
              accessibilityLabel={space.pinned ? 'Unpin Space' : 'Pin Space'}
              style={[
                styles.iconBtn,
                {
                  backgroundColor: space.pinned ? palette.dangerSubtle : palette.surface2,
                  borderColor: space.pinned ? palette.dangerBorder : palette.borderSubtle,
                  opacity: canMutate ? 1 : 0.45,
                },
              ]}
            >
              {space.pinned ? (
                <PinOff size={16} color={palette.dangerInk} />
              ) : (
                <Pin size={16} color={palette.fgPrimary} />
              )}
            </Pressable>
            <Pressable
              onPress={handleDelete}
              disabled={!canMutate}
              accessibilityLabel="Delete Space"
              style={[
                styles.iconBtn,
                {
                  backgroundColor: palette.surface2,
                  borderColor: palette.borderSubtle,
                  opacity: canMutate ? 1 : 0.45,
                },
              ]}
            >
              <Trash2 size={16} color={palette.dangerInk} />
            </Pressable>
          </View>
        ) : null}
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
        {errorText ? (
          <View
            style={[
              styles.errorCard,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={15} color={palette.dangerInk} />
            <Text style={[styles.errorText, { color: palette.dangerInk }]}>{errorText}</Text>
          </View>
        ) : null}

        {!space ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
              Space not found
            </Text>
            <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
              Pull to refresh or return to the M Muse area to view available Pinned Spaces.
            </Text>
          </View>
        ) : (
          <>
            {space.description ? (
              <Text style={[styles.description, { color: palette.fgSecondary }]}>
                {space.description}
              </Text>
            ) : null}

            {sortedWidgets.map((w) => (
              <View
                key={w.id}
                style={[
                  styles.widgetCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <View style={styles.widgetHeader}>
                  <Text style={[styles.widgetTitle, { color: palette.fgPrimary }]}>
                    {w.title}
                  </Text>
                  <View
                    style={[
                      styles.kindBadge,
                      { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <Text style={[styles.kindText, { color: palette.fgMuted }]}>
                      {w.widgetKind.replace('_', ' ').toUpperCase()}
                    </Text>
                  </View>
                </View>

                {/* Metrics Grid */}
                {w.metrics.length > 0 ? (
                  <View style={styles.metricsGrid}>
                    {w.metrics.map((m, idx) => (
                      <View
                        key={`${w.id}-m-${idx}`}
                        style={[
                          styles.metricTile,
                          {
                            backgroundColor: palette.surface2,
                            borderColor:
                              m.tone === 'attention' || m.tone === 'danger'
                                ? palette.dangerBorder
                                : palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.metricValue,
                            {
                              color:
                                m.tone === 'attention' || m.tone === 'danger'
                                  ? palette.dangerInk
                                  : palette.fgPrimary,
                            },
                          ]}
                        >
                          {m.value}
                        </Text>
                        <Text style={[styles.metricLabel, { color: palette.fgMuted }]}>
                          {m.label.toUpperCase()}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {/* Items / Interactive Checklist */}
                {w.items.length > 0 ? (
                  <View style={styles.itemsList}>
                    {w.items.map((item) => {
                      const isChecklist = item.done !== null && item.done !== undefined;
                      const isDone = item.done === true;
                      const isBusy = busyItemId === item.id;
                      return (
                        <Pressable
                          key={item.id}
                          disabled={!isChecklist || !canMutate || isBusy}
                          onPress={() => {
                            if (isChecklist) {
                              void handleToggleChecklist(w.id, item.id);
                            }
                          }}
                          accessibilityLabel={
                            isChecklist
                              ? `${isDone ? 'Uncheck' : 'Check'} ${item.title}`
                              : item.title
                          }
                          style={({ pressed }) => [
                            styles.itemRow,
                            {
                              backgroundColor: palette.surface2,
                              borderColor: isDone ? palette.borderSubtle : palette.borderStrong,
                              opacity: isBusy ? 0.55 : pressed && isChecklist ? 0.8 : 1,
                            },
                          ]}
                        >
                          {isChecklist ? (
                            isDone ? (
                              <CheckSquare size={18} color={palette.statusOnline} />
                            ) : (
                              <Square size={18} color={palette.fgPrimary} />
                            )
                          ) : null}
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text
                              style={[
                                styles.itemTitle,
                                {
                                  color: isDone ? palette.fgMuted : palette.fgPrimary,
                                  textDecorationLine: isDone ? 'line-through' : 'none',
                                },
                              ]}
                            >
                              {item.title}
                            </Text>
                            {item.subtitle ? (
                              <Text style={[styles.itemSubtitle, { color: palette.fgSecondary }]}>
                                {item.subtitle}
                              </Text>
                            ) : null}
                          </View>
                          {item.badge ? (
                            <View
                              style={[
                                styles.itemBadge,
                                {
                                  backgroundColor: palette.surface,
                                  borderColor: palette.borderSubtle,
                                },
                              ]}
                            >
                              <Text style={[styles.itemBadgeText, { color: palette.fgMuted }]}>
                                {item.badge}
                              </Text>
                            </View>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ) : w.metrics.length === 0 ? (
                  <Text style={[styles.emptyWidgetText, { color: palette.fgMuted }]}>
                    {w.emptyText || 'Nothing to show here yet.'}
                  </Text>
                ) : null}
              </View>
            ))}
          </>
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
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: '700',
  },
  headerSub: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 7,
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  description: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  widgetCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  widgetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  widgetTitle: {
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  kindBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  kindText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricTile: {
    minWidth: '46%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 3,
  },
  metricValue: {
    fontFamily: MONO_FONT,
    fontSize: 18,
    fontWeight: '700',
  },
  metricLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  itemsList: {
    gap: 8,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  itemTitle: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  itemSubtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  itemBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  itemBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  emptyWidgetText: {
    fontSize: 12.5,
  },
});
