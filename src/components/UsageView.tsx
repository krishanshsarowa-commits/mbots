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
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Gauge,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wand2,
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
import { useUsageStore, type UsageTab } from '../stores/usageStore';
import { Button, IndustrialBackdrop, Modal, cn } from '../ui';
import { UsageToolbar } from './UsageToolbar';

const loadUsageDashboardPanel = () =>
  import('./UsageDashboardPanel').then((m) => ({ default: m.UsageDashboardPanel }));
const UsageDashboardPanel = lazy(loadUsageDashboardPanel);

const loadUsageLimitsPanel = () =>
  import('./UsageLimitsPanel').then((m) => ({ default: m.UsageLimitsPanel }));
const UsageLimitsPanel = lazy(loadUsageLimitsPanel);

export interface UsageViewProps {
  onClose?: () => void;
  onOpenProviders?: () => void;
  focusSection?: 'budgets' | null;
  onHandledFocusSection?: () => void;
}

const ATTEMPT_LABELS: Record<AttemptKind, string> = {
  chat: 'Chat',
  chat_failover: 'Chat fallback',
  delegation: 'Delegation',
  delegation_failover: 'Delegation fallback',
  delegation_synthesis: 'Synthesis',
  channel: 'Channel',
  channel_failover: 'Channel fallback',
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
  const activeTab = useUsageStore((s) => s.activeTab);
  const costBasis = useUsageStore((s) => s.costBasis);
  const dashboard = useUsageStore((s) => s.dashboard);
  const trendDays = useUsageStore((s) => s.trendDays);
  const trendProviderSeries = useUsageStore((s) => s.trendProviderSeries);
  const activeFacetSearch = useUsageStore((s) => s.activeFacetSearch);
  const appliedFacetSearch = useUsageStore((s) => s.appliedFacetSearch);
  const activeFacetSearches = useUsageStore((s) => s.activeFacetSearches);
  const appliedFacetSearches = useUsageStore((s) => s.appliedFacetSearches);
  const facetLoadingFields = useUsageStore((s) => s.facetLoadingFields);
  const facetLoading = useUsageStore((s) => s.facetLoading);
  const query = useUsageStore((s) => s.query);
  const dashboardGroupBy = useUsageStore((s) => s.dashboardGroupBy);
  const dashboardLoading = useUsageStore((s) => s.dashboardLoading);
  const dashboardError = useUsageStore((s) => s.dashboardError);
  const loadingMoreRecords = useUsageStore((s) => s.loadingMoreRecords);
  const loadingMoreGroups = useUsageStore((s) => s.loadingMoreGroups);
  const budgets = useUsageStore((s) => s.budgets);
  const budgetsLoading = useUsageStore((s) => s.budgetsLoading);
  const budgetsError = useUsageStore((s) => s.budgetsError);
  const alerts = useUsageStore((s) => s.alerts);
  const alertsError = useUsageStore((s) => s.alertsError);
  const busyAccountIds = useUsageStore((s) => s.busyAccountIds);

  const setActiveTab = useUsageStore((s) => s.setActiveTab);
  const setCostBasis = useUsageStore((s) => s.setCostBasis);
  const loadDashboard = useUsageStore((s) => s.loadDashboard);
  const setRange = useUsageStore((s) => s.setRange);
  const setFilters = useUsageStore((s) => s.setFilters);
  const clearFilters = useUsageStore((s) => s.clearFilters);
  const setActiveDay = useUsageStore((s) => s.setActiveDay);
  const setGroupBy = useUsageStore((s) => s.setGroupBy);
  const loadMoreRecords = useUsageStore((s) => s.loadMoreRecords);
  const loadMoreGroups = useUsageStore((s) => s.loadMoreGroups);
  const loadFacetOptions = useUsageStore((s) => s.loadFacetOptions);
  const loadBudgets = useUsageStore((s) => s.loadBudgets);
  const saveBudget = useUsageStore((s) => s.saveBudget);
  const deleteBudget = useUsageStore((s) => s.deleteBudget);
  const loadAlerts = useUsageStore((s) => s.loadAlerts);
  const acknowledgeAlert = useUsageStore((s) => s.acknowledgeAlert);
  const refreshAll = useUsageStore((s) => s.refreshAll);
  const toggleHistoryAccess = useUsageStore((s) => s.toggleHistoryAccess);
  const runHistoryImport = useUsageStore((s) => s.runHistoryImport);
  const removeImportedHistory = useUsageStore((s) => s.removeImportedHistory);
  const refreshQuota = useUsageStore((s) => s.refreshQuota);
  const showToast = useToastStore((s) => s.showToast);

  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [removingAccount, setRemovingAccount] = useState<ProviderHistoryAccess | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [pendingFocusBudgets, setPendingFocusBudgets] = useState(false);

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
    if (focusSection === 'budgets') {
      void loadUsageLimitsPanel();
      void import('./UsageBudgetsPanel');
    }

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
  }, [focusSection, loadDashboard, loadBudgets, loadAlerts, toastCurrentDashboardError]);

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

  // Briefing handoff: switch to Limits tab FIRST before lazy-mounting & focusing Budgets once.
  useEffect(() => {
    if (focusSection === 'budgets') {
      void loadUsageLimitsPanel();
      void import('./UsageBudgetsPanel');
      setActiveTab('limits');
      setPendingFocusBudgets(true);
    }
  }, [focusSection, setActiveTab]);

  useEffect(() => {
    if ((!pendingFocusBudgets && focusSection !== 'budgets') || activeTab !== 'limits') return;
    if (!budgetsSectionNode) return;
    const frame = requestAnimationFrame(() => {
      budgetsSectionNode.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      budgetsSectionNode.focus();
      setPendingFocusBudgets(false);
      if (focusSection === 'budgets') {
        onHandledFocusSection?.();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocusBudgets, focusSection, activeTab, budgetsSectionNode, onHandledFocusSection]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (removingAccount || document.querySelector('[role="dialog"]')) return;
      if (query.day) {
        event.preventDefault();
        void setActiveDay(null).catch(() => toastCurrentDashboardError());
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, query.day, removingAccount, setActiveDay, toastCurrentDashboardError]);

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

  const expandAndFocusLedger = useCallback(() => {
    setLedgerOpen(true);
    requestAnimationFrame(() => {
      ledgerSectionRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      ledgerSectionRef.current?.focus();
    });
  }, []);

  const handleSelectDay = useCallback(
    (dayKey: string | null) => {
      void setActiveDay(dayKey).catch(() => toastCurrentDashboardError());
      if (dayKey) {
        expandAndFocusLedger();
      }
    },
    [setActiveDay, toastCurrentDashboardError, expandAndFocusLedger],
  );

  const handleDrillDownGroup = useCallback(
    (row: UsageBreakdownRow) => {
      const dim = query.groupBy ?? 'model';
      if (dashboardGroupBy !== dim) {
        return;
      }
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
        void setFilters(
          {
            ...query.filters,
            computerIds: row.computerId ? [row.computerId] : query.filters.computerIds,
            providerIds: row.providerId ? [row.providerId] : query.filters.providerIds,
            accountIds: [row.filterValue],
          },
          { keepDay: true, keepAnchor: true },
        ).catch(() => toastCurrentDashboardError());
      } else if (dim === 'computer') {
        void setFilters(
          {
            ...query.filters,
            computerIds: row.computerId ? [row.computerId] : query.filters.computerIds,
          },
          { keepDay: true, keepAnchor: true },
        ).catch(() => toastCurrentDashboardError());
      }
      expandAndFocusLedger();
    },
    [
      dashboardGroupBy,
      query.filters,
      query.groupBy,
      setActiveDay,
      setFilters,
      toastCurrentDashboardError,
      expandAndFocusLedger,
    ],
  );

  const handleReviewLimits = useCallback(() => {
    void loadUsageLimitsPanel();
    void import('./UsageBudgetsPanel');
    setActiveTab('limits');
    setPendingFocusBudgets(true);
  }, [setActiveTab]);

  const handleTabChange = useCallback(
    (nextTab: UsageTab) => {
      if (nextTab === 'limits') {
        void loadUsageLimitsPanel();
        void import('./UsageBudgetsPanel');
      }
      setActiveTab(nextTab);
    },
    [setActiveTab],
  );

  const accessList = dashboard?.historyAccess ?? [];
  const records = dashboard?.records ?? [];
  const totalAttempts = dashboard?.totals.attempts ?? 0;
  const totalImportedAllTime = accessList.reduce((sum, a) => sum + a.importedRecordCount, 0);
  const enabledHistoryCount = accessList.filter((a) => a.enabled).length;

  return (
    <div className="relative flex-1 min-w-0 h-full overflow-hidden bg-canvas">
      <IndustrialBackdrop />
      <main
        aria-label="Usage"
        className="relative z-10 flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      >
        <UsageToolbar
          activeTab={activeTab}
          range={query.range}
          filters={query.filters}
          activeDay={query.day ?? null}
          dashboard={dashboard}
          loading={dashboardLoading}
          activeFacetSearch={activeFacetSearch}
          appliedFacetSearch={appliedFacetSearch}
          activeFacetSearches={activeFacetSearches}
          appliedFacetSearches={appliedFacetSearches}
          facetLoadingFields={facetLoadingFields}
          facetLoading={facetLoading}
          onTabChange={handleTabChange}
          onRangeChange={(r) => void setRange(r).catch(() => toastCurrentDashboardError())}
          onFiltersChange={(f) => void setFilters(f).catch(() => toastCurrentDashboardError())}
          onClearFilters={() => void clearFilters().catch(() => toastCurrentDashboardError())}
          onSelectDay={(dk) => void setActiveDay(dk).catch(() => toastCurrentDashboardError())}
          onLoadFacetOptions={(req) =>
            void loadFacetOptions(req).catch(() => toastCurrentDashboardError())
          }
          onRefresh={() => void handleRefresh()}
          onOpenProviders={onOpenProviders}
          onClose={onClose}
        />

        <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-4 min-[900px]:px-6 py-5">
          <div className="max-w-5xl mx-auto space-y-5">
            {activeTab === 'limits' ? (
              <div
                id="usage-panel-limits"
                role="tabpanel"
                aria-labelledby="usage-tab-limits"
              >
                <Suspense
                  fallback={
                    <div className="rounded-xl border border-border-subtle bg-surface p-6 text-xs text-fg-muted">
                      Loading limits and budgets…
                    </div>
                  }
                >
                  <UsageLimitsPanel
                    limits={dashboard?.limits ?? []}
                    accounts={accessList}
                    busyAccountIds={busyAccountIds}
                    budgets={budgets}
                    budgetsLoading={budgetsLoading}
                    budgetsError={budgetsError}
                    alerts={alerts}
                    alertsError={alertsError}
                    dashboardError={dashboardError}
                    budgetCheckError={dashboard?.budgetCheckError ?? null}
                    budgetsSectionRef={attachBudgetsSectionRef}
                    onRefreshQuota={handleRefreshQuota}
                    onSaveBudget={saveBudget}
                    onDeleteBudget={deleteBudget}
                    onAcknowledgeAlert={acknowledgeAlert}
                    onRetryAll={() => void refreshAll().catch(() => toastCurrentDashboardError())}
                  />
                </Suspense>
              </div>
            ) : (
              <div
                id={`usage-panel-${activeTab}`}
                role="tabpanel"
                aria-labelledby={`usage-tab-${activeTab}`}
                className="space-y-4"
              >
                <Suspense
                  fallback={
                    <div className="rounded-xl border border-border-subtle bg-surface p-6 text-xs text-fg-muted">
                      Loading usage dashboard…
                    </div>
                  }
                >
                  <UsageDashboardPanel
                    tab={activeTab}
                    costBasis={costBasis}
                    dashboard={dashboard}
                    trendDays={trendDays}
                    trendProviderSeries={trendProviderSeries}
                    loading={dashboardLoading}
                    error={dashboardError}
                    activeDay={query.day ?? null}
                    groupBy={query.groupBy ?? 'model'}
                    dashboardGroupBy={dashboardGroupBy}
                    loadingMoreGroups={loadingMoreGroups}
                    alerts={alerts}
                    alertsError={alertsError}
                    onCostBasisChange={setCostBasis}
                    onSelectDay={handleSelectDay}
                    onGroupByChange={(g) =>
                      void setGroupBy(g).catch(() => toastCurrentDashboardError())
                    }
                    onDrillDownGroup={handleDrillDownGroup}
                    onLoadMoreGroups={() =>
                      void loadMoreGroups().catch(() => toastCurrentDashboardError())
                    }
                    onAcknowledgeAlert={acknowledgeAlert}
                    onReviewLimits={handleReviewLimits}
                    onRetryDashboard={() =>
                      void refreshAll().catch(() => toastCurrentDashboardError())
                    }
                  />
                </Suspense>

                {/* Collapsible Activity ledger (auto-expands & focuses on day/breakdown drill-down) */}
                <section
                  ref={ledgerSectionRef}
                  tabIndex={-1}
                  aria-label="Activity ledger"
                  className="rounded-xl border border-border-subtle bg-surface overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <button
                    type="button"
                    aria-expanded={ledgerOpen}
                    onClick={() => setLedgerOpen((prev) => !prev)}
                    className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-hover transition-colors duration-fast"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {ledgerOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                      )}
                      <span className="font-mono text-sm font-semibold text-fg-primary">
                        Activity ledger
                      </span>
                      <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-[11px] text-fg-secondary">
                        {totalAttempts} {totalAttempts === 1 ? 'record' : 'records'}
                      </span>
                    </div>
                    <span className="font-mono text-2xs text-fg-muted">
                      Pricing table {dashboard?.pricingVersion ?? '2026-12-v1'}
                    </span>
                  </button>

                  {ledgerOpen ? (
                    <div className="border-t border-border-subtle px-4 py-3.5 space-y-3">
                      <p className="text-xs text-fg-muted">
                        One row per provider attempt — including retries and backup failovers. Measured tokens, estimated prices, and reported charges stay separate.
                      </p>

                      {records.length === 0 ? (
                        dashboardLoading && !dashboard ? (
                          <div className="rounded-lg border border-border-subtle bg-canvas p-6 text-center text-xs text-fg-muted">
                            Loading usage records…
                          </div>
                        ) : dashboardError && !dashboard ? (
                          <div className="rounded-lg border border-danger-border bg-danger-subtle p-5 text-center space-y-1.5">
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
                          <div className="rounded-lg border border-dashed border-border-strong bg-canvas p-6 text-center space-y-2">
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
                              onClick={() =>
                                void clearFilters().catch(() => toastCurrentDashboardError())
                              }
                            >
                              Clear filters
                            </Button>
                          </div>
                        ) : (
                          <div className="rounded-lg border border-dashed border-border-strong bg-canvas p-6 text-center space-y-2">
                            <Activity className="mx-auto h-5 w-5 text-fg-muted" aria-hidden="true" />
                            <p className="text-sm font-semibold text-fg-primary">
                              No usage records yet
                            </p>
                            <p className="text-xs text-fg-secondary max-w-md mx-auto">
                              Send a message, run a delegation or schedule, or expand Outside history below to import opt-in CLI history.
                            </p>
                          </div>
                        )
                      ) : (
                        <div className="space-y-2">
                          {records.map((rec: UsageLedgerRow) => {
                            const isImported = rec.source === 'imported';
                            const isFailover =
                              rec.attemptKind === 'schedule_failover' ||
                              rec.attemptKind === 'chat_failover' ||
                              rec.attemptKind === 'delegation_failover' ||
                              rec.attemptKind === 'channel_failover';
                            const isRetry =
                              rec.attemptNumber > 1 || rec.attemptKind === 'schedule_retry';
                            return (
                              <article
                                key={rec.id}
                                className="rounded-lg border border-border-subtle bg-canvas px-3.5 py-3 space-y-1.5"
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
                                    <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-primary">
                                      {ATTEMPT_LABELS[rec.attemptKind] ?? rec.attemptKind}
                                    </span>
                                    {rec.selectionMode === 'auto' ? (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                                        <Wand2 className="h-2.5 w-2.5" aria-hidden="true" />
                                        <span>Auto</span>
                                      </span>
                                    ) : null}
                                    {isRetry ? (
                                      <span className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                                        Attempt #{rec.attemptNumber}
                                        {isFailover
                                          ? rec.fallbackState === 'used_auto_fallback'
                                            ? ' · Auto fallback'
                                            : ' · Backup'
                                          : ''}
                                      </span>
                                    ) : null}
                                    {rec.fallbackState === 'blocked_after_action' ? (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-[11px] font-semibold text-danger-ink">
                                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                                        <span>No automatic retry</span>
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
                                      <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-fg-primary">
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
                                {rec.selectionReason ? (
                                  <p className="text-2xs text-fg-muted leading-snug">
                                    {plainText(rec.selectionReason)}
                                  </p>
                                ) : null}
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
                    </div>
                  ) : null}
                </section>

                {/* Collapsible Outside history sources (opt-in read-only import & safe removal) */}
                <section
                  aria-label="Outside history sources"
                  className="rounded-xl border border-border-subtle bg-surface overflow-hidden"
                >
                  <button
                    type="button"
                    aria-expanded={historyOpen}
                    onClick={() => setHistoryOpen((prev) => !prev)}
                    className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-hover transition-colors duration-fast"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {historyOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
                      )}
                      <span className="font-mono text-sm font-semibold text-fg-primary">
                        Outside history
                      </span>
                      <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-[11px] text-fg-secondary">
                        {enabledHistoryCount} enabled · {totalImportedAllTime} imported
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 text-2xs font-medium text-fg-secondary">
                      <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Read-only · Overlap safe</span>
                    </span>
                  </button>

                  {historyOpen ? (
                    <div className="border-t border-border-subtle px-4 py-3.5 space-y-3">
                      <p className="text-xs text-fg-muted">
                        Off by default per account on this computer. All-time record counts stay independent of the date range above. Imports read only tokens, models, timestamps, session IDs, and quota limits — never prompts, replies, or credentials.
                      </p>

                      <div className="space-y-2.5">
                        {accessList.map((row) => {
                          const busy = Boolean(busyAccountIds[row.accountId]);
                          const canImport = supportsLocalHistory(row.providerId);
                          const canQuota = supportsQuotaCheck(row.providerId);

                          return (
                            <article
                              key={row.accountId}
                              className="rounded-lg border border-border-subtle bg-canvas p-3.5 space-y-2.5"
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
                                        <Loader2
                                          className="h-3.5 w-3.5 motion-safe:animate-spin"
                                          aria-hidden="true"
                                        />
                                      ) : null}
                                      <span>
                                        {row.enabled ? 'Turn off access' : 'Allow history'}
                                      </span>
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
                                <div className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-fg-secondary">
                                  {plainText(row.lastImportNote)}
                                </div>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </section>
              </div>
            )}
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
