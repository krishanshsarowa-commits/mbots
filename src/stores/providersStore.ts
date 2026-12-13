import { create } from 'zustand';
import {
  detectCliProviders,
  type CliProviderId,
  type CliProviderStatus,
  type Minion,
} from '../lib/api';
import { getSetting, setSetting } from '../lib/tauri';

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

export interface ProvidersState {
  providers: CliProviderStatus[];
  loading: boolean;
  loaded: boolean;
  defaultProviderId: CliProviderId | null;
  backupProviderId: CliProviderId | null;
  defaultModels: Partial<Record<CliProviderId, string>>;
  backupModels: Partial<Record<CliProviderId, string>>;
  bannerDismissed: boolean;
  hydrateProviders: () => Promise<void>;
  recheckProviders: () => Promise<CliProviderStatus[]>;
  setDefaultProvider: (id: CliProviderId) => Promise<void>;
  setBackupProvider: (id: CliProviderId | null) => Promise<void>;
  setDefaultModel: (providerId: CliProviderId, model: string | null) => Promise<void>;
  setBackupModel: (providerId: CliProviderId, model: string | null) => Promise<void>;
  dismissBanner: () => void;
  reset: () => void;
}

export const useProvidersStore = create<ProvidersState>((set, get) => ({
  providers: [],
  loading: false,
  loaded: false,
  defaultProviderId: null,
  backupProviderId: null,
  defaultModels: {},
  backupModels: {},
  bannerDismissed: false,

  hydrateProviders: async () => {
    if (get().loading) return;
    const initial = get();
    set({ loading: true });
    try {
      const [savedDefault, savedBackup, ...allModels] = await Promise.all([
        getSetting('default_provider'),
        getSetting('backup_provider'),
        ...PROVIDER_IDS.map((pid) => getSetting(`default_model:${pid}`)),
        ...PROVIDER_IDS.map((pid) => getSetting(`backup_model:${pid}`)),
      ]);
      const defaultModels: Partial<Record<CliProviderId, string>> = {};
      const backupModels: Partial<Record<CliProviderId, string>> = {};
      PROVIDER_IDS.forEach((pid, idx) => {
        const val = allModels[idx]?.trim();
        if (val) defaultModels[pid] = val;
        const bVal = allModels[PROVIDER_IDS.length + idx]?.trim();
        if (bVal) backupModels[pid] = bVal;
      });

      const providers = await detectCliProviders();
      const readyFirst = providers.find((p) => p.ready)?.id ?? null;
      const defaultProviderId = isValidProviderId(savedDefault)
        ? savedDefault
        : readyFirst;
      const backupProviderId = isValidProviderId(savedBackup)
        ? savedBackup
        : null;

      // Detection may finish after the owner has already changed a setting.
      set((state) => ({
        providers,
        defaultProviderId: initial.defaultProviderId === state.defaultProviderId ? defaultProviderId : state.defaultProviderId,
        backupProviderId: initial.backupProviderId === state.backupProviderId ? backupProviderId : state.backupProviderId,
        defaultModels: initial.defaultModels === state.defaultModels ? defaultModels : state.defaultModels,
        backupModels: initial.backupModels === state.backupModels ? backupModels : state.backupModels,
        loading: false,
        loaded: true,
      }));
    } catch {
      set({ loading: false, loaded: true });
    }
  },

  recheckProviders: async () => {
    if (get().loading) return get().providers;
    set({ loading: true });
    try {
      const providers = await detectCliProviders();
      set((state) => {
        const currentDefault = state.defaultProviderId;
        const stillExists =
          currentDefault !== null && providers.some((p) => p.id === currentDefault);
        const nextDefault = stillExists
          ? currentDefault
          : (providers.find((p) => p.ready)?.id ?? null);
        return {
          providers,
          defaultProviderId: nextDefault,
          loading: false,
          loaded: true,
        };
      });
      return providers;
    } catch (err) {
      set({ loading: false, loaded: true });
      throw err;
    }
  },

  setDefaultProvider: async (id) => {
    await setSetting('default_provider', id);
    set({ defaultProviderId: id });
  },

  setBackupProvider: async (id) => {
    await setSetting('backup_provider', id ?? '');
    set({ backupProviderId: id });
  },

  setDefaultModel: async (providerId, model) => {
    const clean = model?.trim() ?? '';
    await setSetting(`default_model:${providerId}`, clean);
    set((state) => {
      const next = { ...state.defaultModels };
      if (clean) next[providerId] = clean;
      else delete next[providerId];
      return { defaultModels: next };
    });
  },

  setBackupModel: async (providerId, model) => {
    const clean = model?.trim() ?? '';
    await setSetting(`backup_model:${providerId}`, clean);
    set((state) => {
      const next = { ...state.backupModels };
      if (clean) next[providerId] = clean;
      else delete next[providerId];
      return { backupModels: next };
    });
  },

  dismissBanner: () => {
    set({ bannerDismissed: true });
  },

  reset: () => {
    set({
      providers: [],
      loading: false,
      loaded: false,
      defaultProviderId: null,
      backupProviderId: null,
      defaultModels: {},
      backupModels: {},
      bannerDismissed: false,
    });
  },
}));

export function resolveEffectiveProvider(
  minion: Pick<Minion, 'providerId' | 'modelId'>,
  providers: CliProviderStatus[],
  defaultProviderId: CliProviderId | null,
  defaultModels: Partial<Record<CliProviderId, string>>,
): {
  providerId: CliProviderId | null;
  providerName: string;
  modelId: string | null;
  ready: boolean;
} {
  const chosenId =
    minion.providerId ??
    defaultProviderId ??
    providers.find((p) => p.ready)?.id ??
    null;

  if (!chosenId) {
    return {
      providerId: null,
      providerName: 'Set up AI',
      modelId: null,
      ready: false,
    };
  }

  const status = providers.find((p) => p.id === chosenId);
  const modelId = minion.modelId ?? defaultModels[chosenId] ?? null;
  return {
    providerId: chosenId,
    providerName: status?.name ?? PROVIDER_LABELS[chosenId],
    modelId,
    ready: status?.ready ?? false,
  };
}
