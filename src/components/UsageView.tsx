import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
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
import { awaitAppReady, msUntilNextLocalMidnight } from '../lib/appReady';
import { plainText } from '../lib/ownerText';
import { formatRelativeTime } from '../lib/starterPrompts';
import {
  formatMicrosUsd,
  formatTokensCount,
  subscribeUsageChanged,
  type AttemptKind,
  type ProviderHistoryAccess,
  type UsageBreakdownRow,
  type UsageLedgerRow,
} from '../lib/usageApi';
import { PROVIDER_LABELS } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { useUsageStore } from '../stores/usageStore';
import { Button, DotText, IconButton, Modal, cn } from '../ui';

const loadUsageDashboardPanel = () =>
  import('./UsageDashboardPanel').then((m) => ({ default: m.UsageDashboardPanel }));
const UsageDashboardPanel = lazy(loadUsageDashboardPanel);

export interface UsageViewProps {
  onClose?: () => void;
  onOpenProviders?: () => void;
  focusSection?: 'budgets' | null;
  onHandledFocusSection?: () => void;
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

function supportsLocalHistory(providerId: CliProviderId): boolean {
  return providerId !== 'antigravity';
}

function supportsQuotaCheck(providerId: CliProviderId): boolean {
  return providerId === 'codex' || providerId === 'antigravity';
}

export function UsageView({
  onClose,
  onOpenProviders,
  focusSection,
  onHandledFocusSection,
}: UsageViewProps): ReactElement {
  const dashboard = useUsageStore((s) => s.dashboard);
  const trendDays = useUsageStore((s) => s.trendDays);
  const activeFacetSearch = useUsageStore((s) => s.activeFacetSearch);
  const appliedFacetSearch = useUsageStore((s) => s.appliedFacetSearch);
  const activeFacetSearches = useUsageStore((s) => s.activeFacetSearches);
  const appliedFacetSearches = useUsageStore((s) => s.appliedFacetSearches);
  const facetLoadingFields = useUsageStore((s) => s.facetLoadingFields);
  const facetLoading = useUsageStore((s) => s.facetLoading);
  const query = useUsageStore((s) => s.query);
  const metric = useUsageStore((s) => s.metric);
  const dashboardLoading = useUsageStore((s) => s.dashboardLoading);
  const dashboardError = useUsageStore((s) => s.dashboardError);
  const loadingMoreRecords = useUsageStore((s) => s.loadingMoreRecords);
  const loadingMoreGroups = useUsageStore((s) => s.loadingMoreGroups);
  const budgets = useUsageStore((s) => s.budgets);
  const budgetsLoading = useUsageStore((s) => s.budgetsLoading);
  const budgetsError = useUsageStore((s) => s.budgetsError);
  const alerts = useUsageStore((s) => s.alerts);
  const alertsError = useUsageStore((s) => s.alertsError);
  const sourceFilter = useUsageStore((s) => s.sourceFilter);
  const accountFilter = useUsageStore((s) => s.accountFilter);
  const busyAccountIds = useUsageStore((s) => s.busyAccountIds);

  const loadDashboard = useUsageStore((s) => s.loadDashboard);
  const setRange = useUsageStore((s) => s.setRange);
  const setFilters = useUsageStore((s) => s.setFilters);
  const clearFilters = useUsageStore((s) => s.clearFilters);
  const setActiveDay = useUsageStore((s) => s.setActiveDay);
  const setGroupBy = useUsageStore((s) => s.setGroupBy);
  const setMetric = useUsageStore((s) => s.setMetric);
  const loadMoreRecords = useUsageStore((s) => s.loadMoreRecords);
  const loadMoreGroups = useUsageStore((s) => s.loadMoreGroups);
  const loadFacetOptions = useUsageStore((s) => s.loadFacetOptions);
  const loadBudgets = useUsageStore((s) => s.loadBudgets);
  const saveBudget = useUsageStore((s) => s.saveBudget);
  const deleteBudget = useUsageStore((s) => s.deleteBudget);
  const loadAlerts = useUsageStore((s) => s.loadAlerts);
  const acknowledgeAlert = useUsageStore((s) => s.acknowledgeAlert);
  const refreshAll = useUsageStore((s) => s.refreshAll);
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

  const budgetsSectionRef = useRef<HTMLElement | null>(null);
  const [budgetsSectionNode, setBudgetsSectionNode] = useState<HTMLElement | null>(null);
  const attachBudgetsSectionRef = useCallback((node: HTMLElement | null) => {
    budgetsSectionRef.current = node;
    setBudgetsSectionNode(node);
  }, []);
  const ledgerSectionRef = useRef<HTMLElement | null>(null);

  const toastCurrentDashboardError = useCallback(() => {
    const msg = useUsageStore.getState().dashboardError;
    if (msg) showToast(msg);
  }, [showToast]);

  useEffect(() => {
    let active = true;
    let midnightTimer: ReturnType<typeof setTimeout> | null = null;
    void loadUsageDashboardPanel();
    void import('./UsageTrendChart');
    void import('./UsageBudgetsPanel');

    const runLoads = () => {
      if (!active) return;
      void loadDashboard().catch(() => toastCurrentDashboardError());
      void loadBudgets().catch(() => {});
      void loadAlerts().catch(() => {});
    };

    const scheduleMidnight = () => {
      if (midnightTimer !== null) clearTimeout(midnightTimer);
      midnightTimer = setTimeout(() => {
        if (!active) return;
        runLoads();
        scheduleMidnight();
      }, msUntilNextLocalMidnight());
    };

    const onVisibleOrFocus = () => {
      if (!active) return;
      if (document.visibilityState === 'visible') {
        runLoads();
      }
    };

    void awaitAppReady().then(() => {
      if (!active) return;
      runLoads();
      scheduleMidnight();
      window.addEventListener('focus', onVisibleOrFocus);
      document.addEventListener('visibilitychange', onVisibleOrFocus);
    });

    return () => {
      active = false;
      if (midnightTimer !== null) clearTimeout(midnightTimer);
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
    };
  }, [loadDashboard, loadBudgets, loadAlerts, toastCurrentDashboardError]);

  // Live refresh on committed backend/browser usage changes while Usage is open.
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (!active) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!active) return;
        const st = useUsageStore.getState();
        if (Object.keys(st.busyAccountIds).length > 0) return;
        void loadDashboard().catch(() => {});
        void loadBudgets().catch(() => {});
        void loadAlerts().catch(() => {});
      }, 20);
    };
    void subscribeUsageChanged(scheduleRefresh).then((fn) => {
      if (!active) fn();
      else unsub = fn;
    });
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
      unsub?.();
    };
  }, [loadDashboard, loadBudgets, loadAlerts]);

  useEffect(() => {
    if (focusSection !== 'budgets' || !budgetsSectionNode) return;
    const frame = requestAnimationFrame(() => {
      budgetsSectionNode.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      budgetsSectionNode.focus();
      onHandledFocusSection?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusSection, budgetsSectionNode, onHandledFocusSection]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (removingAccount || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, removingAccount]);

  const handleRefresh = async () => {
    try {
      await refreshAll();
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

  const handleDrillDownGroup = useCallback(
    (row: UsageBreakdownRow) => {
      const dim = query.groupBy ?? 'model';
      if (dim === 'day') {
        void setActiveDay(row.filterValue).catch(() => toastCurrentDashboardError());
      } else if (dim === 'model') {
        void setFilters(
          {
            ...query.filters,
            providerIds: row.providerId ? [row.providerId] : query.filters.providerIds,
            modelIds: [row.filterValue],
          },
          { keepDay: true, keepAnchor: true },
        ).catch(() => toastCurrentDashboardError());
      } else if (dim === 'bot') {
        void setFilters(
          {
            ...query.filters,
            minionIds: [row.filterValue],
          },
          { keepDay: true, keepAnchor: true },
        ).catch(() => toastCurrentDashboardError());
      } else if (dim === 'account') {
        // Apply all account breakdown grouping dimensions (computer, provider, account) and preserve active day/anchor (H3).
        void setFilters(
          {
            ...query.filters,
            computerIds: row.computerId ? [row.computerId] : query.filters.computerIds,
            providerIds: row.providerId ? [row.providerId] : query.filters.providerIds,
            accountIds: [row.filterValue],
          },
          { keepDay: true, keepAnchor: true },
        ).catch(() => toastCurrentDashboardError());
      }
      requestAnimationFrame(() => {
        ledgerSectionRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      });
    },
    [query.filters, query.groupBy, setActiveDay, setFilters, toastCurrentDashboardError],
  );

  const focusBudgets = useCallback(() => {
    budgetsSectionRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    budgetsSectionRef.current?.focus();
  }, []);

  const accessList = dashboard?.historyAccess ?? [];
  const records = dashboard?.records ?? [];
  const totalAttempts = dashboard?.totals.attempts ?? 0;
  const mbotsCount = dashboard?.bySource.mbots.attempts ?? 0;
  const importedCount = dashboard?.bySource.imported.attempts ?? 0;
  const computerFacets = dashboard?.facets.computers.options ?? [];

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
              Computers
            </p>
            <div className="space-y-1">
              {computerFacets.length <= 1 ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface px-3 py-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Laptop className="h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-fg-primary truncate">This computer</p>
                      <p className="text-[11px] text-fg-muted truncate">
                        {totalAttempts} {totalAttempts === 1 ? 'record' : 'records'}
                      </p>
                    </div>
                  </div>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-fg-primary" aria-hidden="true" />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    aria-pressed={query.filters.computerIds.length === 0}
                    onClick={() =>
                      void setFilters({ ...query.filters, computerIds: [] }).catch((e) =>
                        showToast(formatApiError(e)),
                      )
                    }
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-fast',
                      query.filters.computerIds.length === 0
                        ? 'border border-border-strong bg-surface font-semibold text-fg-primary'
                        : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    <span className="truncate">All computers</span>
                    <span className="font-mono text-[10px] text-fg-muted">
                      {computerFacets.length}
                    </span>
                  </button>
                  {computerFacets.map((comp) => {
                    const val = comp.value ?? 'local';
                    const active =
                      query.filters.computerIds.length === 1 &&
                      query.filters.computerIds[0] === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          void setFilters({ ...query.filters, computerIds: [val] }).catch((e) =>
                            showToast(formatApiError(e)),
                          )
                        }
                        className={cn(
                          'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-fast',
                          active
                            ? 'border border-border-strong bg-surface font-semibold text-fg-primary'
                            : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                        )}
                      >
                        <span className="truncate">{comp.label}</span>
                        <span className="font-mono text-[10px] text-fg-muted">{comp.count}</span>
                      </button>
                    );
                  })}
                </>
              )}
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
                    count: totalAttempts,
                  },
                  {
                    id: 'mbots',
                    label: 'M Bots only',
                    desc: 'Local attempt log',
                    count: mbotsCount,
                  },
                  {
                    id: 'imported',
                    label: 'Outside imported',
                    desc: 'Opt-in CLI history',
                    count: importedCount,
                  },
                ] as const
              ).map((item) => {
                const active = sourceFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      void setSourceFilter(item.id).catch((e) => showToast(formatApiError(e)))
                    }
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
                onClick={() =>
                  void setAccountFilter(null).catch((e) => showToast(formatApiError(e)))
                }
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
                      void setAccountFilter(acct.accountId).catch((e) =>
                        showToast(formatApiError(e)),
                      )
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
                Dashboard, budgets, subscription limits &amp; optional provider history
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
              disabled={dashboardLoading}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', dashboardLoading && 'motion-safe:animate-spin')}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-4 min-[900px]:px-6 py-5">
          <div className="max-w-4xl mx-auto space-y-6">
            {/* B.07 Dashboard: warnings, range, 6 filters, KPIs, trend chart, breakdowns, limits, budgets */}
            <Suspense
              fallback={
                <div className="rounded-xl border border-border-subtle bg-surface p-6 text-xs text-fg-muted">
                  Loading usage dashboard…
                </div>
              }
            >
              <UsageDashboardPanel
                dashboard={dashboard}
                trendDays={trendDays}
                activeFacetSearch={activeFacetSearch}
                appliedFacetSearch={appliedFacetSearch}
                activeFacetSearches={activeFacetSearches}
                appliedFacetSearches={appliedFacetSearches}
                facetLoadingFields={facetLoadingFields}
                facetLoading={facetLoading}
                loading={dashboardLoading}
                error={dashboardError}
                range={query.range}
                filters={query.filters}
                activeDay={query.day ?? null}
                groupBy={query.groupBy ?? 'model'}
                metric={metric}
                loadingMoreGroups={loadingMoreGroups}
                budgets={budgets}
                budgetsLoading={budgetsLoading}
                budgetsError={budgetsError}
                alerts={alerts}
                alertsError={alertsError}
                budgetsSectionRef={attachBudgetsSectionRef}
                onRangeChange={(r) => void setRange(r).catch(() => toastCurrentDashboardError())}
                onFiltersChange={(f) =>
                  void setFilters(f).catch(() => toastCurrentDashboardError())
                }
                onClearFilters={() => void clearFilters().catch(() => toastCurrentDashboardError())}
                onSelectDay={(dk) =>
                  void setActiveDay(dk).catch(() => toastCurrentDashboardError())
                }
                onGroupByChange={(g) =>
                  void setGroupBy(g).catch(() => toastCurrentDashboardError())
                }
                onMetricChange={setMetric}
                onDrillDownGroup={handleDrillDownGroup}
                onLoadMoreGroups={() =>
                  void loadMoreGroups().catch(() => toastCurrentDashboardError())
                }
                onLoadFacetOptions={(req) =>
                  void loadFacetOptions(req).catch(() => toastCurrentDashboardError())
                }
                onSaveBudget={saveBudget}
                onDeleteBudget={deleteBudget}
                onAcknowledgeAlert={acknowledgeAlert}
                onFocusBudgets={focusBudgets}
                onRetryDashboard={() =>
                  void refreshAll().catch(() => toastCurrentDashboardError())
                }
                onRetryBudgets={() =>
                  void refreshAll().catch(() => toastCurrentDashboardError())
                }
              />
            </Suspense>

            {/* Usage ledger (matching records with cursor pagination) */}
            <section ref={ledgerSectionRef} aria-label="Usage ledger" className="space-y-3">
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
                  {records.length < totalAttempts
                    ? `Showing ${records.length} of ${totalAttempts} · `
                    : ''}
                  Pricing table {dashboard?.pricingVersion ?? '2026-12-v1'}
                </span>
              </div>

              {records.length === 0 ? (
                dashboardLoading && !dashboard ? (
                  <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center text-xs text-fg-muted">
                    Loading usage records…
                  </div>
                ) : dashboardError && !dashboard ? (
                  <div className="rounded-xl border border-danger-border bg-danger-subtle p-6 text-center space-y-1.5">
                    <p className="text-sm font-semibold text-danger-ink">
                      Could not load usage records
                    </p>
                    <p className="text-xs text-danger-ink/90 max-w-md mx-auto">
                      Use Retry above to reload the usage dashboard and recorded attempts.
                    </p>
                  </div>
                ) : query.day ||
                  query.filters.providerIds.length > 0 ||
                  query.filters.accountIds.length > 0 ||
                  query.filters.modelIds.length > 0 ||
                  query.filters.minionIds.length > 0 ||
                  query.filters.computerIds.length > 0 ||
                  query.filters.sources.length > 0 ? (
                  <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-2.5">
                    <Activity className="mx-auto h-5 w-5 text-fg-muted" aria-hidden="true" />
                    <p className="text-sm font-semibold text-fg-primary">
                      No matching records for these filters
                    </p>
                    <p className="text-xs text-fg-secondary max-w-md mx-auto">
                      Try clearing active filters or expanding the date range above.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void clearFilters().catch(() => toastCurrentDashboardError())}
                    >
                      Clear filters
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-2">
                    <Activity className="mx-auto h-5 w-5 text-fg-muted" aria-hidden="true" />
                    <p className="text-sm font-semibold text-fg-primary">No usage records yet</p>
                    <p className="text-xs text-fg-secondary max-w-md mx-auto">
                      Send a message, run a delegation or schedule, or allow outside history below to see reconciled usage records here.
                    </p>
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  {records.map((rec: UsageLedgerRow) => {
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
                            {rec.computerId !== 'local' ? (
                              <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] text-fg-secondary">
                                {rec.computerLabel}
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
                                In {formatTokensCount(rec.uncachedInputTokens)}
                                {rec.cacheReadTokens
                                  ? ` · Cache ${formatTokensCount(rec.cacheReadTokens)}`
                                  : ''}
                                {rec.cacheWriteTokens
                                  ? ` · Write ${formatTokensCount(rec.cacheWriteTokens)}`
                                  : ''}
                                {' · '}Out {formatTokensCount(rec.outputTokens)}
                                {rec.reasoningTokens
                                  ? ` · Reason ${formatTokensCount(rec.reasoningTokens)}`
                                  : ''}
                              </span>
                            )}
                            {rec.estimatedCostMicros !== null ? (
                              <span className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 text-fg-primary">
                                Est. {formatMicrosUsd(rec.estimatedCostMicros)}
                              </span>
                            ) : null}
                            {rec.reportedCostMicros !== null ? (
                              <span className="rounded border border-border-strong bg-subtle px-1.5 py-0.5 text-fg-primary">
                                Reported {formatMicrosUsd(rec.reportedCostMicros)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </article>
                    );
                  })}

                  {dashboard?.nextCursor ? (
                    <div className="pt-2 text-center">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={dashboardLoading || loadingMoreRecords}
                        onClick={() =>
                          void loadMoreRecords().catch((e) => showToast(formatApiError(e)))
                        }
                      >
                        {loadingMoreRecords
                          ? 'Loading more records…'
                          : `Load more records (${records.length} of ${totalAttempts})`}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </section>

            {/* Opt-in outside history sources & quota refresh (all-time counts kept independent of chart dates) */}
            <section aria-label="Outside history sources" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-fg-primary">
                    Optional outside provider history
                  </h2>
                  <p className="text-xs text-fg-muted">
                    Off by default per account on this computer. All-time record counts stay independent of the date range above. Imports read only tokens, models, timestamps, session IDs, and quota limits — never prompts, replies, or credentials.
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
                            {row.mbotsRecordCount} all-time M Bots{' '}
                            {row.mbotsRecordCount === 1 ? 'record' : 'records'} ·{' '}
                            {row.importedRecordCount} imported outside{' '}
                            {row.importedRecordCount === 1 ? 'record' : 'records'}
                            {row.lastImportAt
                              ? ` · Last refreshed ${formatRelativeTime(row.lastImportAt)}`
                              : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {canImport ? (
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
                                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                              ) : null}
                              <span>{row.enabled ? 'Turn off access' : 'Allow history'}</span>
                            </Button>
                          ) : null}

                          {canImport && row.enabled ? (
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
                              variant="danger"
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
                      ) : null}

                      {row.lastImportNote ? (
                        <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-secondary">
                          {plainText(row.lastImportNote)}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      </main>

      {/* Non-destructive Remove Imported confirmation modal */}
      <Modal
        open={Boolean(removingAccount)}
        onClose={() => {
          if (!removingBusy) setRemovingAccount(null);
        }}
        title={
          removingAccount ? `Remove imported history for ${removingAccount.accountName}?` : ''
        }
        description="This removes all imported outside records for this account across every date range. Every M Bots attempt record stays intact."
        size="md"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRemovingAccount(null)}
              disabled={removingBusy}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void handleConfirmRemove()}
              disabled={removingBusy}
            >
              {removingBusy ? 'Removing…' : 'Remove imported records'}
            </Button>
          </>
        }
      >
        {removingAccount ? (
          <div className="space-y-3 text-xs text-fg-secondary">
            <p>
              <strong className="text-fg-primary">
                {removingAccount.importedRecordCount} imported outside{' '}
                {removingAccount.importedRecordCount === 1 ? 'record' : 'records'}
              </strong>{' '}
              will be removed from M Bots. Your provider’s own files on this computer are never
              modified.
            </p>
            <p className="rounded-lg border border-border-subtle bg-subtle px-3 py-2 text-fg-primary">
              All <strong>{removingAccount.mbotsRecordCount} M Bots local records</strong> for{' '}
              {removingAccount.accountName} remain untouched.
            </p>
            {removingAccount.enabled ? (
              <p className="text-2xs text-fg-muted flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Outside history access is still on. Turn off access first if you don’t plan to
                  re-import.
                </span>
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
