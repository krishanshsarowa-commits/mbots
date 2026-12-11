import { create } from 'zustand';
import {
  createMinion as apiCreateMinion,
  getMinionInstructions as apiGetMinionInstructions,
  letGoMinion as apiLetGoMinion,
  listMinions as apiListMinions,
  setMinionInstructions as apiSetMinionInstructions,
  setMinionPinned as apiSetMinionPinned,
  updateMinion as apiUpdateMinion,
  type CreateMinionInput,
  type Minion,
  type MinionInstructions,
  type UpdateMinionInput,
} from '../lib/api';

export interface MinionsState {
  minions: Minion[];
  selectedMinionId: string | null;
  loaded: boolean;
  instructionsCache: Record<string, string>;
  loadMinions: () => Promise<Minion[]>;
  selectMinion: (id: string | null) => void;
  hireMinion: (input: CreateMinionInput) => Promise<Minion>;
  updateMinion: (input: UpdateMinionInput) => Promise<Minion>;
  setPinned: (id: string, pinned: boolean) => Promise<Minion>;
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

  setPinned: async (id, pinned) => {
    const updated = await apiSetMinionPinned(id, pinned);
    set((state) => ({
      minions: state.minions.map((m) => (m.id === updated.id ? updated : m)),
    }));
    return updated;
  },

  letGoMinion: async (id) => {
    await apiLetGoMinion(id);
    set((state) => {
      const remaining = state.minions.filter((m) => m.id !== id);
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
    set({
      minions: [],
      selectedMinionId: null,
      loaded: false,
      instructionsCache: {},
    });
  },
}));
