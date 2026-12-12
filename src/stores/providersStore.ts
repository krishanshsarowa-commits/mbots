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
  defaultModels: Partial<Record<CliProviderId, string>>;
  bannerDismissed: boolean;
  hydrateProviders: () => Promise<void>;
  recheckProviders: () => Promise<CliProviderStatus[]>;
  setDefaultProvider: (id: CliProviderId) => Promise<void>;
  setDefaultModel: (providerId: CliProviderId, model: string | null) => Promise<void>;
  dismissBanner: () => void;
  reset: () => void;
}

export const useProvidersStore = create<ProvidersState>((set, get) => ({
  providers: [],
  loading: false,
  loaded: false,
  defaultProviderId: null,
  defaultModels: {},
  bannerDismissed: false,

  hydrateProviders: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const [savedDefault, ...savedModels] = await Promise.all([
        getSetting('default_provider'),
        ...PROVIDER_IDS.map((pid) => getSetting(`default_model:${pid}`)),
      ]);
      const defaultModels: Partial<Record<CliProviderId, string>> = {};
      PROVIDER_IDS.forEach((pid, idx) => {
        const val = savedModels[idx]?.trim();
        if (val) defaultModels[pid] = val;
      });

      const providers = await detectCliProviders();
      const readyFirst = providers.find((p) => p.ready)?.id ?? null;
      const defaultProviderId = isValidProviderId(savedDefault)
        ? savedDefault
        : readyFirst;

      set({
        providers,
        defaultProviderId,
        defaultModels,
        loading: false,
        loaded: true,
      });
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

  dismissBanner: () => {
    set({ bannerDismissed: true });
  },

  reset: () => {
    set({
      providers: [],
      loading: false,
      loaded: false,
      defaultProviderId: null,
      defaultModels: {},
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
