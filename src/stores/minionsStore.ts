import { create } from 'zustand';
import {
  autoOrganizeTeam as apiAutoOrganizeTeam,
  createMinion as apiCreateMinion,
  getMinionInstructions as apiGetMinionInstructions,
  letGoMinion as apiLetGoMinion,
  listMinions as apiListMinions,
  setMinionInstructions as apiSetMinionInstructions,
  setMinionAssignedComputer as apiSetMinionAssignedComputer,
  setMinionManager as apiSetMinionManager,
  setMinionPermission as apiSetMinionPermission,
  setMinionPinned as apiSetMinionPinned,
  setMinionProvider as apiSetMinionProvider,
  setMinionProviderAccount as apiSetMinionProviderAccount,
  setMinionBackupProvider as apiSetMinionBackupProvider,
  setMinionBackupProviderAccount as apiSetMinionBackupProviderAccount,
  updateMinion as apiUpdateMinion,
  type CliProviderId,
  type CreateMinionInput,
  type Minion,
  type MinionInstructions,
  type ModelSelectionMode,
  type PermissionLevel,
  type ReasoningEffort,
  type UpdateMinionInput,
} from '../lib/api';
import { useBotActivityStore } from './botActivityStore';

export interface MinionsState {
  minions: Minion[];
  selectedMinionId: string | null;
  loaded: boolean;
  instructionsCache: Record<string, string>;
  loadMinions: () => Promise<Minion[]>;
  selectMinion: (id: string | null) => void;
  hireMinion: (input: CreateMinionInput) => Promise<Minion>;
  updateMinion: (input: UpdateMinionInput) => Promise<Minion>;
  setPermission: (id: string, level: PermissionLevel) => Promise<Minion>;
  setAssignedComputer: (
    id: string,
    computerId: string | null,
    remoteAccountId?: string | null,
  ) => Promise<Minion>;
  setProvider: (
    id: string,
    providerId: CliProviderId | null,
    modelId: string | null,
  ) => Promise<Minion>;
  setProviderAccount: (
    id: string,
    accountId: string | null,
    modelId: string | null,
    reasoningEffort?: ReasoningEffort | null,
    selectionMode?: ModelSelectionMode,
  ) => Promise<Minion>;
  setBackupProvider: (
    id: string,
    backupProviderId: CliProviderId | null,
    backupModelId: string | null,
  ) => Promise<Minion>;
  setBackupProviderAccount: (
    id: string,
    backupAccountId: string | null,
    backupModelId: string | null,
  ) => Promise<Minion>;
  updateMinionPreview: (id: string, preview: string, timestamp: number) => void;
  setPinned: (id: string, pinned: boolean) => Promise<Minion>;
  setManager: (minionId: string, managerId: string | null) => Promise<Minion>;
  autoOrganizeTeam: () => Promise<Minion[]>;
  letGoMinion: (id: string) => Promise<void>;
  loadInstructions: (id: string) => Promise<MinionInstructions>;
  saveInstructions: (id: string, content: string) => Promise<void>;
  reset: () => void;
}

export const useMinionsStore = create<MinionsState>((set) => ({
  minions: [],
  selectedMinionId: null,
  loaded: false,
  instructionsCache: {},

  loadMinions: async () => {
    const minions = await apiListMinions();
    set((state) => {
      const stillExists =
        state.selectedMinionId !== null &&
        minions.some((m) => m.id === state.selectedMinionId);
      const nextSelected = stillExists
        ? state.selectedMinionId
        : (minions[0]?.id ?? null);
      return {
        minions,
        selectedMinionId: nextSelected,
        loaded: true,
      };
    });
    return minions;
  },

  selectMinion: (id) => {
    set({ selectedMinionId: id });
  },

  hireMinion: async (input) => {
    const created = await apiCreateMinion(input);
    set((state) => ({
      minions: [created, ...state.minions],
      selectedMinionId: created.id,
      loaded: true,
    }));
    return created;
  },

  updateMinion: async (input) => {
    const updated = await apiUpdateMinion(input);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  setPermission: async (id, level) => {
    const updated = await apiSetMinionPermission(id, level);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  setAssignedComputer: async (id, computerId, remoteAccountId = null) => {
    const updated = await apiSetMinionAssignedComputer(id, computerId, remoteAccountId);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  setProvider: async (id, providerId, modelId) => {
    const updated = await apiSetMinionProvider(id, providerId, modelId);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  setProviderAccount: async (
    id,
    accountId,
    modelId,
    reasoningEffort = null,
    selectionMode = 'fixed',
  ) => {
    const updated = await apiSetMinionProviderAccount(
      id,
      accountId,
      modelId,
      reasoningEffort,
      selectionMode,
    );
    set((state) => ({
      minions: state.minions.map((m) => (m.id === id && updated.id === id ? updated : m)),
    }));
    return updated;
  },

  setBackupProvider: async (id, backupProviderId, backupModelId) => {
    const updated = await apiSetMinionBackupProvider(id, backupProviderId, backupModelId);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  setBackupProviderAccount: async (id, backupAccountId, backupModelId) => {
    const updated = await apiSetMinionBackupProviderAccount(id, backupAccountId, backupModelId);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  updateMinionPreview: (id, preview, timestamp) => {
    set((state) => {
      const updated = state.minions.map((m) =>
        m.id === id
          ? {
              ...m,
              lastMessagePreview: preview,
              lastMessageAt: timestamp,
              updatedAt: timestamp,
            }
          : m,
      );
      updated.sort(
        (a, b) =>
          (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt),
      );
      return { minions: updated };
    });
  },

  setPinned: async (id, pinned) => {
    const updated = await apiSetMinionPinned(id, pinned);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  setManager: async (minionId, managerId) => {
    const updated = await apiSetMinionManager(minionId, managerId);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  autoOrganizeTeam: async () => {
    const updated = await apiAutoOrganizeTeam();
    set({ minions: updated, loaded: true });
    return updated;
  },

  letGoMinion: async (id) => {
    await apiLetGoMinion(id);
    useBotActivityStore.getState().clearMinion(id);
    set((state) => {
      const remaining = state.minions
        .filter((m) => m.id !== id)
        .map((m) => (m.managerId === id ? { ...m, managerId: null } : m));
      const nextCache = { ...state.instructionsCache };
      delete nextCache[id];
      const nextSelected =
        state.selectedMinionId === id
          ? (remaining[0]?.id ?? null)
          : state.selectedMinionId;
      return {
        minions: remaining,
        selectedMinionId: nextSelected,
        instructionsCache: nextCache,
      };
    });
  },

  loadInstructions: async (id) => {
    const result = await apiGetMinionInstructions(id);
    set((state) => ({
      instructionsCache: {
        ...state.instructionsCache,
        [id]: result.content,
      },
    }));
    return result;
  },

  saveInstructions: async (id, content) => {
    await apiSetMinionInstructions(id, content);
    set((state) => ({
      instructionsCache: {
        ...state.instructionsCache,
        [id]: content,
      },
    }));
  },

  reset: () => {
    useBotActivityStore.getState().reset();
    set({
      minions: [],
      selectedMinionId: null,
      loaded: false,
      instructionsCache: {},
    });
  },
}));
