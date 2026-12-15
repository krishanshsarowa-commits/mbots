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
let recordsPageSeq = 0;
let groupsPageSeq = 0;
let facetPageSeq = 0;
let budgetsSeq = 0;
let alertsSeq = 0;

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
    // Invalidate in-flight pagination/facet requests and clear superseded loading flags (M1).
    recordsPageSeq += 1;
    groupsPageSeq += 1;
    facetPageSeq += 1;
    const prev = get();
    const nextQuery: DashboardQuery = {
      ...prev.query,
      ...patch,
      filters: patch?.filters ?? prev.query.filters,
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
    });
    try {
      const dash = await getUsageDashboard(nextQuery);
      if (seq === dashboardSeq) {
        set((s) => ({
          dashboard: dash,
          trendDays: nextQuery.day ? s.trendDays : dash.days,
          dashboardLoading: false,
          dashboardError: null,
          loaded: true,
        }));
      }
      return dash;
    } catch (err) {
      if (seq === dashboardSeq) {
        set({ dashboardLoading: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  setRange: async (range) => {
    await get().loadDashboard({ range, day: null, cursor: null, groupOffset: 0, asOfMs: null });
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
    await get().loadDashboard({
      filters: emptyDashboardFilters(),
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
    if (!cur.dashboard?.nextCursor || cur.loadingMoreRecords) return;
    const baseDashSeq = dashboardSeq;
    const pageSeq = ++recordsPageSeq;
    const anchor = cur.dashboard.window.asOfMs;
    const cursor = cur.dashboard.nextCursor;
    set({ loadingMoreRecords: true, dashboardError: null });
    try {
      const page = await getUsageDashboard({
        ...cur.query,
        cursor,
        asOfMs: anchor,
      });
      if (baseDashSeq === dashboardSeq && pageSeq === recordsPageSeq) {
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
      if (baseDashSeq === dashboardSeq && pageSeq === recordsPageSeq) {
        set({ loadingMoreRecords: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  loadMoreGroups: async () => {
    const cur = get();
    if (!cur.dashboard || cur.loadingMoreGroups) return;
    if (cur.dashboard.groups.length >= cur.dashboard.groupCount) return;
    const baseDashSeq = dashboardSeq;
    const pageSeq = ++groupsPageSeq;
    const nextOffset = cur.dashboard.groups.length;
    set({ loadingMoreGroups: true, dashboardError: null });
    try {
      const page = await getUsageDashboard({
        ...cur.query,
        groupOffset: nextOffset,
        asOfMs: cur.dashboard.window.asOfMs,
      });
      if (baseDashSeq === dashboardSeq && pageSeq === groupsPageSeq) {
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
      if (baseDashSeq === dashboardSeq && pageSeq === groupsPageSeq) {
        set({ loadingMoreGroups: false, dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  loadFacetOptions: async (req) => {
    const cur = get();
    const baseDashSeq = dashboardSeq;
    const fSeq = ++facetPageSeq;
    const facetKey = FACET_FIELD_TO_KEY[req.field];
    try {
      const res = await getUsageDashboard({
        ...cur.query,
        facetPage: req,
        asOfMs: cur.dashboard?.window.asOfMs ?? null,
      });
      if (baseDashSeq === dashboardSeq && fSeq === facetPageSeq) {
        const incoming = res.facets[facetKey];
        const isAppend = (req.offset ?? 0) > 0;
        set((s) => {
          if (!s.dashboard) return {};
          const prevList = s.dashboard.facets[facetKey];
          let mergedOptions = incoming.options;
          if (isAppend) {
            const seen = new Set(prevList.options.map((o) => o.value ?? '__mbots_null__'));
            mergedOptions = [...prevList.options];
            for (const opt of incoming.options) {
              const key = opt.value ?? '__mbots_null__';
              if (!seen.has(key)) {
                seen.add(key);
                mergedOptions.push(opt);
              }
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
          };
        });
      }
    } catch (err) {
      if (baseDashSeq === dashboardSeq && fSeq === facetPageSeq) {
        set({ dashboardError: formatErr(err) });
      }
      throw err;
    }
  },

  loadBudgets: async () => {
    const seq = ++budgetsSeq;
    set({ budgetsLoading: true, budgetsError: null });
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
    await Promise.all([get().loadBudgets(), get().loadAlerts()]);
    return saved;
  },

  deleteBudget: async (id) => {
    await deleteUsageBudget(id);
    await Promise.all([get().loadBudgets(), get().loadAlerts()]);
  },

  loadAlerts: async () => {
    const seq = ++alertsSeq;
    set({ alertsLoading: true, alertsError: null });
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
    await Promise.all([get().loadAlerts(), get().loadBudgets()]);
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
