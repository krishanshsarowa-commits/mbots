import { create } from 'zustand';
import {
  connectComposioApp,
  decideActionApproval,
  deleteConnectedApp,
  getComposioStatus,
  listAllMinionAppPermissions,
  listChannelApprovals,
  listConnectedApps,
  listPendingApprovals,
  listStarterApps,
  listThreadApprovals,
  saveDirectMcpApp,
  setComposioApiKey,
  setMinionAppPermission,
  subscribeActionApprovalEvents,
  testConnectedApp,
  type ActionApproval,
  type ActionApprovalEvent,
  type AppAccessMode,
  type ComposioConfigStatus,
  type ConnectComposioAppInput,
  type ConnectComposioAppResult,
  type ConnectedApp,
  type DirectMcpAppInput,
  type MinionAppPermission,
  type StarterAppCatalogItem,
} from '../lib/api';

interface AppsState {
  starterApps: StarterAppCatalogItem[];
  composioStatus: ComposioConfigStatus;
  apps: ConnectedApp[];
  permissionsByMinionId: Record<string, Record<string, 'read_only' | 'ask_to_act'>>;
  approvalsByThreadId: Record<string, ActionApproval[]>;
  approvalsByChannelId: Record<string, ActionApproval[]>;
  pendingApprovals: ActionApproval[];
  loaded: boolean;

  loadApps: () => Promise<void>;
  saveComposioKey: (apiKey: string) => Promise<ComposioConfigStatus>;
  connectComposio: (input: ConnectComposioAppInput) => Promise<ConnectComposioAppResult>;
  saveDirectMcp: (input: DirectMcpAppInput) => Promise<ConnectedApp>;
  testApp: (appId: string) => Promise<ConnectedApp>;
  removeApp: (appId: string) => Promise<void>;
  setMinionAppAccess: (
    minionId: string,
    appId: string,
    mode: AppAccessMode,
  ) => Promise<void>;
  loadThreadApprovals: (threadId: string) => Promise<ActionApproval[]>;
  loadChannelApprovals: (channelId: string) => Promise<ActionApproval[]>;
  decideApproval: (
    approvalId: string,
    approved: boolean,
    note?: string | null,
  ) => Promise<ActionApproval>;
  applyApprovalEvent: (event: ActionApprovalEvent) => void;
  reset: () => void;
}

function indexPermissions(
  list: MinionAppPermission[],
): Record<string, Record<string, 'read_only' | 'ask_to_act'>> {
  const out: Record<string, Record<string, 'read_only' | 'ask_to_act'>> = {};
  for (const item of list) {
    const map = out[item.minionId] ?? (out[item.minionId] = {});
    map[item.appId] = item.accessMode;
  }
  return out;
}

function upsertApproval(list: ActionApproval[], card: ActionApproval): ActionApproval[] {
  const idx = list.findIndex((item) => item.id === card.id);
  if (idx === -1) return [...list, card];
  return list.map((item, i) => (i === idx ? card : item));
}

function isApprovalPending(status: ActionApproval['status']): boolean {
  return status === 'pending' || status === 'approved' || status === 'running';
}

const initialState = {
  starterApps: [] as StarterAppCatalogItem[],
  composioStatus: { configured: false, maskedKey: null } as ComposioConfigStatus,
  apps: [] as ConnectedApp[],
  permissionsByMinionId: {} as Record<string, Record<string, 'read_only' | 'ask_to_act'>>,
  approvalsByThreadId: {} as Record<string, ActionApproval[]>,
  approvalsByChannelId: {} as Record<string, ActionApproval[]>,
  pendingApprovals: [] as ActionApproval[],
  loaded: false,
};

export const useAppsStore = create<AppsState>((set) => ({
  ...initialState,

  loadApps: async () => {
    const [starterApps, composioStatus, apps, perms, pendingApprovals] = await Promise.all([
      listStarterApps(),
      getComposioStatus(),
      listConnectedApps(),
      listAllMinionAppPermissions(),
      listPendingApprovals(),
    ]);
    set({
      starterApps,
      composioStatus,
      apps,
      permissionsByMinionId: indexPermissions(perms),
      pendingApprovals,
      loaded: true,
    });
  },

  saveComposioKey: async (apiKey) => {
    const status = await setComposioApiKey(apiKey);
    set({ composioStatus: status });
    return status;
  },

  connectComposio: async (input) => {
    const res = await connectComposioApp(input);
    set((state) => {
      const exists = state.apps.some((a) => a.id === res.app.id);
      return {
        apps: exists
          ? state.apps.map((a) => (a.id === res.app.id ? res.app : a))
          : [...state.apps, res.app],
      };
    });
    return res;
  },

  saveDirectMcp: async (input) => {
    const saved = await saveDirectMcpApp(input);
    set((state) => {
      const exists = state.apps.some((a) => a.id === saved.id);
      return {
        apps: exists
          ? state.apps.map((a) => (a.id === saved.id ? saved : a))
          : [...state.apps, saved],
      };
    });
    return saved;
  },

  testApp: async (appId) => {
    const updated = await testConnectedApp(appId);
    set((state) => ({
      apps: state.apps.map((a) => (a.id === appId ? updated : a)),
    }));
    return updated;
  },

  removeApp: async (appId) => {
    await deleteConnectedApp(appId);
    set((state) => {
      const nextPerms: Record<string, Record<string, 'read_only' | 'ask_to_act'>> = {};
      for (const [minionId, map] of Object.entries(state.permissionsByMinionId)) {
        const filtered: Record<string, 'read_only' | 'ask_to_act'> = {};
        for (const [aid, mode] of Object.entries(map)) {
          if (aid !== appId) filtered[aid] = mode;
        }
        if (Object.keys(filtered).length > 0) {
          nextPerms[minionId] = filtered;
        }
      }
      return {
        apps: state.apps.filter((a) => a.id !== appId),
        permissionsByMinionId: nextPerms,
      };
    });
  },

  setMinionAppAccess: async (minionId, appId, mode) => {
    const saved = await setMinionAppPermission(minionId, appId, mode);
    set((state) => {
      const current = { ...(state.permissionsByMinionId[minionId] ?? {}) };
      if (!saved) {
        delete current[appId];
      } else {
        current[appId] = saved.accessMode;
      }
      return {
        permissionsByMinionId: {
          ...state.permissionsByMinionId,
          [minionId]: current,
        },
      };
    });
  },

  loadThreadApprovals: async (threadId) => {
    const cards = await listThreadApprovals(threadId);
    set((state) => ({
      approvalsByThreadId: {
        ...state.approvalsByThreadId,
        [threadId]: cards,
      },
    }));
    return cards;
  },

  loadChannelApprovals: async (channelId) => {
    const cards = await listChannelApprovals(channelId);
    set((state) => ({
      approvalsByChannelId: {
        ...state.approvalsByChannelId,
        [channelId]: cards,
      },
    }));
    return cards;
  },

  decideApproval: async (approvalId, approved, note) => {
    const updated = await decideActionApproval(approvalId, approved, note);
    useAppsStore.getState().applyApprovalEvent({ kind: 'updated', approval: updated });
    return updated;
  },

  applyApprovalEvent: (event) => {
    const card = event.approval;
    set((state) => {
      const nextByThread = card.threadId
        ? {
            ...state.approvalsByThreadId,
            [card.threadId]: upsertApproval(
              state.approvalsByThreadId[card.threadId] ?? [],
              card,
            ),
          }
        : state.approvalsByThreadId;

      const nextByChannel = card.channelId
        ? {
            ...state.approvalsByChannelId,
            [card.channelId]: upsertApproval(
              state.approvalsByChannelId[card.channelId] ?? [],
              card,
            ),
          }
        : state.approvalsByChannelId;

      const nextPending = isApprovalPending(card.status)
        ? upsertApproval(state.pendingApprovals, card)
        : state.pendingApprovals.filter((a) => a.id !== card.id);

      return {
        approvalsByThreadId: nextByThread,
        approvalsByChannelId: nextByChannel,
        pendingApprovals: nextPending,
      };
    });
  },

  reset: () => set({ ...initialState }),
}));

let unlistenApprovals: (() => void) | null = null;
let approvalSubPromise: Promise<void> | null = null;

export async function ensureActionApprovalSubscription(): Promise<void> {
  if (unlistenApprovals) return;
  if (!approvalSubPromise) {
    approvalSubPromise = subscribeActionApprovalEvents((event) => {
      useAppsStore.getState().applyApprovalEvent(event);
    })
      .then((unsub) => {
        unlistenApprovals = unsub;
      })
      .finally(() => {
        approvalSubPromise = null;
      });
  }
  await approvalSubPromise;
}

export function teardownActionApprovalSubscription(): void {
  if (unlistenApprovals) {
    unlistenApprovals();
    unlistenApprovals = null;
  }
}
