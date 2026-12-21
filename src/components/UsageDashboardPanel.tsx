import {
  lazy,
  Suspense,
  useMemo,
  useState,
  type ReactElement,
} from 'react';
import { AlertTriangle, Bell } from 'lucide-react';
import type { CliProviderId } from '../lib/api';
import {
  formatBudgetUnits,
  formatMicrosUsd,
  formatTokensCount,
  type BudgetAlert,
  type UsageBreakdownRow,
  type UsageDashboard,
  type UsageDayPoint,
  type UsageGroupBy,
  type UsageProviderSeries,
} from '../lib/usageApi';
import { getProviderStrokeStyle } from '../lib/usageSeriesStyles';
import { PROVIDER_LABELS } from '../stores/providersStore';
import type { UsageCostBasis } from '../stores/usageStore';
import { Button, DotText, cn } from '../ui';

const UsageTrendChart = lazy(() =>
  import('./UsageTrendChart').then((m) => ({ default: m.UsageTrendChart })),
);

export interface UsageDashboardPanelProps {
  tab: 'cost' | 'tokens';
  costBasis: UsageCostBasis;
  dashboard: UsageDashboard | null;
  trendDays: UsageDayPoint[];
  trendProviderSeries: UsageProviderSeries[];
  loading: boolean;
  error: string | null;
  activeDay: string | null;
  groupBy: UsageGroupBy;
  dashboardGroupBy?: UsageGroupBy | null;
  loadingMoreGroups: boolean;
  alerts: BudgetAlert[];
  alertsError?: string | null;
  onCostBasisChange: (basis: UsageCostBasis) => void;
  onSelectDay: (dayKey: string | null) => void;
  onGroupByChange: (groupBy: UsageGroupBy) => void;
  onDrillDownGroup: (row: UsageBreakdownRow) => void;
  onLoadMoreGroups: () => void;
  onAcknowledgeAlert: (id: string) => Promise<void>;
  onReviewLimits: () => void;
  onRetryDashboard: () => void;
}

function formatDateOnly(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatCompactDotTokens(val: number | null): string {
  if (val === null) return 'Unknown';
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(val >= 100_000_000 ? 0 : 1)}M`;
  if (val >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  return val.toLocaleString('en-US');
}

function sharePercent(part: number | null, total: number | null): number | null {
  if (part === null || total === null || total <= 0 || part < 0) return null;
  return Math.round((part / total) * 1000) / 10;
}

function Swatch({ providerId }: { providerId: CliProviderId }): ReactElement {
  const style = getProviderStrokeStyle(providerId);
  return (
    <svg width="16" height="8" viewBox="0 0 16 8" aria-hidden="true" className="shrink-0">
      <line
        x1="0"
        y1="4"
        x2="16"
        y2="4"
        stroke={style.stroke}
        strokeWidth={style.strokeWidth}
        strokeDasharray={style.dashArray}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function UsageDashboardPanel({
  tab,
  costBasis,
  dashboard,
  trendDays,
  trendProviderSeries,
  loading,
  error,
  activeDay,
  groupBy,
  dashboardGroupBy,
  loadingMoreGroups,
  alerts,
  alertsError,
  onCostBasisChange,
  onSelectDay,
  onGroupByChange,
  onDrillDownGroup,
  onLoadMoreGroups,
  onAcknowledgeAlert,
  onReviewLimits,
  onRetryDashboard,
}: UsageDashboardPanelProps): ReactElement {
  const [showAttempts, setShowAttempts] = useState(false);
  const [dismissingAlertId, setDismissingAlertId] = useState<string | null>(null);

  const totals = dashboard?.totals;
  const bySource = dashboard?.bySource;
  const heroProviders = useMemo(
    () => dashboard?.providerSeries ?? [],
    [dashboard?.providerSeries],
  );
  const chartDays = trendDays.length > 0 ? trendDays : (dashboard?.days ?? []);
  const chartProviderSeries =
    trendDays.length > 0 && trendProviderSeries.every((s) => s.days.length === trendDays.length)
      ? trendProviderSeries
      : (dashboard?.providerSeries ?? []);

  // OpenCode separate reasoning tokens (other providers' reasoning is informational only).
  const opencodeSeparateReasoning = useMemo(() => {
    const oc = heroProviders.find((p) => p.providerId === 'opencode');
    return oc && oc.totals.reasoningTokens.knownCount > 0
      ? (oc.totals.reasoningTokens.value ?? 0)
      : 0;
  }, [heroProviders]);

  const otherReasoning = useMemo(() => {
    let sum = 0;
    for (const p of heroProviders) {
      if (p.providerId === 'opencode') continue;
      if (p.totals.reasoningTokens.knownCount > 0 && p.totals.reasoningTokens.value) {
        sum += p.totals.reasoningTokens.value;
      }
    }
    return sum;
  }, [heroProviders]);

  const handleDismiss = async (id: string) => {
    setDismissingAlertId(id);
    try {
      await onAcknowledgeAlert(id);
    } finally {
      setDismissingAlertId(null);
    }
  };

  // Tokens-by-type component list (strictly from aggregated fields — zero invented remainders)
  const tokenBreakdownItems = useMemo(() => {
    if (!totals || totals.attempts === 0) return [];
    const items: Array<{ id: string; label: string; value: number; tone: string }> = [];
    if (totals.uncachedInputTokens.knownCount > 0) {
      items.push({
        id: 'input',
        label: 'Input',
        value: totals.uncachedInputTokens.value ?? 0,
        tone: 'bg-[var(--action-red)]',
      });
    }
    if (totals.cacheReadTokens.knownCount > 0) {
      items.push({
        id: 'cache-read',
        label: 'Cache read',
        value: totals.cacheReadTokens.value ?? 0,
        tone: 'bg-fg-secondary',
      });
    }
    if (totals.outputTokens.knownCount > 0) {
      items.push({
        id: 'output',
        label: 'Output',
        value: totals.outputTokens.value ?? 0,
        tone: 'bg-fg-primary',
      });
    }
    if ((totals.cacheWriteTokens.value ?? 0) > 0) {
      items.push({
        id: 'cache-write',
        label: 'Cache write',
        value: totals.cacheWriteTokens.value ?? 0,
        tone: 'bg-fg-muted',
      });
    }
    if (opencodeSeparateReasoning > 0) {
      items.push({
        id: 'opencode-reasoning',
        label: 'Reasoning (OpenCode)',
        value: opencodeSeparateReasoning,
        tone: 'bg-border-strong',
      });
    }
    return items;
  }, [totals, opencodeSeparateReasoning]);

  const tokenComponentSum = useMemo(
    () => tokenBreakdownItems.reduce((acc, it) => acc + it.value, 0),
    [tokenBreakdownItems],
  );

  // Cost basis helpers (NEVER sum or substitute Estimated & Reported!)
  const activeCostMetric =
    costBasis === 'estimated'
      ? totals?.estimatedCostMicros
      : totals?.reportedCostMicros;

  const breakdownDenom = useMemo(() => {
    if (!totals) return null;
    if (tab === 'tokens') {
      return totals.totalTokens.knownCount > 0 ? totals.totalTokens.value : null;
    }
    return activeCostMetric && activeCostMetric.knownCount > 0 ? activeCostMetric.value : null;
  }, [tab, totals, activeCostMetric]);

  const heroTokensDisplay = !totals
    ? '—'
    : totals.attempts === 0
      ? '0'
      : totals.totalTokens.knownCount > 0
        ? formatCompactDotTokens(totals.totalTokens.value)
        : 'Unknown';

  const heroTokensLabel = !totals
    ? 'Loading processed tokens'
    : totals.attempts === 0
      ? '0 processed tokens'
      : totals.totalTokens.knownCount > 0
        ? `${formatTokensCount(totals.totalTokens.value)} processed tokens`
        : 'Processed tokens unknown';

  return (
    <div className="space-y-4">
      {/* Compact non-blocking budget warning summary (Review jumps to Limits tab) */}
      {alerts.length > 0 ? (
        <section
          role="status"
          aria-live="polite"
          aria-label="Active budget warnings"
          className="rounded-xl border border-border-strong bg-surface p-3.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--action-red)] text-white"
                aria-hidden="true"
              >
                <Bell className="h-3.5 w-3.5" />
              </span>
              <p className="text-xs font-semibold text-fg-primary truncate">
                {alerts.length === 1
                  ? '1 budget warning reached (warn-only)'
                  : `${alerts.length} budget warnings reached (warn-only)`}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={onReviewLimits}>
              Review
            </Button>
          </div>

          <div className="space-y-1.5">
            {alerts.map((alert) => {
              const p = alert.progress;
              return (
                <div
                  key={alert.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs"
                >
                  <span className="min-w-0 text-fg-primary">
                    <strong>{p.label}</strong>:{' '}
                    <span className="font-mono">
                      {formatBudgetUnits(p.metric, p.usedUnits)} /{' '}
                      {formatBudgetUnits(p.metric, p.limitUnits)}
                    </span>{' '}
                    <span className="text-2xs text-fg-muted">
                      ({p.warningPercent}% · resets {formatDateOnly(p.resetsAt)})
                    </span>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={dismissingAlertId === alert.id}
                    aria-label={`Dismiss warning for ${p.label}`}
                    onClick={() => void handleDismiss(alert.id)}
                  >
                    {dismissingAlertId === alert.id ? 'Dismissing…' : 'Dismiss'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Recoverable error alert */}
      {error || alertsError || dashboard?.budgetCheckError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error ?? alertsError ?? dashboard?.budgetCheckError}</span>
          </span>
          <Button variant="secondary" size="sm" onClick={onRetryDashboard}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* Row 1: 1:2 Hero Card + Multi-Series Provider Trend Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <section
          aria-label="Usage totals"
          className="lg:col-span-4 rounded-xl border border-border-subtle bg-surface p-4 flex flex-col justify-between gap-3"
        >
          {tab === 'tokens' ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-[var(--action-red)]"
                />
                <span>Processed tokens</span>
              </div>

              <div className="text-fg-primary">
                <DotText text={heroTokensDisplay} label={heroTokensLabel} height={34} />
              </div>

              {totals ? (
                <div className="space-y-0.5 text-xs text-fg-secondary">
                  <p className="font-mono text-xs text-fg-primary">
                    {totals.sessions} {totals.sessions === 1 ? 'session' : 'sessions'}
                    {totals.inferredSessions > 0 ? ` (${totals.inferredSessions} inferred)` : ''}
                    {' · '}
                    {totals.attempts} {totals.attempts === 1 ? 'attempt' : 'attempts'}
                  </p>
                  <p className="font-mono text-[11px] text-fg-muted">
                    {totals.retryCount} {totals.retryCount === 1 ? 'retry' : 'retries'} ·{' '}
                    {totals.failoverCount} {totals.failoverCount === 1 ? 'fallback' : 'fallbacks'}
                    {dashboard && dashboard.excludedOverlapCount > 0
                      ? ` · ${dashboard.excludedOverlapCount} overlap excluded`
                      : ''}
                  </p>
                  {bySource ? (
                    <p className="font-mono text-[11px] text-fg-muted">
                      M Bots {bySource.mbots.attempts} · Imported {bySource.imported.attempts}
                      {bySource.imported.attempts > 0
                        ? ` (${bySource.imported.sessions} ${bySource.imported.sessions === 1 ? 'session' : 'sessions'})`
                        : ''}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-fg-muted">Loading totals…</p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-[var(--action-red)]"
                />
                <span>Estimated &amp; reported cost</span>
              </div>

              {/* Side-by-side Estimated USD and Provider-reported USD — NEVER summed or substituted */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-border-subtle bg-canvas p-2.5 space-y-1">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                    Estimated USD
                  </p>
                  <div className="text-fg-primary">
                    <DotText
                      text={totals ? formatMicrosUsd(totals.estimatedCostMicros.value) : '—'}
                      label={
                        totals
                          ? `Estimated USD: ${formatMicrosUsd(totals.estimatedCostMicros.value)}`
                          : 'Loading estimated USD'
                      }
                      height={22}
                    />
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    {totals
                      ? totals.attempts === 0
                        ? 'No attempts'
                        : `${totals.estimatedCostMicros.knownCount} of ${totals.attempts} estimated`
                      : 'Loading…'}
                  </p>
                </div>

                <div className="rounded-lg border border-border-subtle bg-canvas p-2.5 space-y-1">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                    Reported USD
                  </p>
                  <div className="text-fg-primary">
                    <DotText
                      text={totals ? formatMicrosUsd(totals.reportedCostMicros.value) : '—'}
                      label={
                        totals
                          ? `Provider-reported USD: ${formatMicrosUsd(totals.reportedCostMicros.value)}`
                          : 'Loading reported USD'
                      }
                      height={22}
                    />
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    {totals
                      ? totals.attempts === 0
                        ? 'No attempts'
                        : `${totals.reportedCostMicros.knownCount} of ${totals.attempts} reported`
                      : 'Loading…'}
                  </p>
                </div>
              </div>

              {/* Explicit chart & split basis toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <span className="text-2xs text-fg-muted">Chart &amp; split basis</span>
                <div
                  role="group"
                  aria-label="Cost chart basis"
                  className="inline-flex rounded-md border border-border-subtle bg-canvas p-0.5"
                >
                  {(
                    [
                      { id: 'estimated', label: 'Estimated' },
                      { id: 'reported', label: 'Reported' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={costBasis === opt.id}
                      onClick={() => onCostBasisChange(opt.id)}
                      className={cn(
                        'rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors duration-fast',
                        costBasis === opt.id
                          ? 'bg-accent text-accent-fg'
                          : 'text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Per-provider key aligned with the multi-series trend lines */}
          <div className="border-t border-border-subtle pt-3 space-y-2">
            {heroProviders.length === 0 ? (
              <p className="text-xs text-fg-muted">
                {totals && totals.attempts === 0
                  ? 'No provider activity in this window.'
                  : loading
                    ? 'Loading provider breakdown…'
                    : 'No provider series to display.'}
              </p>
            ) : (
              heroProviders.map((ps) => {
                const primaryMetric =
                  tab === 'tokens'
                    ? ps.totals.totalTokens
                    : costBasis === 'estimated'
                      ? ps.totals.estimatedCostMicros
                      : ps.totals.reportedCostMicros;
                const pct = sharePercent(
                  primaryMetric.knownCount > 0 ? primaryMetric.value : null,
                  breakdownDenom,
                );
                const valueDisplay =
                  tab === 'tokens'
                    ? primaryMetric.knownCount > 0
                      ? formatCompactDotTokens(primaryMetric.value)
                      : 'Unknown'
                    : primaryMetric.knownCount > 0
                      ? formatMicrosUsd(primaryMetric.value)
                      : 'Unknown';
                const partialCoverage =
                  primaryMetric.knownCount > 0 && primaryMetric.knownCount < ps.totals.attempts;

                return (
                  <div
                    key={ps.providerId}
                    className="flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Swatch providerId={ps.providerId} />
                        <span className="font-mono font-semibold text-fg-primary truncate">
                          {PROVIDER_LABELS[ps.providerId] ?? ps.providerId}
                        </span>
                        <span className="font-mono text-[11px] text-fg-muted shrink-0">
                          {ps.totals.sessions}{' '}
                          {ps.totals.sessions === 1 ? 'session' : 'sessions'}
                        </span>
                      </div>
                      <p className="pl-6 font-mono text-[11px] text-fg-muted">
                        {pct !== null
                          ? `${pct}%${partialCoverage ? ' (partial)' : ''}`
                          : `${primaryMetric.knownCount}/${ps.totals.attempts} known`}
                        {tab === 'tokens' && ps.totals.estimatedCostMicros.knownCount > 0
                          ? ` · Est. ${formatMicrosUsd(ps.totals.estimatedCostMicros.value)}`
                          : ''}
                        {tab === 'tokens' && ps.totals.reportedCostMicros.knownCount > 0
                          ? ` · Rep. ${formatMicrosUsd(ps.totals.reportedCostMicros.value)}`
                          : ''}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-fg-primary shrink-0">
                      {valueDisplay}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <div className="lg:col-span-8 min-w-0">
          {chartDays.length > 0 ? (
            <Suspense
              fallback={
                <div className="rounded-xl border border-border-subtle bg-surface p-6 text-xs text-fg-muted h-full">
                  Loading trend chart…
                </div>
              }
            >
              <UsageTrendChart
                days={chartDays}
                providerSeries={chartProviderSeries}
                mode={tab}
                costBasis={costBasis}
                showAttempts={showAttempts}
                activeDay={activeDay}
                onToggleAttempts={setShowAttempts}
                onSelectDay={onSelectDay}
              />
            </Suspense>
          ) : (
            <div className="rounded-xl border border-border-subtle bg-surface p-6 text-xs text-fg-muted h-full flex items-center justify-center">
              {loading ? 'Loading daily trend…' : 'No dates available for the active query.'}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: 5-cell summary strip */}
      <section
        aria-label="Summary metrics"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 rounded-xl border border-border-subtle bg-surface p-3.5"
      >
        {tab === 'tokens' ? (
          <>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Processed tokens</p>
              <div className="text-fg-primary">
                <DotText text={heroTokensDisplay} label={heroTokensLabel} height={20} />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Cached input</p>
              <div className="text-fg-primary">
                <DotText
                  text={
                    !totals
                      ? '—'
                      : totals.attempts === 0
                        ? '0'
                        : totals.cacheReadTokens.knownCount > 0
                          ? formatCompactDotTokens(totals.cacheReadTokens.value)
                          : 'Unknown'
                  }
                  label={
                    totals
                      ? `Cached input: ${totals.cacheReadTokens.knownCount > 0 ? formatTokensCount(totals.cacheReadTokens.value) : totals.attempts === 0 ? '0' : 'Unknown'}`
                      : 'Loading cached input'
                  }
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Uncached input</p>
              <div className="text-fg-primary">
                <DotText
                  text={
                    !totals
                      ? '—'
                      : totals.attempts === 0
                        ? '0'
                        : totals.uncachedInputTokens.knownCount > 0
                          ? formatCompactDotTokens(totals.uncachedInputTokens.value)
                          : 'Unknown'
                  }
                  label={
                    totals
                      ? `Uncached input: ${totals.uncachedInputTokens.knownCount > 0 ? formatTokensCount(totals.uncachedInputTokens.value) : totals.attempts === 0 ? '0' : 'Unknown'}`
                      : 'Loading uncached input'
                  }
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Output</p>
              <div className="text-fg-primary">
                <DotText
                  text={
                    !totals
                      ? '—'
                      : totals.attempts === 0
                        ? '0'
                        : totals.outputTokens.knownCount > 0
                          ? formatCompactDotTokens(totals.outputTokens.value)
                          : 'Unknown'
                  }
                  label={
                    totals
                      ? `Output tokens: ${totals.outputTokens.knownCount > 0 ? formatTokensCount(totals.outputTokens.value) : totals.attempts === 0 ? '0' : 'Unknown'}`
                      : 'Loading output tokens'
                  }
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Cache savings (est. USD)</p>
              <div className="text-fg-primary">
                <DotText
                  text={
                    !totals
                      ? '—'
                      : totals.estimatedCacheSavingsMicros.knownCount > 0
                        ? formatMicrosUsd(totals.estimatedCacheSavingsMicros.value)
                        : 'Unknown'
                  }
                  label={
                    totals
                      ? `Estimated cache savings USD: ${totals.estimatedCacheSavingsMicros.knownCount > 0 ? formatMicrosUsd(totals.estimatedCacheSavingsMicros.value) : 'Unknown'}`
                      : 'Loading estimated cache savings'
                  }
                  height={20}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Estimated USD</p>
              <div className="text-fg-primary">
                <DotText
                  text={totals ? formatMicrosUsd(totals.estimatedCostMicros.value) : '—'}
                  label={`Estimated USD: ${totals ? formatMicrosUsd(totals.estimatedCostMicros.value) : 'Loading'}`}
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Reported USD</p>
              <div className="text-fg-primary">
                <DotText
                  text={totals ? formatMicrosUsd(totals.reportedCostMicros.value) : '—'}
                  label={`Reported USD: ${totals ? formatMicrosUsd(totals.reportedCostMicros.value) : 'Loading'}`}
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Cache savings (est. USD)</p>
              <div className="text-fg-primary">
                <DotText
                  text={
                    !totals
                      ? '—'
                      : totals.estimatedCacheSavingsMicros.knownCount > 0
                        ? formatMicrosUsd(totals.estimatedCacheSavingsMicros.value)
                        : 'Unknown'
                  }
                  label={`Estimated cache savings: ${totals && totals.estimatedCacheSavingsMicros.knownCount > 0 ? formatMicrosUsd(totals.estimatedCacheSavingsMicros.value) : 'Unknown'}`}
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Attempts</p>
              <div className="text-fg-primary">
                <DotText
                  text={totals ? String(totals.attempts) : '—'}
                  label={`Attempts: ${totals ? totals.attempts : 'Loading'}`}
                  height={20}
                />
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-2xs text-fg-muted">Sessions</p>
              <div className="text-fg-primary">
                <DotText
                  text={totals ? String(totals.sessions) : '—'}
                  label={`Sessions: ${totals ? totals.sessions : 'Loading'}`}
                  height={20}
                />
              </div>
            </div>
          </>
        )}
      </section>

      {/* Row 3: 2:1 Breakdown + Split Card (Tokens by type / Spend by source) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section
          aria-label="Usage breakdown"
          className="lg:col-span-8 rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-mono text-sm font-semibold text-fg-primary">Breakdown</h2>
              <p className="text-2xs text-fg-muted">
                Select any row to narrow the view and open matching Activity ledger records.
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Breakdown dimension"
              className="inline-flex rounded-lg border border-border-subtle bg-canvas p-0.5"
            >
              {(
                [
                  { id: 'model', label: 'Model' },
                  { id: 'day', label: 'Day' },
                  { id: 'bot', label: 'Bot' },
                  { id: 'account', label: 'Account' },
                  { id: 'computer', label: 'Computer' },
                ] as const
              ).map((dim) => (
                <button
                  key={dim.id}
                  type="button"
                  role="tab"
                  aria-selected={groupBy === dim.id}
                  onClick={() => onGroupByChange(dim.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-fast',
                    groupBy === dim.id
                      ? 'bg-accent text-accent-fg'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {dim.label}
                </button>
              ))}
            </div>
          </div>

          {!dashboard ||
          (dashboardGroupBy !== undefined && dashboardGroupBy !== groupBy) ||
          dashboard.groups.length === 0 ? (
            <p className="py-5 text-center text-xs text-fg-muted">
              {dashboardGroupBy !== undefined && dashboardGroupBy !== groupBy
                ? error && !loading
                  ? 'Could not load breakdown.'
                  : 'Loading breakdown…'
                : totals && totals.attempts === 0
                  ? 'No matching activity for this filter and date range.'
                  : error && !loading
                    ? 'Could not load breakdown.'
                    : 'Loading breakdown…'}
            </p>
          ) : (
            <div className="space-y-1.5">
              {dashboard.groups.map((row, idx) => {
                const rowMetric =
                  tab === 'tokens'
                    ? row.totals.totalTokens
                    : costBasis === 'estimated'
                      ? row.totals.estimatedCostMicros
                      : row.totals.reportedCostMicros;
                const pct = sharePercent(
                  rowMetric.knownCount > 0 ? rowMetric.value : null,
                  breakdownDenom,
                );
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => onDrillDownGroup(row)}
                    className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-left hover:bg-hover transition-colors duration-fast space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[11px] text-fg-muted w-4 shrink-0">
                          {idx + 1}
                        </span>
                        <span className="font-mono text-xs font-semibold text-fg-primary truncate">
                          {row.label}
                        </span>
                        {row.secondaryLabel ? (
                          <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] text-fg-secondary">
                            {row.secondaryLabel}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-fg-secondary">
                        {pct !== null ? (
                          <span className="text-fg-muted">{pct}%</span>
                        ) : null}
                        <span className="text-fg-primary font-semibold">
                          {row.totals.totalTokens.knownCount > 0
                            ? `${formatTokensCount(row.totals.totalTokens.value)} tok`
                            : 'Tokens unknown'}
                        </span>
                        {row.totals.estimatedCostMicros.knownCount > 0 ? (
                          <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-fg-primary">
                            Est. {formatMicrosUsd(row.totals.estimatedCostMicros.value)}
                          </span>
                        ) : null}
                        {row.totals.reportedCostMicros.knownCount > 0 ? (
                          <span className="rounded border border-border-strong bg-subtle px-1.5 py-0.5 text-fg-primary">
                            Rep. {formatMicrosUsd(row.totals.reportedCostMicros.value)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pl-6">
                      <div
                        aria-hidden="true"
                        className="h-1 flex-1 max-w-[180px] overflow-hidden rounded-full bg-subtle"
                      >
                        <div
                          className={cn(
                            'h-full rounded-full',
                            idx === 0 ? 'bg-[var(--action-red)]' : 'bg-fg-secondary',
                          )}
                          style={{ width: `${pct !== null ? Math.min(100, Math.max(2, pct)) : 0}%` }}
                        />
                      </div>
                      <span className="font-mono text-[10px] text-fg-muted shrink-0">
                        {row.totals.attempts} {row.totals.attempts === 1 ? 'attempt' : 'attempts'} ·{' '}
                        {row.totals.sessions} {row.totals.sessions === 1 ? 'session' : 'sessions'}
                      </span>
                    </div>
                  </button>
                );
              })}

              {dashboard.groups.length < dashboard.groupCount ? (
                <div className="pt-1 text-center">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={loading || loadingMoreGroups}
                    onClick={onLoadMoreGroups}
                  >
                    {loadingMoreGroups
                      ? 'Loading more…'
                      : `Show more (${dashboard.groups.length} of ${dashboard.groupCount})`}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* Right split card: Tokens by type (Tokens tab) or Spend by source (Cost tab) */}
        {tab === 'tokens' ? (
          <section
            aria-label="Tokens by type"
            className="lg:col-span-4 rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
          >
            <h2 className="font-mono text-sm font-semibold text-fg-primary">Tokens by type</h2>

            {tokenBreakdownItems.length === 0 ? (
              <p className="text-xs text-fg-muted">
                {totals && totals.attempts > 0
                  ? 'Token component breakdown is unknown for these attempts.'
                  : 'No measured token components in this window.'}
              </p>
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className="flex h-2 w-full overflow-hidden rounded-full bg-subtle"
                >
                  {tokenBreakdownItems.map((item) => {
                    const widthPct =
                      tokenComponentSum > 0 ? (item.value / tokenComponentSum) * 100 : 0;
                    if (widthPct <= 0) return null;
                    return (
                      <div
                        key={item.id}
                        className={cn('h-full', item.tone)}
                        style={{ width: `${widthPct}%` }}
                      />
                    );
                  })}
                </div>

                <ul className="space-y-2 text-xs">
                  {tokenBreakdownItems.map((item) => {
                    const pct = sharePercent(item.value, tokenComponentSum);
                    return (
                      <li key={item.id} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 min-w-0 text-fg-secondary">
                          <span
                            aria-hidden="true"
                            className={cn('h-2 w-2 shrink-0 rounded-full', item.tone)}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="font-mono text-fg-primary shrink-0">
                          {formatCompactDotTokens(item.value)}
                          {pct !== null ? (
                            <span className="ml-1.5 text-[11px] text-fg-muted">({pct}%)</span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                {totals ? (
                  <p className="text-[11px] text-fg-muted border-t border-border-subtle pt-2.5 leading-snug">
                    Coverage: {totals.measuredCount} measured
                    {totals.partialCount > 0 ? `, ${totals.partialCount} partial` : ''}
                    {totals.unknownCount > 0 ? `, ${totals.unknownCount} unknown` : ''} of{' '}
                    {totals.attempts} {totals.attempts === 1 ? 'attempt' : 'attempts'}.
                    {otherReasoning > 0
                      ? ` Informational reasoning tokens (already inside provider totals): ${formatTokensCount(otherReasoning)}.`
                      : ''}
                  </p>
                ) : null}
              </>
            )}
          </section>
        ) : (
          <section
            aria-label="Spend by source"
            className="lg:col-span-4 rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
          >
            <div>
              <h2 className="font-mono text-sm font-semibold text-fg-primary">Spend by source</h2>
              <p className="text-2xs text-fg-muted">
                Showing {costBasis === 'estimated' ? 'Estimated USD' : 'Reported USD'} only (never mixed).
              </p>
            </div>

            {!bySource || !totals || totals.attempts === 0 ? (
              <p className="text-xs text-fg-muted">No spend records in this window.</p>
            ) : (() => {
              const mbMetric =
                costBasis === 'estimated'
                  ? bySource.mbots.estimatedCostMicros
                  : bySource.mbots.reportedCostMicros;
              const impMetric =
                costBasis === 'estimated'
                  ? bySource.imported.estimatedCostMicros
                  : bySource.imported.reportedCostMicros;
              const denom =
                activeCostMetric && activeCostMetric.knownCount > 0
                  ? activeCostMetric.value
                  : null;
              const mbPct = sharePercent(
                mbMetric.knownCount > 0 ? mbMetric.value : null,
                denom,
              );
              const impPct = sharePercent(
                impMetric.knownCount > 0 ? impMetric.value : null,
                denom,
              );
              return (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-fg-primary">M Bots</span>
                      <span className="font-mono text-fg-primary">
                        {mbMetric.knownCount > 0 ? formatMicrosUsd(mbMetric.value) : 'Unknown'}
                        {mbPct !== null ? (
                          <span className="ml-1.5 text-[11px] text-fg-muted">({mbPct}%)</span>
                        ) : null}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-fg-muted">
                      {mbMetric.knownCount} of {bySource.mbots.attempts}{' '}
                      {bySource.mbots.attempts === 1 ? 'attempt' : 'attempts'} known
                    </p>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-fg-primary">Outside imported</span>
                      <span className="font-mono text-fg-primary">
                        {impMetric.knownCount > 0 ? formatMicrosUsd(impMetric.value) : 'Unknown'}
                        {impPct !== null ? (
                          <span className="ml-1.5 text-[11px] text-fg-muted">({impPct}%)</span>
                        ) : null}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-fg-muted">
                      {impMetric.knownCount} of {bySource.imported.attempts}{' '}
                      {bySource.imported.attempts === 1 ? 'attempt' : 'attempts'} known
                    </p>
                  </div>

                  <p className="text-[11px] text-fg-muted border-t border-border-subtle pt-2.5">
                    M Bots {bySource.mbots.attempts} · Imported {bySource.imported.attempts}
                    {dashboard && dashboard.excludedOverlapCount > 0
                      ? ` · ${dashboard.excludedOverlapCount} overlapping outside sessions excluded`
                      : ''}
                  </p>
                </div>
              );
            })()}
          </section>
        )}
      </div>
    </div>
  );
}
