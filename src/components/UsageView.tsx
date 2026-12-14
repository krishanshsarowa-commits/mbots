import { useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Gauge,
  Info,
  Laptop,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { formatApiError, type CliProviderId } from '../lib/api';
import { plainText } from '../lib/ownerText';
import { formatRelativeTime } from '../lib/starterPrompts';
import type {
  AttemptKind,
  ProviderHistoryAccess,
  ProviderQuotaSnapshot,
  UsageRecord,
} from '../lib/usageApi';
import { PROVIDER_LABELS } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { useUsageStore } from '../stores/usageStore';
import { Button, DotText, IconButton, Modal, cn } from '../ui';

export interface UsageViewProps {
  onClose?: () => void;
  onOpenProviders?: () => void;
}

const ATTEMPT_LABELS: Record<AttemptKind, string> = {
  chat: 'Chat',
  delegation: 'Delegation',
  delegation_synthesis: 'Synthesis',
  channel: 'Channel',
  schedule: 'Schedule',
  schedule_failover: 'Backup failover',
  schedule_retry: 'Finish retry',
  briefing_digest: 'Briefing digest',
  architect: 'Team Architect',
  outside_cli: 'Outside history',
};

function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'Unknown';
  return new Intl.NumberFormat().format(value);
}

function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Unknown';
  if (value === 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function formatResetTime(ts: number | null): string | null {
  if (!ts) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return null;
  }
}

function supportsLocalHistory(providerId: CliProviderId): boolean {
  return providerId !== 'antigravity';
}

function supportsQuotaCheck(providerId: CliProviderId): boolean {
  return providerId === 'codex' || providerId === 'antigravity';
}

export function UsageView({ onClose, onOpenProviders }: UsageViewProps): ReactElement {
  const overview = useUsageStore((s) => s.overview);
  const sourceFilter = useUsageStore((s) => s.sourceFilter);
  const accountFilter = useUsageStore((s) => s.accountFilter);
  const loading = useUsageStore((s) => s.loading);
  const busyAccountIds = useUsageStore((s) => s.busyAccountIds);
  const loadOverview = useUsageStore((s) => s.loadOverview);
  const setSourceFilter = useUsageStore((s) => s.setSourceFilter);
  const setAccountFilter = useUsageStore((s) => s.setAccountFilter);
  const toggleHistoryAccess = useUsageStore((s) => s.toggleHistoryAccess);
  const runHistoryImport = useUsageStore((s) => s.runHistoryImport);
  const removeImportedHistory = useUsageStore((s) => s.removeImportedHistory);
  const refreshQuota = useUsageStore((s) => s.refreshQuota);
  const showToast = useToastStore((s) => s.showToast);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  );
  const [removingAccount, setRemovingAccount] = useState<ProviderHistoryAccess | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  useEffect(() => {
    void loadOverview().catch((err) => showToast(formatApiError(err)));
  }, [loadOverview, showToast]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (removingAccount || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, removingAccount]);

  const quotasByAccountId = useMemo(() => {
    const map = new Map<string, ProviderQuotaSnapshot[]>();
    for (const snap of overview?.quotaSnapshots ?? []) {
      const list = map.get(snap.accountId) ?? [];
      list.push(snap);
      map.set(snap.accountId, list);
    }
    return map;
  }, [overview]);

  const handleRefresh = async () => {
    try {
      await loadOverview();
      showToast('Usage records refreshed');
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleToggleAccess = async (row: ProviderHistoryAccess) => {
    try {
      const next = !row.enabled;
      await toggleHistoryAccess(row.accountId, next);
      showToast(
        next
          ? `Outside history access enabled for ${row.accountName}`
          : `Outside history access turned off for ${row.accountName}`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleImport = async (row: ProviderHistoryAccess) => {
    try {
      const res = await runHistoryImport(row.accountId);
      showToast(plainText(res.note));
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleConfirmRemove = async () => {
    if (!removingAccount || removingBusy) return;
    setRemovingBusy(true);
    try {
      const res = await removeImportedHistory(removingAccount.accountId);
      showToast(
        `Removed ${res.removedCount} imported ${res.removedCount === 1 ? 'record' : 'records'} for ${removingAccount.accountName}. M Bots records stayed untouched.`,
      );
      setRemovingAccount(null);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRemovingBusy(false);
    }
  };

  const handleRefreshQuota = async (row: ProviderHistoryAccess) => {
    try {
      const snaps = await refreshQuota(row.accountId);
      const avail = snaps.find((s) => s.status === 'available');
      showToast(
        avail
          ? `Updated quota snapshot for ${row.accountName}`
          : plainText(snaps[0]?.note ?? `Quota is currently unknown for ${row.accountName}`),
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const mbots = overview?.mbotsTotals;
  const imported = overview?.importedTotals;
  const combined = overview?.combinedTotals;
  const accessList = overview?.historyAccess ?? [];
  const records = overview?.records ?? [];
  const activeTotals =
    sourceFilter === 'mbots' ? mbots : sourceFilter === 'imported' ? imported : combined;

  return (
    <div className="flex flex-1 min-w-0 h-full overflow-hidden bg-canvas">
      {/* Collapsible filter rail */}
      {sidebarOpen ? (
        <aside
          aria-label="Usage filters"
          className="w-56 shrink-0 h-full overflow-y-auto mbots-scroll border-r border-border-subtle bg-sidebar px-3 py-3 space-y-4"
        >
          <div>
            <p className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
              Computer
            </p>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <Laptop className="h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-fg-primary truncate">This computer</p>
                  <p className="text-[11px] text-fg-muted truncate">
                    {combined?.recordCount ?? 0} {(combined?.recordCount ?? 0) === 1 ? 'record' : 'records'}
                  </p>
                </div>
              </div>
              <span className="h-2 w-2 shrink-0 rounded-full bg-fg-primary" aria-hidden="true" />
            </div>
          </div>

          <div>
            <p className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
              Source
            </p>
            <div className="space-y-1">
              {(
                [
                  {
                    id: 'all',
                    label: 'All records',
                    desc: 'M Bots + imported',
                    count: combined?.recordCount ?? 0,
                  },
                  {
                    id: 'mbots',
                    label: 'M Bots only',
                    desc: 'Local attempt log',
                    count: mbots?.recordCount ?? 0,
                  },
                  {
                    id: 'imported',
                    label: 'Outside imported',
                    desc: 'Opt-in CLI history',
                    count: imported?.recordCount ?? 0,
                  },
                ] as const
              ).map((item) => {
                const active = sourceFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void setSourceFilter(item.id).catch((e) => showToast(formatApiError(e)))}
                    className={cn(
                      'w-full rounded-xl px-3 py-2 text-left transition-colors duration-fast border',
                      active
                        ? 'border-border-strong bg-surface text-fg-primary'
                        : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{item.label}</span>
                      <span className="rounded-full bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary">
                        {item.count}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-fg-muted truncate">{item.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
              Accounts
            </p>
            <div className="space-y-0.5">
              <button
                type="button"
                aria-pressed={accountFilter === null}
                onClick={() => void setAccountFilter(null).catch((e) => showToast(formatApiError(e)))}
                className={cn(
                  'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-fast',
                  accountFilter === null
                    ? 'border border-border-strong bg-surface font-semibold text-fg-primary'
                    : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <span className="truncate">All accounts</span>
                <span className="font-mono text-[10px] text-fg-muted">{accessList.length}</span>
              </button>
              {accessList.map((acct) => {
                const active = accountFilter === acct.accountId;
                const total = acct.mbotsRecordCount + acct.importedRecordCount;
                return (
                  <button
                    key={acct.accountId}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      void setAccountFilter(acct.accountId).catch((e) => showToast(formatApiError(e)))
                    }
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-fast',
                      active
                        ? 'border border-border-strong bg-surface font-semibold text-fg-primary'
                        : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    <span className="truncate">{acct.accountName}</span>
                    <span className="font-mono text-[10px] text-fg-muted">{total}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      ) : null}

      <main aria-label="Usage" className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <header className="shrink-0 border-b border-border-subtle bg-surface px-4 min-[900px]:px-6 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <IconButton
              aria-label={sidebarOpen ? 'Hide usage filters' : 'Show usage filters'}
              aria-expanded={sidebarOpen}
              size="sm"
              onClick={() => setSidebarOpen((prev) => !prev)}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              )}
            </IconButton>
            <div className="min-w-0">
              <h1 className="text-lg leading-tight text-fg-primary">
                <DotText text="USAGE" label="Usage" height={17} />
              </h1>
              <p className="text-xs text-fg-muted truncate">
                This computer · Local attempt ledger &amp; optional provider history
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenProviders ? (
              <Button variant="secondary" size="sm" onClick={onOpenProviders}>
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Providers</span>
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleRefresh()}
              disabled={loading}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-4 min-[900px]:px-6 py-5">
          <div className="max-w-4xl mx-auto space-y-6">
            {/* Reconciliation summary cards */}
            <section aria-label="Usage totals" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  M Bots attempts
                </p>
                <p className="mt-1.5 text-2xl font-semibold tracking-tight text-fg-primary font-mono">
                  {mbots?.recordCount ?? 0}
                </p>
                <p className="mt-1 text-2xs text-fg-secondary">
                  {mbots?.sessionCount ?? 0} {(mbots?.sessionCount ?? 0) === 1 ? 'session' : 'sessions'} ·{' '}
                  {mbots?.retryCount ?? 0} {(mbots?.retryCount ?? 0) === 1 ? 'retry' : 'retries'} ·{' '}
                  {mbots?.failoverCount ?? 0} {(mbots?.failoverCount ?? 0) === 1 ? 'fallback' : 'fallbacks'}
                </p>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  Outside imported
                </p>
                <p className="mt-1.5 text-2xl font-semibold tracking-tight text-fg-primary font-mono">
                  {imported?.recordCount ?? 0}
                </p>
                <p className="mt-1 text-2xs text-fg-secondary">
                  {imported?.sessionCount ?? 0} outside{' '}
                  {(imported?.sessionCount ?? 0) === 1 ? 'session' : 'sessions'} · kept separate
                </p>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  Measured tokens
                </p>
                <p className="mt-1.5 text-lg font-semibold tracking-tight text-fg-primary font-mono">
                  {formatTokens(
                    (activeTotals?.uncachedInputTokens ?? 0) +
                      (activeTotals?.cacheReadTokens ?? 0) +
                      (activeTotals?.cacheWriteTokens ?? 0) +
                      (activeTotals?.outputTokens ?? 0),
                  )}
                </p>
                <p className="mt-1 text-2xs text-fg-secondary">
                  In {formatTokens(activeTotals?.uncachedInputTokens ?? 0)} · Cache{' '}
                  {formatTokens(activeTotals?.cacheReadTokens ?? 0)}
                  {(activeTotals?.cacheWriteTokens ?? 0) > 0
                    ? ` · Write ${formatTokens(activeTotals?.cacheWriteTokens ?? 0)}`
                    : ''}{' '}
                  · Out {formatTokens(activeTotals?.outputTokens ?? 0)}
                </p>
                <p className="mt-0.5 text-[11px] text-fg-muted">
                  {activeTotals?.measuredCount ?? 0} measured · {activeTotals?.unknownCount ?? 0} unknown
                </p>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  Cost &amp; cache savings
                </p>
                <div className="mt-1.5 space-y-0.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-fg-secondary">Estimated</span>
                    <span className="font-mono font-semibold text-fg-primary">
                      {formatUsd(activeTotals?.estimatedCostUsd)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-fg-secondary">Reported</span>
                    <span className="font-mono font-semibold text-fg-primary">
                      {formatUsd(activeTotals?.reportedCostUsd)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-fg-muted">Est. cache saved</span>
                    <span className="font-mono text-fg-secondary">
                      {activeTotals?.estimatedCacheSavingsUsd !== null &&
                      activeTotals?.estimatedCacheSavingsUsd !== undefined
                        ? formatUsd(activeTotals.estimatedCacheSavingsUsd)
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* Opt-in outside history sources & quota refresh */}
            <section aria-label="Outside history sources" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-fg-primary">
                    Optional outside provider history
                  </h2>
                  <p className="text-xs text-fg-muted">
                    Off by default per account. Imports read only tokens, models, timestamps, session IDs, and quota limits — never prompts, replies, or credentials.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-2xs font-medium text-fg-secondary">
                  <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Read-only · Overlap safe</span>
                </span>
              </div>

              <div className="space-y-2.5">
                {accessList.map((row) => {
                  const busy = Boolean(busyAccountIds[row.accountId]);
                  const canImport = supportsLocalHistory(row.providerId);
                  const canQuota = supportsQuotaCheck(row.providerId);
                  const accountQuotas = quotasByAccountId.get(row.accountId) ?? [];

                  return (
                    <article
                      key={row.accountId}
                      className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-col min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-fg-primary truncate">
                              {row.accountName}
                            </h3>
                            <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-fg-secondary">
                              {PROVIDER_LABELS[row.providerId]}
                            </span>
                            {!canImport ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-muted">
                                <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>No local history file</span>
                              </span>
                            ) : row.enabled ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-2xs font-medium text-fg-primary">
                                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>History access on</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-muted">
                                <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>History access off</span>
                              </span>
                            )}
                          </div>

                          <p className="mt-1 text-xs text-fg-secondary">
                            {row.mbotsRecordCount} M Bots {row.mbotsRecordCount === 1 ? 'record' : 'records'} ·{' '}
                            {row.importedRecordCount} imported outside{' '}
                            {row.importedRecordCount === 1 ? 'record' : 'records'}
                            {row.lastImportAt ? ` · Last refreshed ${formatRelativeTime(row.lastImportAt)}` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {canImport ? (
                            <>
                              <Button
                                variant={row.enabled ? 'secondary' : 'primary'}
                                size="sm"
                                disabled={busy}
                                aria-label={
                                  row.enabled
                                    ? `Turn off outside history for ${row.accountName}`
                                    : `Allow outside history for ${row.accountName}`
                                }
                                onClick={() => void handleToggleAccess(row)}
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : null}
                                <span>{row.enabled ? 'Turn off access' : 'Allow history'}</span>
                              </Button>
                              {row.enabled ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy}
                                  aria-label={`Import outside history for ${row.accountName}`}
                                  onClick={() => void handleImport(row)}
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Import history</span>
                                </Button>
                              ) : null}
                            </>
                          ) : null}

                          {canQuota ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              aria-label={`Check quota for ${row.accountName}`}
                              onClick={() => void handleRefreshQuota(row)}
                            >
                              <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Check quota</span>
                            </Button>
                          ) : null}

                          {row.importedRecordCount > 0 ? (
                            <Button
                              variant="dangerGhost"
                              size="sm"
                              disabled={busy}
                              aria-label={`Remove imported history for ${row.accountName}`}
                              onClick={() => setRemovingAccount(row)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Remove imported</span>
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      {!canImport ? (
                        <p className="text-xs text-fg-muted">
                          Antigravity does not store local per-turn token logs. M Bots still records its own Antigravity turns locally and can check remaining account quota when signed in.
                        </p>
                      ) : row.lastImportNote ? (
                        <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-secondary">
                          {plainText(row.lastImportNote)}
                        </div>
                      ) : null}

                      {accountQuotas.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {accountQuotas.map((q) => {
                            const resetLabel = formatResetTime(q.resetsAt);
                            return (
                              <span
                                key={q.id}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1 text-[11px] text-fg-secondary"
                              >
                                <Gauge className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
                                <span className="font-medium text-fg-primary">
                                  {q.planLabel ? `${q.planLabel} · ` : ''}
                                  {q.windowLabel}
                                </span>
                                {q.status === 'available' && q.usedPercent !== null ? (
                                  <span className="font-mono">
                                    {Math.round(q.usedPercent)}% used
                                    {resetLabel ? ` · resets ${resetLabel}` : ''}
                                  </span>
                                ) : (
                                  <span className="text-fg-muted">
                                    {plainText(q.note ?? 'Unknown')}
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>

            {/* Usage ledger */}
            <section aria-label="Usage ledger" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-fg-primary">
                    Recorded attempts &amp; imported sessions
                  </h2>
                  <p className="text-xs text-fg-muted">
                    One row per provider attempt — including retries and backup failovers. Measured tokens, estimated prices, and reported charges stay separate.
                  </p>
                </div>
                <span className="font-mono text-2xs text-fg-muted">
                  Pricing table {overview?.pricingVersion ?? '2026-12-v1'}
                </span>
              </div>

              {records.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-2">
                  <Activity className="mx-auto h-5 w-5 text-fg-muted" aria-hidden="true" />
                  <p className="text-sm font-semibold text-fg-primary">No usage records yet</p>
                  <p className="text-xs text-fg-secondary max-w-md mx-auto">
                    Send a message, run a delegation or schedule, or allow outside history above to see reconciled usage records here.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {records.map((rec: UsageRecord) => {
                    const isImported = rec.source === 'imported';
                    const isFailover = rec.attemptKind === 'schedule_failover';
                    const isRetry = rec.attemptNumber > 1 || rec.attemptKind === 'schedule_retry';
                    return (
                      <article
                        key={rec.id}
                        className="rounded-xl border border-border-subtle bg-surface px-3.5 py-3 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                                isImported
                                  ? 'border border-border-strong bg-subtle text-fg-primary'
                                  : 'bg-accent text-accent-fg',
                              )}
                            >
                              {isImported ? 'Imported' : 'M Bots'}
                            </span>
                            <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[11px] font-medium text-fg-primary">
                              {ATTEMPT_LABELS[rec.attemptKind] ?? rec.attemptKind}
                            </span>
                            {isRetry ? (
                              <span className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                                Attempt #{rec.attemptNumber}
                                {isFailover ? ' · Backup' : ''}
                              </span>
                            ) : null}
                            {rec.status !== 'completed' ? (
                              <span className="rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-[11px] font-medium text-danger-ink">
                                {rec.status === 'stopped' ? 'Stopped' : 'Failed'}
                              </span>
                            ) : null}
                            {rec.minionNameSnapshot ? (
                              <span className="text-xs font-semibold text-fg-primary">
                                {rec.minionNameSnapshot}
                              </span>
                            ) : null}
                          </div>

                          <span className="font-mono text-[11px] text-fg-muted shrink-0">
                            {formatRelativeTime(rec.startedAt)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                            <span className="font-medium text-fg-primary truncate">
                              {rec.accountNameSnapshot}
                            </span>
                            <span className="text-fg-muted">·</span>
                            <span className="font-mono text-[11px] text-fg-secondary truncate">
                              {rec.modelId ?? 'Unknown model'}
                            </span>
                            {rec.durationMs !== null ? (
                              <>
                                <span className="text-fg-muted">·</span>
                                <span className="font-mono text-[11px] text-fg-muted">
                                  {(rec.durationMs / 1000).toFixed(1)}s
                                </span>
                              </>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            {rec.usageCoverage === 'unknown' ? (
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-fg-muted">
                                Tokens unknown
                              </span>
                            ) : (
                              <span className="text-fg-secondary">
                                In {formatTokens(rec.uncachedInputTokens)}
                                {rec.cacheReadTokens ? ` · Cache ${formatTokens(rec.cacheReadTokens)}` : ''}
                                {rec.cacheWriteTokens ? ` · Write ${formatTokens(rec.cacheWriteTokens)}` : ''}
                                {' · '}Out {formatTokens(rec.outputTokens)}
                                {rec.reasoningTokens ? ` · Reason ${formatTokens(rec.reasoningTokens)}` : ''}
                              </span>
                            )}
                            {rec.estimatedCostUsd !== null ? (
                              <span className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 text-fg-primary">
                                Est. {formatUsd(rec.estimatedCostUsd)}
                              </span>
                            ) : null}
                            {rec.reportedCostUsd !== null ? (
                              <span className="rounded border border-border-strong bg-subtle px-1.5 py-0.5 text-fg-primary">
                                Reported {formatUsd(rec.reportedCostUsd)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="flex items-center gap-2 rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 text-xs text-fg-muted">
              <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Daily charts, 24 h / 7 d / 30 d / 90 d filters, model breakdowns, and budget alerts build on this ledger in the next milestone.
              </span>
            </div>
          </div>
        </div>
      </main>

      {/* Non-destructive imported history removal confirmation */}
      <Modal
        open={Boolean(removingAccount)}
        onClose={() => {
          if (!removingBusy) setRemovingAccount(null);
        }}
        title={removingAccount ? `Remove imported history for ${removingAccount.accountName}?` : 'Remove imported history'}
        description="This removes only outside imported records. Every M Bots attempt record stays intact."
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={removingBusy}
              onClick={() => setRemovingAccount(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={removingBusy}
              onClick={() => void handleConfirmRemove()}
            >
              {removingBusy ? 'Removing…' : 'Remove imported records'}
            </Button>
          </>
        }
      >
        {removingAccount ? (
          <div className="space-y-2 text-sm text-fg-secondary">
            <p>
              <strong className="font-semibold text-fg-primary">
                {removingAccount.importedRecordCount} imported outside{' '}
                {removingAccount.importedRecordCount === 1 ? 'record' : 'records'}
              </strong>{' '}
              will be removed from M Bots. Your provider’s own files on this computer are never modified.
            </p>
            <p className="rounded-lg border border-border-subtle bg-subtle px-3 py-2 text-xs text-fg-primary">
              All <strong>{removingAccount.mbotsRecordCount} M Bots local records</strong> for{' '}
              {removingAccount.accountName} remain untouched.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
