import { create } from 'zustand';
import {
  acknowledgeUsageBudgetAlert,
  createUsageBudget,
  deleteUsageBudget,
  emptyDashboardFilters,
  getUsageDashboard,
  getUsageOverview,
  importProviderHistory,
  listUsageBudgetAlerts,
  listUsageBudgets,
  refreshProviderQuota,
  removeImportedProviderHistory,
  setProviderHistoryAccess,
  updateUsageBudget,
  type BudgetAlert,
  type BudgetInput,
  type BudgetPatch,
  type BudgetProgress,
  type DashboardFilters,
  type DashboardQuery,
  type FacetPageRequest,
  type HistoryImportResult,
  type ProviderHistoryAccess,
  type ProviderQuotaSnapshot,
  type RemoveImportedResult,
  type UsageChartMetric,
  type UsageDashboard,
  type UsageDayPoint,
  type UsageGroupBy,
  type UsageOverview,
  type UsageRange,
  type UsageSource,
} from '../lib/usageApi';

export function defaultDashboardQuery(): DashboardQuery {
  return {
    range: '7d',
    filters: emptyDashboardFilters(),
    facetPage: null,
    day: null,
    groupBy: 'model',
    groupOffset: 0,
    cursor: null,
    pageSize: 50,
    asOfMs: null,
  };
}

interface UsageState {
  // B.06 overview state (retained for compatibility & standalone overview tests)
  overview: UsageOverview | null;
  sourceFilter: 'all' | UsageSource;
  accountFilter: string | null;
  loading: boolean;
  loaded: boolean;
  busyAccountIds: Record<string, boolean>;
  lastImportResultByAccountId: Record<string, HistoryImportResult>;

  // B.07 dashboard, trends, budgets & warnings state
  query: DashboardQuery;
  metric: UsageChartMetric;
  dashboard: UsageDashboard | null;
  trendDays: UsageDayPoint[];
  activeFacetSearch: { field: FacetPageRequest['field']; search: string } | null;
  appliedFacetSearch: { field: FacetPageRequest['field']; search: string } | null;
  facetLoading: boolean;
  dashboardLoading: boolean;
  dashboardError: string | null;
  loadingMoreRecords: boolean;
  loadingMoreGroups: boolean;

  budgets: BudgetProgress[];
  budgetsLoading: boolean;
  budgetsLoaded: boolean;
  budgetsError: string | null;

  alerts: BudgetAlert[];
  alertsLoading: boolean;
  alertsLoaded: boolean;
  alertsError: string | null;

  // B.06 actions
  loadOverview: (opts?: {
    sourceFilter?: 'all' | UsageSource;
    accountFilter?: string | null;
  }) => Promise<UsageOverview>;
  setSourceFilter: (filter: 'all' | UsageSource) => Promise<void>;
  setAccountFilter: (accountId: string | null) => Promise<void>;
  toggleHistoryAccess: (accountId: string, enabled: boolean) => Promise<ProviderHistoryAccess>;
  runHistoryImport: (accountId: string) => Promise<HistoryImportResult>;
  removeImportedHistory: (accountId: string) => Promise<RemoveImportedResult>;
  refreshQuota: (accountId: string) => Promise<ProviderQuotaSnapshot[]>;

  // B.07 actions
  loadDashboard: (patch?: Partial<DashboardQuery>) => Promise<UsageDashboard>;
  setRange: (range: UsageRange) => Promise<void>;
  setFilters: (
    filters: DashboardFilters,
    options?: { keepDay?: boolean; keepAnchor?: boolean },
  ) => Promise<void>;
  clearFilters: () => Promise<void>;
  setActiveDay: (dayKey: string | null) => Promise<void>;
  setGroupBy: (groupBy: UsageGroupBy) => Promise<void>;
  setMetric: (metric: UsageChartMetric) => void;
  loadMoreRecords: () => Promise<void>;
  loadMoreGroups: () => Promise<void>;
  loadFacetOptions: (req: FacetPageRequest) => Promise<void>;
  loadBudgets: () => Promise<BudgetProgress[]>;
  saveBudget: (
    payload: { id?: string; input?: BudgetInput; patch?: BudgetPatch },
  ) => Promise<BudgetProgress>;
  deleteBudget: (id: string) => Promise<void>;
  loadAlerts: () => Promise<BudgetAlert[]>;
  acknowledgeAlert: (id: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  reset: () => void;
}

let overviewSeq = 0;
let dashboardSeq = 0;
let dashboardSnapshotSeq = 0;
let dashboardSnapshotQuery: DashboardQuery | null = null;
let trendSnapshotKey = '';
let trendSnapshotAsOfMs: number | null = null;
let recordsPageSeq = 0;
let groupsPageSeq = 0;
let facetPageSeq = 0;
let budgetsSeq = 0;
let alertsSeq = 0;

function makeTrendKey(range: UsageRange, filters: DashboardFilters): string {
  return JSON.stringify({
    range,
    providerIds: filters.providerIds,
    accountIds: filters.accountIds,
    modelIds: filters.modelIds,
    minionIds: filters.minionIds,
    computerIds: filters.computerIds,
    sources: filters.sources,
  });
}

const FACET_FIELD_TO_KEY = {
  provider: 'providers',
  account: 'accounts',
  model: 'models',
  bot: 'bots',
  computer: 'computers',
  source: 'sources',
} as const;

function formatErr(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err ?? 'Request failed');
}

export const useUsageStore = create<UsageState>((set, get) => ({
  overview: null,
  sourceFilter: 'all',
  accountFilter: null,
  loading: false,
  loaded: false,
  busyAccountIds: {},
  lastImportResultByAccountId: {},

  query: defaultDashboardQuery(),
  metric: 'tokens',
  dashboard: null,
  trendDays: [],
  activeFacetSearch: null,
  appliedFacetSearch: null,
  facetLoading: false,
  dashboardLoading: false,
  dashboardError: null,
  loadingMoreRecords: false,
  loadingMoreGroups: false,

  budgets: [],
  budgetsLoading: false,
  budgetsLoaded: false,
  budgetsError: null,

  alerts: [],
  alertsLoading: false,
  alertsLoaded: false,
  alertsError: null,

  loadOverview: async (opts) => {
    const seq = ++overviewSeq;
    const nextSource = opts?.sourceFilter ?? get().sourceFilter;
    const nextAccount =
      opts && 'accountFilter' in opts ? (opts.accountFilter ?? null) : get().accountFilter;
    set({ loading: true, sourceFilter: nextSource, accountFilter: nextAccount });
    try {
      const overview = await getUsageOverview({
        source: nextSource === 'all' ? null : nextSource,
        accountId: nextAccount,
        limit: 150,
      });
      if (seq === overviewSeq) {
        set({ overview, loading: false, loaded: true });
      }
      return overview;
    } catch (err) {
      if (seq === overviewSeq) {
        set({ loading: false });
      }
      throw err;
    }
  },

  setSourceFilter: async (filter) => {
    const cur = get();
    const nextSources: UsageSource[] = filter === 'all' ? [] : [filter];
    set({ sourceFilter: filter });
    if (cur.dashboard !== null) {
      await cur.setFilters({ ...cur.query.filters, sources: nextSources });
    } else {
      await cur.loadOverview({ sourceFilter: filter });
    }
  },

  setAccountFilter: async (accountId) => {
    const cur = get();
    const nextAccounts = accountId === null ? [] : [accountId];
    set({ accountFilter: accountId });
    if (cur.dashboard !== null) {
      await cur.setFilters({ ...cur.query.filters, accountIds: nextAccounts });
    } else {
      await cur.loadOverview({ accountFilter: accountId });
    }
  },

  loadDashboard: async (patch) => {
    const seq = ++dashboardSeq;
    // Invalidate in-flight pagination/facet requests and clear superseded loading flags (M1/H2).
    recordsPageSeq += 1;
    groupsPageSeq += 1;
    facetPageSeq += 1;
    const prev = get();
    const activeSearch = prev.activeFacetSearch;
    const nextQuery: DashboardQuery = {
      ...prev.query,
      ...patch,
      filters: patch?.filters ?? prev.query.filters,
      facetPage:
        patch && 'facetPage' in patch
          ? (patch.facetPage ?? null)
          : activeSearch
            ? { field: activeSearch.field, search: activeSearch.search, offset: 0 }
            : null,
      cursor: patch && 'cursor' in patch ? (patch.cursor ?? null) : null,
      groupOffset: patch && 'groupOffset' in patch ? (patch.groupOffset ?? 0) : 0,
      asOfMs: patch && 'asOfMs' in patch ? (patch.asOfMs ?? null) : null,
    };
    const firstSource = nextQuery.filters.sources[0];
    const nextSource: 'all' | UsageSource =
      nextQuery.filters.sources.length === 1 && firstSource ? firstSource : 'all';
    const firstAccount = nextQuery.filters.accountIds[0];
    const nextAccount =
      nextQuery.filters.accountIds.length === 1 && firstAccount ? firstAccount : null;

    set({
      query: nextQuery,
      sourceFilter: nextSource,
      accountFilter: nextAccount,
      dashboardLoading: true,
      dashboardError: null,
      loadingMoreRecords: false,
      loadingMoreGroups: false,
      facetLoading: false,
    });
    const appliedFromQuery = nextQuery.facetPage?.search
      ? { field: nextQuery.facetPage.field, search: nextQuery.facetPage.search }
      : null;
    try {
      const nextTrendKey = makeTrendKey(nextQuery.range, nextQuery.filters);
      const canReuseTrend =
        Boolean(nextQuery.day) &&
        nextTrendKey === trendSnapshotKey &&
        nextQuery.asOfMs !== null &&
        nextQuery.asOfMs === trendSnapshotAsOfMs &&
        prev.trendDays.some((d) => d.dayKey === nextQuery.day);

      if (!nextQuery.day) {
        const dash = await getUsageDashboard(nextQuery);
        if (seq === dashboardSeq) {
          dashboardSnapshotSeq = seq;
          dashboardSnapshotQuery = { ...nextQuery, asOfMs: dash.window.asOfMs };
          trendSnapshotKey = nextTrendKey;
          trendSnapshotAsOfMs = dash.window.asOfMs;
          set({
            dashboard: dash,
            trendDays: dash.days,
            appliedFacetSearch: appliedFromQuery,
            facetLoading: false,
            dashboardLoading: false,
            dashboardError: null,
            loaded: true,
          });
        }
        return dash;
      }

      if (canReuseTrend) {
        const dash = await getUsageDashboard(nextQuery);
        if (seq === dashboardSeq) {
          dashboardSnapshotSeq = seq;
          dashboardSnapshotQuery = { ...nextQuery, asOfMs: dash.window.asOfMs };
          set((s) => ({
            dashboard: dash,
            trendDays: s.trendDays,
            appliedFacetSearch: appliedFromQuery,
            facetLoading: false,
            dashboardLoading: false,
            dashboardError: null,
            loaded: true,
          }));
        }
        return dash;
      }

      // Active day is set while filters/range/anchor changed or rolled over: recompute
      // range-wide trend first so the chart stays consistent and aged-out days clear cleanly (M3).
      const trendDash = await getUsageDashboard({
        ...nextQuery,
        day: null,
        cursor: null,
        groupOffset: 0,
      });
      if (seq !== dashboardSeq) {
        return trendDash;
      }

      const dayStillInWindow = trendDash.days.some((d) => d.dayKey === nextQuery.day);
      if (!dayStillInWindow) {
        const rolledQuery: DashboardQuery = {
          ...nextQuery,
          day: null,
          asOfMs: trendDash.window.asOfMs,
        };
        dashboardSnapshotSeq = seq;
        dashboardSnapshotQuery = rolledQuery;
        trendSnapshotKey = nextTrendKey;
        trendSnapshotAsOfMs = trendDash.window.asOfMs;
        set({
          query: { ...nextQuery, day: null },
          dashboard: trendDash,
          trendDays: trendDash.days,
          appliedFacetSearch: appliedFromQuery,
          facetLoading: false,
          dashboardLoading: false,
          dashboardError: null,
          loaded: true,
        });
        return trendDash;
      }

      const anchoredDayQuery: DashboardQuery = {
        ...nextQuery,
        asOfMs: trendDash.window.asOfMs,
      };
      const dayDash = await getUsageDashboard(anchoredDayQuery);
      if (seq === dashboardSeq) {
        dashboardSnapshotSeq = seq;
        dashboardSnapshotQuery = anchoredDayQuery;
        trendSnapshotKey = nextTrendKey;
        trendSnapshotAsOfMs = trendDash.window.asOfMs;
        set({
          dashboard: dayDash,
          trendDays: trendDash.days,
          appliedFacetSearch: appliedFromQuery,
          facetLoading: false,
          dashboardLoading: false,
          dashboardError: null,
          loaded: true,
        });
      }
      return dayDash;
    } catch (err) {
      if (seq === dashboardSeq) {
        set({ dashboardLoading: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  setRange: async (range) => {
    set({ activeFacetSearch: null, appliedFacetSearch: null, facetLoading: false });
    await get().loadDashboard({
      range,
      day: null,
      facetPage: null,
      cursor: null,
      groupOffset: 0,
      asOfMs: null,
    });
  },

  setFilters: async (filters, options) => {
    const cur = get();
    await cur.loadDashboard({
      filters,
      day: options?.keepDay ? cur.query.day ?? null : null,
      cursor: null,
      groupOffset: 0,
      asOfMs: options?.keepAnchor ? (cur.dashboard?.window.asOfMs ?? null) : null,
    });
  },

  clearFilters: async () => {
    set({ activeFacetSearch: null, appliedFacetSearch: null, facetLoading: false });
    await get().loadDashboard({
      filters: emptyDashboardFilters(),
      facetPage: null,
      day: null,
      cursor: null,
      groupOffset: 0,
      asOfMs: null,
    });
  },

  setActiveDay: async (dayKey) => {
    const cur = get();
    if (cur.query.day === dayKey) return;
    await cur.loadDashboard({
      day: dayKey,
      cursor: null,
      groupOffset: 0,
      asOfMs: cur.dashboard?.window.asOfMs ?? null,
    });
  },

  setGroupBy: async (groupBy) => {
    const cur = get();
    await cur.loadDashboard({
      groupBy,
      groupOffset: 0,
      asOfMs: cur.dashboard?.window.asOfMs ?? null,
    });
  },

  setMetric: (metric) => set({ metric }),

  loadMoreRecords: async () => {
    const cur = get();
    // Block pagination while a replacement dashboard query is in flight or failed, and bind
    // every page strictly to the snapshot query that produced cur.dashboard (H2).
    if (
      !cur.dashboard?.nextCursor ||
      cur.loadingMoreRecords ||
      cur.dashboardLoading ||
      dashboardSnapshotSeq !== dashboardSeq ||
      !dashboardSnapshotQuery
    ) {
      return;
    }
    const originSnapSeq = dashboardSnapshotSeq;
    const originQuery = dashboardSnapshotQuery;
    const pageSeq = ++recordsPageSeq;
    const anchor = cur.dashboard.window.asOfMs;
    const cursor = cur.dashboard.nextCursor;
    set({ loadingMoreRecords: true, dashboardError: null });
    try {
      const page = await getUsageDashboard({
        ...originQuery,
        cursor,
        asOfMs: anchor,
      });
      if (
        originSnapSeq === dashboardSnapshotSeq &&
        originSnapSeq === dashboardSeq &&
        pageSeq === recordsPageSeq
      ) {
        set((s) => {
          if (!s.dashboard) return { loadingMoreRecords: false };
          const seen = new Set(s.dashboard.records.map((r) => r.id));
          const merged = [...s.dashboard.records];
          for (const rec of page.records) {
            if (!seen.has(rec.id)) {
              seen.add(rec.id);
              merged.push(rec);
            }
          }
          return {
            dashboard: {
              ...s.dashboard,
              records: merged,
              nextCursor: page.nextCursor,
            },
            loadingMoreRecords: false,
          };
        });
      }
    } catch (err) {
      if (
        originSnapSeq === dashboardSnapshotSeq &&
        originSnapSeq === dashboardSeq &&
        pageSeq === recordsPageSeq
      ) {
        set({ loadingMoreRecords: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  loadMoreGroups: async () => {
    const cur = get();
    if (
      !cur.dashboard ||
      cur.loadingMoreGroups ||
      cur.dashboardLoading ||
      dashboardSnapshotSeq !== dashboardSeq ||
      !dashboardSnapshotQuery
    ) {
      return;
    }
    if (cur.dashboard.groups.length >= cur.dashboard.groupCount) return;
    const originSnapSeq = dashboardSnapshotSeq;
    const originQuery = dashboardSnapshotQuery;
    const pageSeq = ++groupsPageSeq;
    const nextOffset = cur.dashboard.groups.length;
    set({ loadingMoreGroups: true, dashboardError: null });
    try {
      const page = await getUsageDashboard({
        ...originQuery,
        groupOffset: nextOffset,
        asOfMs: cur.dashboard.window.asOfMs,
      });
      if (
        originSnapSeq === dashboardSnapshotSeq &&
        originSnapSeq === dashboardSeq &&
        pageSeq === groupsPageSeq
      ) {
        set((s) => {
          if (!s.dashboard) return { loadingMoreGroups: false };
          const seen = new Set(s.dashboard.groups.map((g) => g.key));
          const merged = [...s.dashboard.groups];
          for (const grp of page.groups) {
            if (!seen.has(grp.key)) {
              seen.add(grp.key);
              merged.push(grp);
            }
          }
          return {
            dashboard: {
              ...s.dashboard,
              groups: merged,
              groupCount: page.groupCount,
            },
            loadingMoreGroups: false,
          };
        });
      }
    } catch (err) {
      if (
        originSnapSeq === dashboardSnapshotSeq &&
        originSnapSeq === dashboardSeq &&
        pageSeq === groupsPageSeq
      ) {
        set({ loadingMoreGroups: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  loadFacetOptions: async (req) => {
    const cur = get();
    const cleanSearch = req.search?.trim() ? req.search.trim() : null;
    const isAppend = (req.offset ?? 0) > 0;
    const appliedForField =
      cur.appliedFacetSearch?.field === req.field ? cur.appliedFacetSearch.search : null;

    if (isAppend) {
      // Block facet pagination while a dashboard or facet search replacement is in flight,
      // or when the requested search does not match the search that produced current options (M2).
      if (
        !cur.dashboard ||
        cur.dashboardLoading ||
        cur.facetLoading ||
        dashboardSnapshotSeq !== dashboardSeq ||
        !dashboardSnapshotQuery ||
        cleanSearch !== appliedForField
      ) {
        return;
      }
      const originSnapSeq = dashboardSnapshotSeq;
      const originQuery = dashboardSnapshotQuery;
      const originApplied = cur.appliedFacetSearch;
      const fSeq = ++facetPageSeq;
      const facetKey = FACET_FIELD_TO_KEY[req.field];
      set({ facetLoading: true });
      try {
        const res = await getUsageDashboard({
          ...originQuery,
          facetPage: {
            field: req.field,
            search: appliedForField,
            offset: req.offset ?? 0,
          },
          asOfMs: cur.dashboard.window.asOfMs,
        });
        if (
          originSnapSeq === dashboardSnapshotSeq &&
          originSnapSeq === dashboardSeq &&
          fSeq === facetPageSeq &&
          get().appliedFacetSearch === originApplied
        ) {
          const incoming = res.facets[facetKey];
          set((s) => {
            if (!s.dashboard) return { facetLoading: false };
            const prevList = s.dashboard.facets[facetKey];
            const seen = new Set(prevList.options.map((o) => o.value ?? '__mbots_null__'));
            const mergedOptions = [...prevList.options];
            for (const opt of incoming.options) {
              const key = opt.value ?? '__mbots_null__';
              if (!seen.has(key)) {
                seen.add(key);
                mergedOptions.push(opt);
              }
            }
            return {
              dashboard: {
                ...s.dashboard,
                facets: {
                  ...s.dashboard.facets,
                  [facetKey]: {
                    options: mergedOptions,
                    hasMore: incoming.hasMore,
                    totalOptions: incoming.totalOptions,
                  },
                },
              },
              facetLoading: false,
            };
          });
        }
      } catch (err) {
        if (
          originSnapSeq === dashboardSnapshotSeq &&
          originSnapSeq === dashboardSeq &&
          fSeq === facetPageSeq
        ) {
          set({ facetLoading: false, dashboardError: formatErr(err) });
        }
        throw err;
      }
      return;
    }

    // Replacement facet search (offset 0): update requested search immediately, keep
    // appliedFacetSearch untouched until the response succeeds so Load more stays blocked.
    const nextActiveSearch = cleanSearch
      ? { field: req.field, search: cleanSearch }
      : cur.activeFacetSearch?.field === req.field
        ? null
        : cur.activeFacetSearch;
    set({ activeFacetSearch: nextActiveSearch, facetLoading: true });

    if (
      !cur.dashboard ||
      cur.dashboardLoading ||
      dashboardSnapshotSeq !== dashboardSeq ||
      !dashboardSnapshotQuery
    ) {
      await get().loadDashboard({
        facetPage: nextActiveSearch
          ? { field: nextActiveSearch.field, search: nextActiveSearch.search, offset: 0 }
          : null,
        asOfMs: cur.dashboard?.window.asOfMs ?? null,
      });
      return;
    }

    const originSnapSeq = dashboardSnapshotSeq;
    const originQuery = dashboardSnapshotQuery;
    const fSeq = ++facetPageSeq;
    const facetKey = FACET_FIELD_TO_KEY[req.field];
    try {
      const res = await getUsageDashboard({
        ...originQuery,
        facetPage: {
          field: req.field,
          search: cleanSearch,
          offset: 0,
        },
        asOfMs: cur.dashboard.window.asOfMs,
      });
      if (
        originSnapSeq === dashboardSnapshotSeq &&
        originSnapSeq === dashboardSeq &&
        fSeq === facetPageSeq
      ) {
        const incoming = res.facets[facetKey];
        set((s) => {
          if (!s.dashboard) return { facetLoading: false };
          return {
            dashboard: {
              ...s.dashboard,
              facets: {
                ...s.dashboard.facets,
                [facetKey]: {
                  options: incoming.options,
                  hasMore: incoming.hasMore,
                  totalOptions: incoming.totalOptions,
                },
              },
            },
            appliedFacetSearch: nextActiveSearch,
            facetLoading: false,
          };
        });
      }
    } catch (err) {
      if (
        originSnapSeq === dashboardSnapshotSeq &&
        originSnapSeq === dashboardSeq &&
        fSeq === facetPageSeq
      ) {
        set({ facetLoading: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  loadBudgets: async () => {
    const seq = ++budgetsSeq;
    set({ budgetsLoading: true });
    try {
      const budgets = await listUsageBudgets();
      if (seq === budgetsSeq) {
        set({ budgets, budgetsLoading: false, budgetsLoaded: true, budgetsError: null });
      }
      return budgets;
    } catch (err) {
      if (seq === budgetsSeq) {
        set({ budgetsLoading: false, budgetsError: formatErr(err) });
      }
      throw err;
    }
  },

  saveBudget: async ({ id, input, patch }) => {
    const saved = id
      ? await updateUsageBudget(id, patch!)
      : await createUsageBudget(input!);
    // Mutation committed — apply saved budget immediately and keep post-mutation refresh
    // errors isolated to budgetsError/alertsError so a committed save never looks failed (M4).
    set((s) => ({
      budgets: id
        ? s.budgets.map((b) => (b.id === saved.id ? saved : b))
        : [saved, ...s.budgets.filter((b) => b.id !== saved.id)],
      budgetsLoaded: true,
    }));
    await Promise.allSettled([get().loadBudgets(), get().loadAlerts()]);
    return saved;
  },

  deleteBudget: async (id) => {
    await deleteUsageBudget(id);
    set((s) => ({
      budgets: s.budgets.filter((b) => b.id !== id),
      alerts: s.alerts.filter((a) => a.budgetId !== id),
    }));
    await Promise.allSettled([get().loadBudgets(), get().loadAlerts()]);
  },

  loadAlerts: async () => {
    const seq = ++alertsSeq;
    set({ alertsLoading: true });
    try {
      const alerts = await listUsageBudgetAlerts();
      if (seq === alertsSeq) {
        set({ alerts, alertsLoading: false, alertsLoaded: true, alertsError: null });
      }
      return alerts;
    } catch (err) {
      if (seq === alertsSeq) {
        set({ alertsLoading: false, alertsError: formatErr(err) });
      }
      throw err;
    }
  },

  acknowledgeAlert: async (id) => {
    await acknowledgeUsageBudgetAlert(id);
    set((s) => ({
      alerts: s.alerts.filter((a) => a.id !== id),
    }));
    await Promise.allSettled([get().loadAlerts(), get().loadBudgets()]);
  },

  refreshAll: async () => {
    const cur = get();
    const tasks: Array<Promise<unknown>> = [];
    if (cur.dashboard !== null || cur.overview === null) {
      tasks.push(cur.loadDashboard({ cursor: null, groupOffset: 0, asOfMs: null }));
    }
    if (cur.overview !== null) {
      tasks.push(cur.loadOverview());
    }
    tasks.push(cur.loadBudgets());
    tasks.push(cur.loadAlerts());
    await Promise.all(tasks);
  },

  toggleHistoryAccess: async (accountId, enabled) => {
    set((s) => ({ busyAccountIds: { ...s.busyAccountIds, [accountId]: true } }));
    try {
      const updated = await setProviderHistoryAccess(accountId, enabled);
      const cur = get();
      const tasks: Array<Promise<unknown>> = [];
      if (cur.dashboard !== null) {
        tasks.push(cur.loadDashboard({ cursor: null, groupOffset: 0, asOfMs: null }));
      }
      if (cur.overview !== null || cur.dashboard === null) {
        tasks.push(cur.loadOverview());
      }
      await Promise.all(tasks);
      return updated;
    } finally {
      set((s) => {
        const next = { ...s.busyAccountIds };
        delete next[accountId];
        return { busyAccountIds: next };
      });
    }
  },

  runHistoryImport: async (accountId) => {
    set((s) => ({ busyAccountIds: { ...s.busyAccountIds, [accountId]: true } }));
    try {
      const res = await importProviderHistory(accountId);
      set((s) => ({
        lastImportResultByAccountId: { ...s.lastImportResultByAccountId, [accountId]: res },
      }));
      const cur = get();
      const tasks: Array<Promise<unknown>> = [];
      if (cur.dashboard !== null) {
        tasks.push(cur.loadDashboard({ cursor: null, groupOffset: 0, asOfMs: null }));
      }
      if (cur.overview !== null || cur.dashboard === null) {
        tasks.push(cur.loadOverview());
      }
      if (cur.budgetsLoaded) tasks.push(cur.loadBudgets());
      if (cur.alertsLoaded) tasks.push(cur.loadAlerts());
      await Promise.all(tasks);
      return res;
    } finally {
      set((s) => {
        const next = { ...s.busyAccountIds };
        delete next[accountId];
        return { busyAccountIds: next };
      });
    }
  },

  removeImportedHistory: async (accountId) => {
    set((s) => ({ busyAccountIds: { ...s.busyAccountIds, [accountId]: true } }));
    try {
      const res = await removeImportedProviderHistory(accountId);
      set((s) => {
        const next = { ...s.lastImportResultByAccountId };
        delete next[accountId];
        return { lastImportResultByAccountId: next };
      });
      const cur = get();
      const tasks: Array<Promise<unknown>> = [];
      if (cur.dashboard !== null) {
        tasks.push(cur.loadDashboard({ cursor: null, groupOffset: 0, asOfMs: null }));
      }
      if (cur.overview !== null || cur.dashboard === null) {
        tasks.push(cur.loadOverview());
      }
      if (cur.budgetsLoaded) tasks.push(cur.loadBudgets());
      if (cur.alertsLoaded) tasks.push(cur.loadAlerts());
      await Promise.all(tasks);
      return res;
    } finally {
      set((s) => {
        const next = { ...s.busyAccountIds };
        delete next[accountId];
        return { busyAccountIds: next };
      });
    }
  },

  refreshQuota: async (accountId) => {
    set((s) => ({ busyAccountIds: { ...s.busyAccountIds, [accountId]: true } }));
    try {
      const snaps = await refreshProviderQuota(accountId);
      const cur = get();
      const tasks: Array<Promise<unknown>> = [];
      if (cur.dashboard !== null) {
        tasks.push(cur.loadDashboard({ cursor: null, groupOffset: 0, asOfMs: null }));
      }
      if (cur.overview !== null || cur.dashboard === null) {
        tasks.push(cur.loadOverview());
      }
      await Promise.all(tasks);
      return snaps;
    } finally {
      set((s) => {
        const next = { ...s.busyAccountIds };
        delete next[accountId];
        return { busyAccountIds: next };
      });
    }
  },

  reset: () => {
    overviewSeq += 1;
    dashboardSeq += 1;
    dashboardSnapshotSeq = 0;
    dashboardSnapshotQuery = null;
    trendSnapshotKey = '';
    trendSnapshotAsOfMs = null;
    recordsPageSeq += 1;
    groupsPageSeq += 1;
    facetPageSeq += 1;
    budgetsSeq += 1;
    alertsSeq += 1;
    set({
      overview: null,
      sourceFilter: 'all',
      accountFilter: null,
      loading: false,
      loaded: false,
      busyAccountIds: {},
      lastImportResultByAccountId: {},
      query: defaultDashboardQuery(),
      metric: 'tokens',
      dashboard: null,
      trendDays: [],
      activeFacetSearch: null,
      appliedFacetSearch: null,
      facetLoading: false,
      dashboardLoading: false,
      dashboardError: null,
      loadingMoreRecords: false,
      loadingMoreGroups: false,
      budgets: [],
      budgetsLoading: false,
      budgetsLoaded: false,
      budgetsError: null,
      alerts: [],
      alertsLoading: false,
      alertsLoaded: false,
      alertsError: null,
    });
  },
}));
