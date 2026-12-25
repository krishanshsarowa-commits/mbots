import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
  Gauge,
  Layers,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type {
  MobileUsageGroupBy,
  MobileUsageRange,
} from '../../shared/mobile-protocol';
import {
  formatBudgetUnits,
  formatKnownMicrosUsd,
  formatKnownTokens,
  formatResetCountdown,
} from '../src/lib/formatters';
import { useMobileStore } from '../src/store/mobileStore';
import { MONO_FONT, type NothingPalette } from '../src/theme/tokens';
import { useNothingTheme } from '../src/theme/useNothingTheme';

const RANGES: MobileUsageRange[] = ['24h', '7d', '30d', '90d'];
const GROUP_OPTIONS: Array<{ id: MobileUsageGroupBy; label: string }> = [
  { id: 'bot', label: 'Bot' },
  { id: 'model', label: 'Model' },
  { id: 'account', label: 'Account' },
  { id: 'computer', label: 'Computer' },
  { id: 'day', label: 'Day' },
];

const LED_SEGMENTS = 12;

function LedProgressMeter({
  percent,
  dangerThreshold = 80,
  palette,
}: {
  percent: number | null;
  dangerThreshold?: number;
  palette: NothingPalette;
}) {
  const clamped = percent == null ? 0 : Math.max(0, Math.min(100, percent));
  const filled = percent == null ? 0 : Math.round((clamped / 100) * LED_SEGMENTS);
  const isHot = clamped >= dangerThreshold;

  return (
    <View style={styles.ledRow}>
      {Array.from({ length: LED_SEGMENTS }).map((_, idx) => {
        const active = idx < filled;
        return (
          <View
            key={idx}
            style={[
              styles.ledCell,
              {
                backgroundColor: active
                  ? isHot
                    ? palette.danger
                    : palette.fgPrimary
                  : palette.surface2,
                borderColor: active
                  ? isHot
                    ? palette.danger
                    : palette.fgPrimary
                  : palette.borderSubtle,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

export default function UsageDashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const usageDashboard = useMobileStore((s) => s.usageDashboard);
  const loadUsageDashboard = useMobileStore((s) => s.loadUsageDashboard);
  const acknowledgeUsageAlert = useMobileStore((s) => s.acknowledgeUsageAlert);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [range, setRange] = useState<MobileUsageRange>(usageDashboard?.range ?? '7d');
  const [groupBy, setGroupBy] = useState<MobileUsageGroupBy>(usageDashboard?.groupBy ?? 'bot');
  const [loading, setLoading] = useState(false);
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  const fetchUsage = useCallback(
    async (nextRange: MobileUsageRange, nextGroup: MobileUsageGroupBy) => {
      setLoading(true);
      setErrorText(null);
      try {
        await loadUsageDashboard(nextRange, nextGroup);
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : 'Unable to load usage data.');
      } finally {
        setLoading(false);
      }
    },
    [loadUsageDashboard],
  );

  useEffect(() => {
    void fetchUsage(range, groupBy);
  }, [range, groupBy, connectionState, fetchUsage]);

  const handleDismissAlert = async (alertId: string) => {
    if (!canMutate || busyAlertId) return;
    setBusyAlertId(alertId);
    setErrorText(null);
    try {
      await acknowledgeUsageAlert(alertId);
      setNoticeText('Budget warning dismissed on desktop.');
      setTimeout(() => setNoticeText(null), 2400);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to dismiss budget warning.');
    } finally {
      setBusyAlertId(null);
    }
  };

  const dash = usageDashboard?.dashboard ?? null;
  const alerts = usageDashboard?.alerts ?? [];
  const budgets = usageDashboard?.budgets ?? [];

  const maxDayTokens = useMemo(() => {
    if (!dash) return 1;
    let maxVal = 0;
    for (const d of dash.days) {
      const val = d.totals.totalTokens.value ?? 0;
      if (val > maxVal) maxVal = val;
    }
    return maxVal > 0 ? maxVal : 1;
  }, [dash]);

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
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]}>Usage</Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            TOKENS · COST · QUOTAS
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
            refreshing={loading}
            onRefresh={() => void fetchUsage(range, groupBy)}
            tintColor={palette.fgPrimary}
          />
        }
      >
        {/* Range Switcher */}
        <View style={styles.rangeRow}>
          {RANGES.map((r) => {
            const active = range === r;
            return (
              <Pressable
                key={r}
                onPress={() => setRange(r)}
                accessibilityLabel={`Usage range ${r}`}
                style={[
                  styles.rangePill,
                  {
                    backgroundColor: active ? palette.danger : palette.surface,
                    borderColor: active ? palette.danger : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.rangePillText,
                    { color: active ? '#FFFFFF' : palette.fgPrimary },
                  ]}
                >
                  {r.toUpperCase()}
                </Text>
              </Pressable>
            );
          })}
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

        {/* Active Budget Warning Alerts */}
        {alerts.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={[styles.sectionLabel, { color: palette.dangerInk }]}>
              BUDGET WARNINGS · {alerts.length}
            </Text>
            {alerts.map((al) => {
              const p = al.progress;
              const pct =
                p.usedUnits != null && p.limitUnits > 0
                  ? Math.round((p.usedUnits / p.limitUnits) * 100)
                  : null;
              return (
                <View
                  key={al.id}
                  style={[
                    styles.alertCard,
                    { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
                  ]}
                >
                  <View style={styles.alertCardHeader}>
                    <AlertTriangle size={16} color={palette.dangerInk} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.alertTitle, { color: palette.dangerInk }]}>
                        {p.label} ({p.period})
                      </Text>
                      <Text style={[styles.alertSub, { color: palette.fgPrimary }]}>
                        {formatBudgetUnits(p.metric, p.usedUnits)} of{' '}
                        {formatBudgetUnits(p.metric, p.limitUnits)}
                        {pct != null ? ` (${pct}%)` : ''}
                      </Text>
                    </View>
                    <Pressable
                      disabled={!canMutate || busyAlertId === al.id}
                      onPress={() => void handleDismissAlert(al.id)}
                      accessibilityLabel={`Dismiss budget warning ${p.label}`}
                      style={[
                        styles.dismissBtn,
                        {
                          backgroundColor: palette.danger,
                          opacity: canMutate ? 1 : 0.45,
                        },
                      ]}
                    >
                      {busyAlertId === al.id ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.dismissBtnText}>Dismiss</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {!dash ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Gauge size={22} color={palette.fgMuted} />
            <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
              {loading ? 'Loading usage metrics…' : 'No usage data cached yet'}
            </Text>
            <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
              Connect to desktop to inspect live tokens, costs, and subscription quotas.
            </Text>
          </View>
        ) : (
          <>
            {/* Truth-First KPI Grid */}
            <View style={styles.kpiGrid}>
              <View
                style={[
                  styles.kpiTile,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
                  {formatKnownTokens(dash.totals.totalTokens)}
                </Text>
                <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>MEASURED TOKENS</Text>
              </View>
              <View
                style={[
                  styles.kpiTile,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
                  {formatKnownMicrosUsd(dash.totals.estimatedCostMicros)}
                </Text>
                <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>ESTIMATED COST</Text>
              </View>
              <View
                style={[
                  styles.kpiTile,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
                  {formatKnownMicrosUsd(dash.totals.reportedCostMicros)}
                </Text>
                <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>REPORTED COST</Text>
              </View>
              <View
                style={[
                  styles.kpiTile,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
                  {dash.totals.attempts}
                </Text>
                <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>
                  RUNS ({dash.totals.measuredCount}M · {dash.totals.unknownCount}U)
                </Text>
              </View>
            </View>

            {/* Daily Activity Spark Bars */}
            {dash.days.length > 0 ? (
              <View
                style={[
                  styles.card,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <View style={styles.cardHeader}>
                  <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                    Daily Activity
                  </Text>
                  <Text style={[styles.cardMeta, { color: palette.fgMuted }]}>
                    {dash.window.startLabel} – {dash.window.endLabel}
                  </Text>
                </View>
                <View style={styles.barChartRow}>
                  {dash.days.slice(-14).map((d) => {
                    const tok = d.totals.totalTokens.value ?? 0;
                    const ratio = Math.max(tok > 0 ? 0.14 : 0.05, tok / maxDayTokens);
                    return (
                      <View key={d.dayKey} style={styles.barCol}>
                        <View
                          style={[
                            styles.barFill,
                            {
                              height: Math.round(ratio * 58),
                              backgroundColor: d.isPartial
                                ? palette.danger
                                : tok > 0
                                  ? palette.fgPrimary
                                  : palette.surface2,
                            },
                          ]}
                        />
                        <Text
                          style={[styles.barDayLabel, { color: palette.fgMuted }]}
                          numberOfLines={1}
                        >
                          {d.label.slice(0, 3)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {/* Subscription Quotas & Shared-Quota Collapse */}
            {dash.limits.length > 0 ? (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>
                  SUBSCRIPTION QUOTAS · {dash.limits.length}
                </Text>
                {dash.limits.map((lim) => (
                  <View
                    key={lim.id}
                    style={[
                      styles.card,
                      { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={styles.quotaTitleRow}>
                          <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                            {lim.planLabel || lim.providerId.toUpperCase()}
                          </Text>
                          {lim.sharedVerified && lim.members.length > 1 ? (
                            <View
                              style={[
                                styles.sharedPill,
                                {
                                  backgroundColor: palette.surface2,
                                  borderColor: palette.borderStrong,
                                },
                              ]}
                            >
                              <Layers size={10} color={palette.fgPrimary} />
                              <Text style={[styles.sharedPillText, { color: palette.fgPrimary }]}>
                                SHARED · {lim.members.length}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={[styles.cardMeta, { color: palette.fgMuted }]}>
                          {lim.windowLabel} · {formatResetCountdown(lim.resetsAt)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.quotaPctText,
                          {
                            color:
                              (lim.usedPercent ?? 0) >= 80
                                ? palette.dangerInk
                                : palette.fgPrimary,
                          },
                        ]}
                      >
                        {lim.usedPercent != null
                          ? `${Math.round(lim.usedPercent)}%`
                          : lim.status.toUpperCase()}
                      </Text>
                    </View>

                    <LedProgressMeter percent={lim.usedPercent} palette={palette} />

                    {lim.members.length > 0 ? (
                      <Text style={[styles.memberText, { color: palette.fgSecondary }]}>
                        {lim.members.map((m) => m.accountName).join(' · ')}
                      </Text>
                    ) : null}
                    {lim.note ? (
                      <Text style={[styles.memberText, { color: palette.fgMuted }]}>
                        {lim.note}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}

            {/* Budgets Overview (Read-Only Config, Live Status) */}
            {budgets.length > 0 ? (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>
                  BUDGETS · {budgets.length}
                </Text>
                {budgets.map((b) => {
                  const pct =
                    b.usedUnits != null && b.limitUnits > 0
                      ? Math.min(100, (b.usedUnits / b.limitUnits) * 100)
                      : null;
                  return (
                    <View
                      key={b.id}
                      style={[
                        styles.card,
                        { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <View style={styles.cardHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                            {b.label}
                          </Text>
                          <Text style={[styles.cardMeta, { color: palette.fgMuted }]}>
                            {formatBudgetUnits(b.metric, b.usedUnits)} /{' '}
                            {formatBudgetUnits(b.metric, b.limitUnits)} · {b.period.toUpperCase()}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.statusChip,
                            {
                              backgroundColor:
                                b.status === 'warning' || b.status === 'exceeded'
                                  ? palette.dangerSubtle
                                  : palette.surface2,
                              borderColor:
                                b.status === 'warning' || b.status === 'exceeded'
                                  ? palette.dangerBorder
                                  : palette.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusChipText,
                              {
                                color:
                                  b.status === 'warning' || b.status === 'exceeded'
                                    ? palette.dangerInk
                                    : palette.fgSecondary,
                              },
                            ]}
                          >
                            {b.status.toUpperCase()}
                          </Text>
                        </View>
                      </View>
                      <LedProgressMeter
                        percent={pct}
                        dangerThreshold={b.warningPercent}
                        palette={palette}
                      />
                    </View>
                  );
                })}
              </View>
            ) : null}

            {/* Breakdown Selector & Ranked Rows */}
            <View style={styles.sectionBlock}>
              <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>
                BREAKDOWN BY {groupBy.toUpperCase()}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.groupStrip}
              >
                {GROUP_OPTIONS.map((g) => {
                  const active = groupBy === g.id;
                  return (
                    <Pressable
                      key={g.id}
                      onPress={() => setGroupBy(g.id)}
                      accessibilityLabel={`Breakdown by ${g.label}`}
                      style={[
                        styles.groupPill,
                        {
                          backgroundColor: active ? palette.accent : palette.surface,
                          borderColor: active ? palette.accent : palette.borderSubtle,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.groupPillText,
                          { color: active ? palette.accentFg : palette.fgPrimary },
                        ]}
                      >
                        {g.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {dash.groups.length === 0 ? (
                <View
                  style={[
                    styles.emptyCard,
                    { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                  ]}
                >
                  <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                    No usage recorded in this {range} window yet.
                  </Text>
                </View>
              ) : (
                dash.groups.map((row) => (
                  <View
                    key={row.key}
                    style={[
                      styles.breakdownRow,
                      { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={[styles.breakdownTitle, { color: palette.fgPrimary }]}
                        numberOfLines={1}
                      >
                        {row.label}
                      </Text>
                      <Text
                        style={[styles.breakdownSub, { color: palette.fgMuted }]}
                        numberOfLines={1}
                      >
                        {row.secondaryLabel ? `${row.secondaryLabel} · ` : ''}
                        {row.totals.attempts} {row.totals.attempts === 1 ? 'run' : 'runs'}
                      </Text>
                    </View>
                    <View style={styles.breakdownMetrics}>
                      <Text style={[styles.breakdownPrimary, { color: palette.fgPrimary }]}>
                        {formatKnownTokens(row.totals.totalTokens)} tok
                      </Text>
                      <Text style={[styles.breakdownCost, { color: palette.fgSecondary }]}>
                        Est {formatKnownMicrosUsd(row.totals.estimatedCostMicros)}
                        {row.totals.reportedCostMicros.knownCount > 0
                          ? ` · Rep ${formatKnownMicrosUsd(row.totals.reportedCostMicros)}`
                          : ''}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </View>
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
  rangeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  rangePill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 8,
    alignItems: 'center',
  },
  rangePillText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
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
  sectionBlock: {
    gap: 9,
  },
  sectionLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1,
  },
  alertCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  alertCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  alertTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  alertSub: {
    fontSize: 12,
    marginTop: 2,
  },
  dismissBtn: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  dismissBtnText: {
    color: '#FFFFFF',
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kpiTile: {
    minWidth: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 12,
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
    letterSpacing: 0.7,
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  cardMeta: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '600',
  },
  barChartRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 76,
    gap: 4,
    paddingTop: 6,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
  },
  barFill: {
    width: '72%',
    borderRadius: 4,
  },
  barDayLabel: {
    fontFamily: MONO_FONT,
    fontSize: 8.5,
  },
  quotaTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  sharedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  sharedPillText: {
    fontFamily: MONO_FONT,
    fontSize: 9,
    fontWeight: '700',
  },
  quotaPctText: {
    fontFamily: MONO_FONT,
    fontSize: 16,
    fontWeight: '700',
  },
  ledRow: {
    flexDirection: 'row',
    gap: 4,
  },
  ledCell: {
    flex: 1,
    height: 8,
    borderRadius: 2,
    borderWidth: 1,
  },
  memberText: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  statusChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusChipText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  groupStrip: {
    gap: 7,
    paddingVertical: 2,
  },
  groupPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  groupPillText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  breakdownTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  breakdownSub: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
  },
  breakdownMetrics: {
    alignItems: 'flex-end',
    gap: 2,
  },
  breakdownPrimary: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
  },
  breakdownCost: {
    fontFamily: MONO_FONT,
    fontSize: 10,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 7,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
});
