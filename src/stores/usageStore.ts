import { create } from 'zustand';
import {
  getUsageOverview,
  importProviderHistory,
  refreshProviderQuota,
  removeImportedProviderHistory,
  setProviderHistoryAccess,
  type HistoryImportResult,
  type ProviderHistoryAccess,
  type ProviderQuotaSnapshot,
  type RemoveImportedResult,
  type UsageOverview,
  type UsageSource,
} from '../lib/usageApi';

interface UsageState {
  overview: UsageOverview | null;
  sourceFilter: 'all' | UsageSource;
  accountFilter: string | null;
  loading: boolean;
  loaded: boolean;
  busyAccountIds: Record<string, boolean>;
  lastImportResultByAccountId: Record<string, HistoryImportResult>;

  loadOverview: (opts?: { sourceFilter?: 'all' | UsageSource; accountFilter?: string | null }) => Promise<UsageOverview>;
  setSourceFilter: (filter: 'all' | UsageSource) => Promise<void>;
  setAccountFilter: (accountId: string | null) => Promise<void>;
  toggleHistoryAccess: (accountId: string, enabled: boolean) => Promise<ProviderHistoryAccess>;
  runHistoryImport: (accountId: string) => Promise<HistoryImportResult>;
  removeImportedHistory: (accountId: string) => Promise<RemoveImportedResult>;
  refreshQuota: (accountId: string) => Promise<ProviderQuotaSnapshot[]>;
  reset: () => void;
}

let requestSeq = 0;

export const useUsageStore = create<UsageState>((set, get) => ({
  overview: null,
  sourceFilter: 'all',
  accountFilter: null,
  loading: false,
  loaded: false,
  busyAccountIds: {},
  lastImportResultByAccountId: {},

  loadOverview: async (opts) => {
    const seq = ++requestSeq;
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
      if (seq === requestSeq) {
        set({ overview, loading: false, loaded: true });
      }
      return overview;
    } catch (err) {
      if (seq === requestSeq) {
        set({ loading: false });
      }
      throw err;
    }
  },

  setSourceFilter: async (filter) => {
    await get().loadOverview({ sourceFilter: filter });
  },

  setAccountFilter: async (accountId) => {
    await get().loadOverview({ accountFilter: accountId });
  },

  toggleHistoryAccess: async (accountId, enabled) => {
    set((s) => ({ busyAccountIds: { ...s.busyAccountIds, [accountId]: true } }));
    try {
      const updated = await setProviderHistoryAccess(accountId, enabled);
      await get().loadOverview();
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
      await get().loadOverview();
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
      await get().loadOverview();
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
      await get().loadOverview();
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
    requestSeq += 1;
    set({
      overview: null,
      sourceFilter: 'all',
      accountFilter: null,
      loading: false,
      loaded: false,
      busyAccountIds: {},
      lastImportResultByAccountId: {},
    });
  },
}));
