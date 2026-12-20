import { create } from 'zustand';
import {
  cancelAccountSignIn as apiCancelAccountSignIn,
  createProviderAccount as apiCreateProviderAccount,
  deleteProviderAccount as apiDeleteProviderAccount,
  detectProviderAccounts as apiDetectProviderAccounts,
  listProviderCapabilities as apiListProviderCapabilities,
  setBackupProviderAccount as apiSetBackupProviderAccount,
  setDefaultProviderAccount as apiSetDefaultProviderAccount,
  setProviderAccountAutoEligible as apiSetProviderAccountAutoEligible,
  setProviderAccountEnabled as apiSetProviderAccountEnabled,
  signOutAccount as apiSignOutAccount,
  startAccountSignIn as apiStartAccountSignIn,
  testProviderAccount as apiTestProviderAccount,
  updateProviderAccount as apiUpdateProviderAccount,
  type AccountSignInResult,
  type AccountTestResult,
  type AutoCostPreference,
  type CliProviderId,
  type CliProviderStatus,
  type CreateProviderAccountInput,
  type Minion,
  type ProviderAccountState,
  type ProviderAccountStatus,
  type ProviderCapabilities,
  type UpdateProviderAccountInput,
} from '../lib/api';
import { getSetting, setSettingStrict, setSettingsStrictAtomic } from '../lib/tauri';
import { useMinionsStore } from './minionsStore';

export const PROVIDER_IDS: readonly CliProviderId[] = [
  'codex',
  'claude',
  'opencode',
  'antigravity',
];

export const PROVIDER_LABELS: Record<CliProviderId, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

function isValidProviderId(raw: string | null): raw is CliProviderId {
  return raw !== null && (PROVIDER_IDS as readonly string[]).includes(raw);
}

function sysAccountId(pid: CliProviderId): string {
  return `sys-${pid}`;
}

export function deriveLegacyProviders(
  accounts: ProviderAccountStatus[],
): CliProviderStatus[] {
  return PROVIDER_IDS.map((pid) => {
    const group = accounts.filter((a) => a.providerId === pid);
    const best =
      group.find((a) => a.enabled && a.ready) ??
      group.find((a) => a.profileKind === 'system') ??
      group[0];
    if (!best) {
      return {
        id: pid,
        name: PROVIDER_LABELS[pid],
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: '',
        loginCommand: '',
      };
    }
    const anyReady = group.some((a) => a.enabled && a.ready);
    const anySignedIn = group.some((a) => a.enabled && a.signedIn);
    const anyInstalled = group.some((a) => a.installed);
    const mergedModels = Array.from(
      new Set(group.flatMap((a) => a.models)),
    );
    return {
      id: pid,
      name: best.providerName || PROVIDER_LABELS[pid],
      binaryPath: best.binaryPath,
      installed: anyInstalled,
      signedIn: anySignedIn,
      ready: anyReady,
      version: best.version,
      statusNote: best.statusNote,
      models: mergedModels,
      installHint: best.installHint,
      loginCommand: best.loginCommand,
    };
  });
}

let refreshGeneration = 0;
// Edits invalidate the inventory, but only a newer scan or reset owns its loading flag.
let activeScan = 0;
const accountGenerationById = new Map<string, number>();

function bumpAccountGeneration(id: string): number {
  const next = (accountGenerationById.get(id) ?? 0) + 1;
  accountGenerationById.set(id, next);
  return next;
}

export interface ProvidersState {
  providers: CliProviderStatus[];
  accounts: ProviderAccountStatus[];
  capabilities: ProviderCapabilities[];
  selectedComputerId: string;
  loading: boolean;
  loaded: boolean;
  defaultProviderId: CliProviderId | null;
  defaultAccountId: string | null;
  backupProviderId: CliProviderId | null;
  backupAccountId: string | null;
  autoCostPreference: AutoCostPreference;
  defaultModels: Partial<Record<CliProviderId, string>>;
  backupModels: Partial<Record<CliProviderId, string>>;
  backupModelsByAccountId: Record<string, string>;
  busyAccountIds: Record<string, boolean>;
  testResultsByAccountId: Record<string, AccountTestResult>;
  signInResultsByAccountId: Record<string, AccountSignInResult>;
  bannerDismissed: boolean;

  hydrateProviders: () => Promise<void>;
  recheckProviders: () => Promise<CliProviderStatus[]>;
  recheckAccounts: () => Promise<ProviderAccountStatus[]>;
  setSelectedComputer: (computerId: string) => void;

  createAccount: (input: CreateProviderAccountInput) => Promise<ProviderAccountStatus>;
  updateAccount: (input: UpdateProviderAccountInput) => Promise<ProviderAccountStatus>;
  setAccountEnabled: (id: string, enabled: boolean) => Promise<ProviderAccountStatus>;
  setAccountAutoEligible: (id: string, autoEligible: boolean) => Promise<ProviderAccountStatus>;
  deleteAccount: (id: string, removeProfileData?: boolean) => Promise<void>;
  testAccount: (id: string) => Promise<AccountTestResult>;
  signInAccount: (id: string) => Promise<AccountSignInResult>;
  cancelSignIn: (id: string) => Promise<void>;
  signOutAccount: (id: string) => Promise<ProviderAccountStatus>;

  setAutoCostPreference: (pref: AutoCostPreference) => Promise<void>;
  setDefaultAccount: (accountId: string) => Promise<void>;
  setBackupAccount: (accountId: string | null, model?: string | null) => Promise<void>;
  setDefaultProvider: (id: CliProviderId) => Promise<void>;
  setBackupProvider: (id: CliProviderId | null) => Promise<void>;
  setDefaultModel: (providerId: CliProviderId, model: string | null) => Promise<void>;
  setBackupModel: (providerId: CliProviderId, model: string | null) => Promise<void>;
  dismissBanner: () => void;
  reset: () => void;
}

export const useProvidersStore = create<ProvidersState>((set, get) => ({
  providers: [],
  accounts: [],
  capabilities: [],
  selectedComputerId: 'local',
  loading: false,
  loaded: false,
  defaultProviderId: null,
  defaultAccountId: null,
  backupProviderId: null,
  backupAccountId: null,
  autoCostPreference: 'balanced',
  defaultModels: {},
  backupModels: {},
  backupModelsByAccountId: {},
  busyAccountIds: {},
  testResultsByAccountId: {},
  signInResultsByAccountId: {},
  bannerDismissed: false,

  setSelectedComputer: (computerId) => {
    set({ selectedComputerId: computerId || 'local' });
  },

  hydrateProviders: async () => {
    if (get().loading) return;
    const gen = ++refreshGeneration;
    const scan = ++activeScan;
    const startingAccounts = get().accounts;
    const initial = get();
    const computerId = initial.selectedComputerId || 'local';
    set({ loading: true });
    try {
      const [
        savedDefaultAccount,
        savedDefaultProvider,
        savedBackupAccount,
        savedBackupProvider,
        savedAutoCostPref,
        capabilities,
        accounts,
        ...allLegacyModels
      ] = await Promise.all([
        getSetting('default_provider_account_id'),
        getSetting('default_provider'),
        getSetting('backup_provider_account_id'),
        getSetting('backup_provider'),
        getSetting('auto_cost_preference'),
        apiListProviderCapabilities(),
        apiDetectProviderAccounts(computerId),
        ...PROVIDER_IDS.map((pid) => getSetting(`default_model:${pid}`)),
        ...PROVIDER_IDS.map((pid) => getSetting(`backup_model:${pid}`)),
      ]);

      const accountBackupModelEntries = await Promise.all(
        accounts.map(async (acct) => {
          const val = (await getSetting(`backup_model_account:${acct.id}`))?.trim() ?? '';
          return [acct.id, val] as const;
        }),
      );

      if (gen !== refreshGeneration || get().accounts !== startingAccounts) {
        if (scan === activeScan) set({ loading: false });
        return;
      }

      const defaultModels: Partial<Record<CliProviderId, string>> = {};
      const backupModels: Partial<Record<CliProviderId, string>> = {};
      PROVIDER_IDS.forEach((pid, idx) => {
        const val = allLegacyModels[idx]?.trim();
        if (val) defaultModels[pid] = val;
        const bVal = allLegacyModels[PROVIDER_IDS.length + idx]?.trim();
        if (bVal) backupModels[pid] = bVal;
      });
      // Sync system-account defaultModel into defaultModels map
      for (const acct of accounts) {
        if (acct.profileKind === 'system' && acct.defaultModel?.trim()) {
          defaultModels[acct.providerId] = acct.defaultModel.trim();
        }
      }

      const backupModelsByAccountId: Record<string, string> = {};
      for (const [aid, val] of accountBackupModelEntries) {
        if (val) backupModelsByAccountId[aid] = val;
      }
      for (const pid of PROVIDER_IDS) {
        const legacyVal = backupModels[pid];
        if (legacyVal && !backupModelsByAccountId[sysAccountId(pid)]) {
          backupModelsByAccountId[sysAccountId(pid)] = legacyVal;
        }
      }

      const providers = deriveLegacyProviders(accounts);
      const readyFirstAcct = accounts.find((a) => a.enabled && a.ready) ?? null;

      let defaultAccountId: string | null = null;
      if (savedDefaultAccount && accounts.some((a) => a.id === savedDefaultAccount)) {
        defaultAccountId = savedDefaultAccount;
      } else if (
        isValidProviderId(savedDefaultProvider) &&
        accounts.some((a) => a.id === sysAccountId(savedDefaultProvider))
      ) {
        defaultAccountId = sysAccountId(savedDefaultProvider);
      } else {
        defaultAccountId = readyFirstAcct?.id ?? null;
      }

      const defaultAcctObj = defaultAccountId
        ? accounts.find((a) => a.id === defaultAccountId)
        : undefined;
      const defaultProviderId: CliProviderId | null =
        defaultAcctObj?.providerId ??
        (isValidProviderId(savedDefaultProvider)
          ? savedDefaultProvider
          : (readyFirstAcct?.providerId ?? null));

      let backupAccountId: string | null = null;
      if (savedBackupAccount) {
        const candidate = accounts.find((a) => a.id === savedBackupAccount && a.enabled);
        if (candidate) backupAccountId = candidate.id;
      } else if (isValidProviderId(savedBackupProvider)) {
        const candidate = accounts.find(
          (a) => a.id === sysAccountId(savedBackupProvider) && a.enabled,
        );
        if (candidate) backupAccountId = candidate.id;
      }
      const backupAcctObj = backupAccountId
        ? accounts.find((a) => a.id === backupAccountId)
        : undefined;
      const backupProviderId: CliProviderId | null = backupAcctObj?.providerId ?? null;
      const cleanPref = savedAutoCostPref?.trim().toLowerCase();
      const autoCostPreference: AutoCostPreference =
        cleanPref === 'save_cost'
          ? 'save_cost'
          : cleanPref === 'best_quality'
            ? 'best_quality'
            : 'balanced';

      set((state) => ({
        providers,
        accounts,
        capabilities,
        autoCostPreference:
          initial.autoCostPreference === state.autoCostPreference
            ? autoCostPreference
            : state.autoCostPreference,
        defaultProviderId:
          initial.defaultProviderId === state.defaultProviderId
            ? defaultProviderId
            : state.defaultProviderId,
        defaultAccountId:
          initial.defaultAccountId === state.defaultAccountId
            ? defaultAccountId
            : state.defaultAccountId,
        backupProviderId:
          initial.backupProviderId === state.backupProviderId
            ? backupProviderId
            : state.backupProviderId,
        backupAccountId:
          initial.backupAccountId === state.backupAccountId
            ? backupAccountId
            : state.backupAccountId,
        defaultModels:
          initial.defaultModels === state.defaultModels ? defaultModels : state.defaultModels,
        backupModels:
          initial.backupModels === state.backupModels ? backupModels : state.backupModels,
        backupModelsByAccountId,
        loading: false,
        loaded: true,
      }));
    } catch {
      if (scan === activeScan) {
        set({ loading: false, loaded: true });
      }
    }
  },

  recheckAccounts: async () => {
    if (get().loading) return get().accounts;
    const gen = ++refreshGeneration;
    const scan = ++activeScan;
    const startingAccounts = get().accounts;
    const computerId = get().selectedComputerId || 'local';
    set({ loading: true });
    try {
      const [capabilities, accounts] = await Promise.all([
        get().capabilities.length > 0
          ? Promise.resolve(get().capabilities)
          : apiListProviderCapabilities(),
        apiDetectProviderAccounts(computerId),
      ]);
      if (gen !== refreshGeneration || get().accounts !== startingAccounts) {
        if (scan === activeScan) set({ loading: false });
        return get().accounts;
      }
      const providers = deriveLegacyProviders(accounts);
      set((state) => {
        const currentDefaultAcct = state.defaultAccountId;
        const stillExists =
          currentDefaultAcct !== null && accounts.some((a) => a.id === currentDefaultAcct);
        const fallbackAcct = accounts.find((a) => a.enabled && a.ready) ?? null;
        const nextDefaultAccountId = stillExists
          ? currentDefaultAcct
          : (fallbackAcct?.id ?? null);
        const nextDefaultProviderId =
          accounts.find((a) => a.id === nextDefaultAccountId)?.providerId ?? null;
        const backupStillValid =
          state.backupAccountId !== null &&
          accounts.some((a) => a.id === state.backupAccountId && a.enabled);
        const nextBackupAccountId = backupStillValid ? state.backupAccountId : null;
        const nextBackupProviderId =
          accounts.find((a) => a.id === nextBackupAccountId)?.providerId ?? null;
        return {
          providers,
          accounts,
          capabilities,
          defaultAccountId: nextDefaultAccountId,
          defaultProviderId: nextDefaultProviderId,
          backupAccountId: nextBackupAccountId,
          backupProviderId: nextBackupProviderId,
          loading: false,
          loaded: true,
        };
      });
      return accounts;
    } catch (err) {
      if (scan === activeScan) {
        set({ loading: false, loaded: true });
      }
      throw err;
    }
  },

  recheckProviders: async () => {
    await get().recheckAccounts();
    return get().providers;
  },

  createAccount: async (input) => {
    refreshGeneration += 1;
    const created = await apiCreateProviderAccount({
      ...input,
      computerId: input.computerId ?? get().selectedComputerId,
    });
    set((state) => {
      const accounts = [...state.accounts, created];
      return {
        accounts,
        providers: deriveLegacyProviders(accounts),
      };
    });
    return created;
  },

  updateAccount: async (input) => {
    if (get().busyAccountIds[input.id]) {
      throw new Error('This account is already being updated.');
    }
    refreshGeneration += 1;
    bumpAccountGeneration(input.id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [input.id]: true },
    }));
    try {
      const updated = await apiUpdateProviderAccount(input);
      set((state) => {
        const accounts = state.accounts.map((a) => (a.id === updated.id ? updated : a));
        const nextDefaultModels = { ...state.defaultModels };
        if (updated.profileKind === 'system') {
          if (updated.defaultModel?.trim()) {
            nextDefaultModels[updated.providerId] = updated.defaultModel.trim();
          } else {
            delete nextDefaultModels[updated.providerId];
          }
        }
        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
          defaultModels: nextDefaultModels,
        };
      });
      return updated;
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[input.id];
        return { busyAccountIds: next };
      });
    }
  },

  setAccountEnabled: async (id, enabled) => {
    if (get().busyAccountIds[id]) {
      throw new Error('This account is already being updated.');
    }
    refreshGeneration += 1;
    bumpAccountGeneration(id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [id]: true },
    }));
    try {
      const updated = await apiSetProviderAccountEnabled(id, enabled);
      set((state) => {
        const accounts = state.accounts.map((a) => (a.id === updated.id ? updated : a));
        const clearBackup = !enabled && state.backupAccountId === id;
        const nextTests = { ...state.testResultsByAccountId };
        const nextSignIns = { ...state.signInResultsByAccountId };
        if (!enabled) {
          delete nextTests[id];
          delete nextSignIns[id];
        }
        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
          testResultsByAccountId: nextTests,
          signInResultsByAccountId: nextSignIns,
          ...(clearBackup ? { backupAccountId: null, backupProviderId: null } : {}),
        };
      });
      return updated;
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[id];
        return { busyAccountIds: next };
      });
    }
  },

  deleteAccount: async (id, removeProfileData = true) => {
    if (get().busyAccountIds[id]) {
      throw new Error('This account is currently busy.');
    }
    refreshGeneration += 1;
    bumpAccountGeneration(id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [id]: true },
    }));
    try {
      await apiDeleteProviderAccount(id, removeProfileData);
      useMinionsStore.setState((mState) => {
        let changed = false;
        const nextMinions = mState.minions.map((m) => {
          const clearPrimary = m.providerAccountId === id;
          const clearBackup = m.backupProviderAccountId === id;
          if (!clearPrimary && !clearBackup) return m;
          changed = true;
          return {
            ...m,
            ...(clearPrimary
              ? { providerAccountId: null, providerId: null, modelId: null, reasoningEffort: null }
              : {}),
            ...(clearBackup
              ? { backupProviderAccountId: null, backupProviderId: null, backupModelId: null }
              : {}),
          };
        });
        return changed ? { minions: nextMinions } : {};
      });
      set((state) => {
        const removed = state.accounts.find((a) => a.id === id);
        const accounts = state.accounts.filter((a) => a.id !== id);
        const nextTests = { ...state.testResultsByAccountId };
        const nextSignIns = { ...state.signInResultsByAccountId };
        const nextBackupModels = { ...state.backupModelsByAccountId };
        delete nextTests[id];
        delete nextSignIns[id];
        delete nextBackupModels[id];

        let nextDefaultAccountId = state.defaultAccountId;
        if (nextDefaultAccountId === id) {
          const sameSys = removed
            ? accounts.find((a) => a.id === sysAccountId(removed.providerId) && a.enabled)
            : undefined;
          const fallback = sameSys ?? accounts.find((a) => a.enabled && a.ready) ?? accounts.find((a) => a.enabled);
          nextDefaultAccountId = fallback?.id ?? null;
        }
        const nextDefaultProviderId =
          accounts.find((a) => a.id === nextDefaultAccountId)?.providerId ?? null;
        const nextBackupAccountId = state.backupAccountId === id ? null : state.backupAccountId;
        const nextBackupProviderId =
          accounts.find((a) => a.id === nextBackupAccountId)?.providerId ?? null;

        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
          defaultAccountId: nextDefaultAccountId,
          defaultProviderId: nextDefaultProviderId,
          backupAccountId: nextBackupAccountId,
          backupProviderId: nextBackupProviderId,
          testResultsByAccountId: nextTests,
          signInResultsByAccountId: nextSignIns,
          backupModelsByAccountId: nextBackupModels,
        };
      });
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[id];
        return { busyAccountIds: next };
      });
    }
  },

  testAccount: async (id) => {
    if (get().busyAccountIds[id]) {
      throw new Error('This account is already being checked.');
    }
    const acctGen = bumpAccountGeneration(id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [id]: true },
    }));
    try {
      const result = await apiTestProviderAccount(id);
      set((state) => {
        // Ignore stale test results if the account was removed or mutated while checking.
        if (
          !state.accounts.some((a) => a.id === id) ||
          accountGenerationById.get(id) !== acctGen
        ) {
          return {};
        }
        const accounts = state.accounts.map((a) => (a.id === id ? result.status : a));
        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
          testResultsByAccountId: { ...state.testResultsByAccountId, [id]: result },
        };
      });
      return result;
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[id];
        return { busyAccountIds: next };
      });
    }
  },

  signInAccount: async (id) => {
    if (get().busyAccountIds[id]) {
      throw new Error('Sign-in is already running for this account.');
    }
    const acctGen = bumpAccountGeneration(id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [id]: true },
    }));
    try {
      const result = await apiStartAccountSignIn(id);
      set((state) => {
        if (
          !state.accounts.some((a) => a.id === id) ||
          accountGenerationById.get(id) !== acctGen
        ) {
          return {};
        }
        const accounts = state.accounts.map((a) => (a.id === id ? result.status : a));
        const nextTests = { ...state.testResultsByAccountId };
        if (result.completed) {
          delete nextTests[id];
        }
        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
          testResultsByAccountId: nextTests,
          signInResultsByAccountId: { ...state.signInResultsByAccountId, [id]: result },
        };
      });
      return result;
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[id];
        return { busyAccountIds: next };
      });
    }
  },

  cancelSignIn: async (id) => {
    await apiCancelAccountSignIn(id);
  },

  signOutAccount: async (id) => {
    if (get().busyAccountIds[id]) {
      throw new Error('This account is currently busy.');
    }
    refreshGeneration += 1;
    bumpAccountGeneration(id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [id]: true },
    }));
    try {
      const updated = await apiSignOutAccount(id);
      set((state) => {
        if (!state.accounts.some((a) => a.id === id)) return {};
        const accounts = state.accounts.map((a) => (a.id === id ? updated : a));
        const nextSignIns = { ...state.signInResultsByAccountId };
        const nextTests = { ...state.testResultsByAccountId };
        delete nextSignIns[id];
        delete nextTests[id];
        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
          signInResultsByAccountId: nextSignIns,
          testResultsByAccountId: nextTests,
        };
      });
      return updated;
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[id];
        return { busyAccountIds: next };
      });
    }
  },

  setDefaultAccount: async (accountId) => {
    refreshGeneration += 1;
    const saved = await apiSetDefaultProviderAccount(accountId);
    set({
      defaultAccountId: saved.id,
      defaultProviderId: saved.providerId,
    });
  },

  setBackupAccount: async (accountId, model) => {
    refreshGeneration += 1;
    const existingModel =
      accountId && model === undefined ? (get().backupModelsByAccountId[accountId] ?? null) : (model ?? null);
    const saved = await apiSetBackupProviderAccount(accountId, existingModel);
    set((state) => {
      const nextByAcct = { ...state.backupModelsByAccountId };
      const nextLegacy = { ...state.backupModels };
      if (saved) {
        const clean = existingModel?.trim() ?? '';
        if (clean) nextByAcct[saved.id] = clean;
        else delete nextByAcct[saved.id];
        if (saved.profileKind === 'system') {
          if (clean) nextLegacy[saved.providerId] = clean;
          else delete nextLegacy[saved.providerId];
        }
      }
      return {
        backupAccountId: saved?.id ?? null,
        backupProviderId: saved?.providerId ?? null,
        backupModelsByAccountId: nextByAcct,
        backupModels: nextLegacy,
      };
    });
  },

  setDefaultProvider: async (id) => {
    refreshGeneration += 1;
    const acctId = sysAccountId(id);
    if (get().accounts.some((a) => a.id === acctId)) {
      await apiSetDefaultProviderAccount(acctId);
      set({ defaultProviderId: id, defaultAccountId: acctId });
    } else {
      await setSettingsStrictAtomic([
        ['default_provider', id],
        ['default_provider_account_id', acctId],
      ]);
      set({ defaultProviderId: id, defaultAccountId: acctId });
    }
  },

  setBackupProvider: async (id) => {
    refreshGeneration += 1;
    if (!id) {
      await apiSetBackupProviderAccount(null, null);
      set({ backupProviderId: null, backupAccountId: null });
      return;
    }
    const acctId = sysAccountId(id);
    const existingModel = get().backupModels[id] ?? get().backupModelsByAccountId[acctId] ?? null;
    if (get().accounts.some((a) => a.id === acctId)) {
      await apiSetBackupProviderAccount(acctId, existingModel);
    } else {
      await setSettingsStrictAtomic([
        ['backup_provider', id],
        ['backup_provider_account_id', acctId],
      ]);
    }
    set({ backupProviderId: id, backupAccountId: acctId });
  },

  setDefaultModel: async (providerId, model) => {
    refreshGeneration += 1;
    const clean = model?.trim() ?? '';
    const sysAcct = get().accounts.find((a) => a.id === sysAccountId(providerId));
    if (sysAcct) {
      // updateProviderAccount atomically persists both provider_accounts.default_model and
      // the legacy default_model:<provider> setting (rolling back on error); propagate failures.
      const updated = await apiUpdateProviderAccount({
        id: sysAcct.id,
        name: sysAcct.name,
        defaultModel: clean || null,
        binaryOverride: sysAcct.binaryOverride,
      });
      set((state) => {
        const next = { ...state.defaultModels };
        if (clean) next[providerId] = clean;
        else delete next[providerId];
        return {
          accounts: state.accounts.map((a) => (a.id === updated.id ? updated : a)),
          defaultModels: next,
        };
      });
      return;
    }
    await setSettingStrict(`default_model:${providerId}`, clean);
    set((state) => {
      const next = { ...state.defaultModels };
      if (clean) next[providerId] = clean;
      else delete next[providerId];
      return { defaultModels: next };
    });
  },

  setBackupModel: async (providerId, model) => {
    refreshGeneration += 1;
    const clean = model?.trim() ?? '';
    const acctId = sysAccountId(providerId);
    await setSettingsStrictAtomic([
      [`backup_model:${providerId}`, clean],
      [`backup_model_account:${acctId}`, clean],
    ]);
    set((state) => {
      const next = { ...state.backupModels };
      const nextByAcct = { ...state.backupModelsByAccountId };
      if (clean) {
        next[providerId] = clean;
        nextByAcct[acctId] = clean;
      } else {
        delete next[providerId];
        delete nextByAcct[acctId];
      }
      return { backupModels: next, backupModelsByAccountId: nextByAcct };
    });
  },

  setAccountAutoEligible: async (id, autoEligible) => {
    refreshGeneration += 1;
    bumpAccountGeneration(id);
    set((state) => ({
      busyAccountIds: { ...state.busyAccountIds, [id]: true },
    }));
    try {
      const updated = await apiSetProviderAccountAutoEligible(id, autoEligible);
      set((state) => {
        const accounts = state.accounts.map((a) => (a.id === updated.id ? updated : a));
        return {
          accounts,
          providers: deriveLegacyProviders(accounts),
        };
      });
      return updated;
    } finally {
      set((state) => {
        const next = { ...state.busyAccountIds };
        delete next[id];
        return { busyAccountIds: next };
      });
    }
  },

  setAutoCostPreference: async (pref) => {
    refreshGeneration += 1;
    await setSettingStrict('auto_cost_preference', pref);
    set({ autoCostPreference: pref });
  },

  dismissBanner: () => {
    set({ bannerDismissed: true });
  },

  reset: () => {
    activeScan += 1;
    refreshGeneration += 1;
    accountGenerationById.clear();
    set({
      providers: [],
      accounts: [],
      capabilities: [],
      selectedComputerId: 'local',
      loading: false,
      loaded: false,
      defaultProviderId: null,
      defaultAccountId: null,
      backupProviderId: null,
      backupAccountId: null,
      autoCostPreference: 'balanced',
      defaultModels: {},
      backupModels: {},
      backupModelsByAccountId: {},
      busyAccountIds: {},
      testResultsByAccountId: {},
      signInResultsByAccountId: {},
      bannerDismissed: false,
    });
  },
}));

export interface EffectiveAccountResolution {
  accountId: string | null;
  accountName: string;
  providerId: CliProviderId | null;
  providerName: string;
  modelId: string | null;
  ready: boolean;
  disabled: boolean;
  state: ProviderAccountState | 'unconfigured';
  statusNote: string;
}

export function resolveEffectiveAccount(
  minion: Pick<Minion, 'providerId' | 'providerAccountId' | 'modelId' | 'modelSelectionMode'>,
  accounts: ProviderAccountStatus[],
  defaultAccountId: string | null,
  providers: CliProviderStatus[],
  defaultProviderId: CliProviderId | null,
  defaultModels: Partial<Record<CliProviderId, string>>,
): EffectiveAccountResolution {
  if (minion.modelSelectionMode === 'auto') {
    const autoReady = accounts.find((a) => a.enabled && a.ready && a.autoEligible !== false);
    if (autoReady) {
      return {
        accountId: autoReady.id,
        accountName: 'Auto',
        providerId: autoReady.providerId,
        providerName: 'Auto',
        modelId: null,
        ready: true,
        disabled: false,
        state: 'ready',
        statusNote: 'Automatically picks the best eligible AI account and model for each task.',
      };
    }
    const anyExcluded = accounts.some((a) => a.enabled && a.ready && a.autoEligible === false);
    return {
      accountId: null,
      accountName: 'Auto',
      providerId: null,
      providerName: 'Auto',
      modelId: null,
      ready: false,
      disabled: false,
      state: 'unconfigured',
      statusNote: anyExcluded
        ? 'Allow at least one ready account for Auto in AI Providers.'
        : 'Connect an AI account in AI Providers to use Auto.',
    };
  }
  if (accounts.length > 0) {
    const explicitAccountId =
      minion.providerAccountId ??
      (minion.providerId ? sysAccountId(minion.providerId) : null);

    if (explicitAccountId) {
      const acct = accounts.find((a) => a.id === explicitAccountId);
      if (acct) {
        const modelId =
          minion.modelId ??
          acct.defaultModel ??
          (acct.profileKind === 'system' ? defaultModels[acct.providerId] ?? null : null);
        return {
          accountId: acct.id,
          accountName: acct.name,
          providerId: acct.providerId,
          providerName: acct.providerName,
          modelId,
          ready: acct.enabled && acct.ready,
          disabled: !acct.enabled,
          state: acct.state,
          statusNote: acct.statusNote,
        };
      }
      // Explicitly assigned account is unavailable: never silently fall back to an unintended provider.
      return {
        accountId: explicitAccountId,
        accountName: minion.providerId ? PROVIDER_LABELS[minion.providerId] : 'Unavailable account',
        providerId: minion.providerId ?? null,
        providerName: minion.providerId ? PROVIDER_LABELS[minion.providerId] : 'Unavailable account',
        modelId: minion.modelId ?? null,
        ready: false,
        disabled: false,
        state: 'needs_attention',
        statusNote: 'Assigned AI account is unavailable. Choose another account in Profile or AI Providers.',
      };
    }

    const fallbackAcct =
      (defaultAccountId ? accounts.find((a) => a.id === defaultAccountId) : undefined) ??
      (defaultProviderId
        ? accounts.find((a) => a.id === sysAccountId(defaultProviderId))
        : undefined) ??
      accounts.find((a) => a.enabled && a.ready) ??
      null;

    if (fallbackAcct) {
      const modelId =
        minion.modelId ??
        fallbackAcct.defaultModel ??
        (fallbackAcct.profileKind === 'system'
          ? defaultModels[fallbackAcct.providerId] ?? null
          : null);
      return {
        accountId: fallbackAcct.id,
        accountName: fallbackAcct.name,
        providerId: fallbackAcct.providerId,
        providerName: fallbackAcct.providerName,
        modelId,
        ready: fallbackAcct.enabled && fallbackAcct.ready,
        disabled: !fallbackAcct.enabled,
        state: fallbackAcct.state,
        statusNote: fallbackAcct.statusNote,
      };
    }

    return {
      accountId: null,
      accountName: 'Set up AI',
      providerId: null,
      providerName: 'Set up AI',
      modelId: null,
      ready: false,
      disabled: false,
      state: 'unconfigured',
      statusNote: 'Open AI Providers to connect an account.',
    };
  }

  // Fallback when only legacy provider summaries are populated (e.g. unit tests seeding `providers`).
  const chosenId =
    minion.providerId ??
    defaultProviderId ??
    providers.find((p) => p.ready)?.id ??
    null;

  if (!chosenId) {
    return {
      accountId: null,
      accountName: 'Set up AI',
      providerId: null,
      providerName: 'Set up AI',
      modelId: null,
      ready: false,
      disabled: false,
      state: 'unconfigured',
      statusNote: 'Open AI Providers to connect an AI tool.',
    };
  }

  const status = providers.find((p) => p.id === chosenId);
  const modelId = minion.modelId ?? defaultModels[chosenId] ?? null;
  const ready = status?.ready ?? false;
  return {
    accountId: sysAccountId(chosenId),
    accountName: status?.name ?? PROVIDER_LABELS[chosenId],
    providerId: chosenId,
    providerName: status?.name ?? PROVIDER_LABELS[chosenId],
    modelId,
    ready,
    disabled: false,
    state: ready ? 'ready' : status?.installed ? 'needs_sign_in' : 'not_installed',
    statusNote: status?.statusNote ?? '',
  };
}

export function resolveEffectiveProvider(
  minion: Pick<Minion, 'providerId' | 'providerAccountId' | 'modelId' | 'modelSelectionMode'>,
  providers: CliProviderStatus[],
  defaultProviderId: CliProviderId | null,
  defaultModels: Partial<Record<CliProviderId, string>>,
  accounts: ProviderAccountStatus[] = [],
  defaultAccountId: string | null = null,
): {
  providerId: CliProviderId | null;
  providerName: string;
  accountId: string | null;
  accountName: string;
  modelId: string | null;
  ready: boolean;
  disabled: boolean;
  state: ProviderAccountState | 'unconfigured';
} {
  const res = resolveEffectiveAccount(
    minion,
    accounts,
    defaultAccountId,
    providers,
    defaultProviderId,
    defaultModels,
  );
  return {
    providerId: res.providerId,
    providerName: res.accountName,
    accountId: res.accountId,
    accountName: res.accountName,
    modelId: res.modelId,
    ready: res.ready,
    disabled: res.disabled,
    state: res.state,
  };
}
