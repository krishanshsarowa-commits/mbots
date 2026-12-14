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
import { useBotActivityStore } from './botActivityStore';

interface AppsState {
  starterApps: StarterAppCatalogItem[];
  composioStatus: ComposioConfigStatus;
  apps: ConnectedApp[];
  permissionsByMinionId: Record<string, Record<string, 'read_only' | 'ask_to_act'>>;
  approvalsByThreadId: Record<string, ActionApproval[]>;
  approvalsByChannelId: Record<string, ActionApproval[]>;
  briefingApprovals: ActionApproval[];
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

// Decisions, events, and history reads can arrive in any order.
export function approvalProgress(card: ActionApproval): number {
  return card.status === 'pending'
    ? 0
    : card.status === 'approved'
      ? 1
      : card.status === 'running'
        ? 2
        : 3;
}

function shouldReplaceApproval(existing: ActionApproval | undefined, incoming: ActionApproval): boolean {
  if (!existing) return true;
  const curP = approvalProgress(existing);
  const nextP = approvalProgress(incoming);
  if (curP > nextP) return false;
  // Once an approval reaches a terminal outcome (completed / declined / cancelled / error),
  // ignore a conflicting terminal transition from a late or out-of-order event.
  if (curP === 3 && nextP === 3 && existing.status !== incoming.status) {
    return false;
  }
  return true;
}

function mergeHistory(history: ActionApproval[], live: ActionApproval[]): ActionApproval[] {
  const cards = new Map(history.map((card) => [card.id, card]));
  for (const card of live) {
    const existing = cards.get(card.id);
    // Keep the live card on ties, including conflicting terminal snapshots.
    if (!existing || approvalProgress(card) >= approvalProgress(existing)) {
      cards.set(card.id, card);
    }
  }
  return [...cards.values()];
}

function removeResolved(pending: ActionApproval[], history: ActionApproval[]): ActionApproval[] {
  if (!pending.length) return pending;
  const resolved = new Set(history.filter((card) => card.status !== 'pending').map((card) => card.id));
  return resolved.size ? pending.filter((card) => !resolved.has(card.id)) : pending;
}

function isApprovalPending(status: ActionApproval['status']): boolean {
  return status === 'pending';
}

export function findApprovalInState(
  state: Pick<
    AppsState,
    'approvalsByThreadId' | 'approvalsByChannelId' | 'briefingApprovals' | 'pendingApprovals'
  >,
  approvalId: string,
  hint?: Pick<ActionApproval, 'threadId' | 'channelId'>,
): ActionApproval | undefined {
  let best: ActionApproval | undefined;
  const consider = (card: ActionApproval | undefined) => {
    if (!card) return;
    if (!best || approvalProgress(card) > approvalProgress(best)) {
      best = card;
    }
  };

  if (hint?.threadId) {
    consider(state.approvalsByThreadId[hint.threadId]?.find((a) => a.id === approvalId));
  }
  if (hint?.channelId) {
    consider(state.approvalsByChannelId[hint.channelId]?.find((a) => a.id === approvalId));
  }
  consider(state.briefingApprovals.find((a) => a.id === approvalId));
  consider(state.pendingApprovals.find((a) => a.id === approvalId));

  if (!best) {
    for (const list of Object.values(state.approvalsByThreadId)) {
      const match = list.find((a) => a.id === approvalId);
      if (match) consider(match);
    }
    for (const list of Object.values(state.approvalsByChannelId)) {
      const match = list.find((a) => a.id === approvalId);
      if (match) consider(match);
    }
  }
  return best;
}

function currentCard(state: AppsState, card: ActionApproval): ActionApproval | undefined {
  return findApprovalInState(state, card.id, card);
}

const inFlightDecisions = new Map<string, Promise<ActionApproval>>();

const initialState = {
  starterApps: [] as StarterAppCatalogItem[],
  composioStatus: { configured: false, maskedKey: null } as ComposioConfigStatus,
  apps: [] as ConnectedApp[],
  permissionsByMinionId: {} as Record<string, Record<string, 'read_only' | 'ask_to_act'>>,
  approvalsByThreadId: {} as Record<string, ActionApproval[]>,
  approvalsByChannelId: {} as Record<string, ActionApproval[]>,
  briefingApprovals: [] as ActionApproval[],
  pendingApprovals: [] as ActionApproval[],
  loaded: false,
};

export const useAppsStore = create<AppsState>((set, get) => ({
  ...initialState,

  loadApps: async () => {
    const [starterApps, composioStatus, apps, perms, pendingApprovals] = await Promise.all([
      listStarterApps(),
      getComposioStatus(),
      listConnectedApps(),
      listAllMinionAppPermissions(),
      listPendingApprovals(),
    ]);
    set((state) => ({
      starterApps,
      composioStatus,
      apps,
      permissionsByMinionId: indexPermissions(perms),
      pendingApprovals: mergeHistory(pendingApprovals, state.pendingApprovals).filter((card) => {
        const known = currentCard(state, card) ?? card;
        return isApprovalPending(known.status);
      }),
      loaded: true,
    }));
    useBotActivityStore.getState().syncPendingApprovals(get().pendingApprovals);
  },

  saveComposioKey: async (apiKey) => {
    const status = await setComposioApiKey(apiKey);
    set({ composioStatus: status, apps: await listConnectedApps() });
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
      pendingApprovals: removeResolved(state.pendingApprovals, cards),
      approvalsByThreadId: {
        ...state.approvalsByThreadId,
        [threadId]: mergeHistory(cards, state.approvalsByThreadId[threadId] ?? []),
      },
    }));
    useBotActivityStore.getState().syncPendingApprovals(get().pendingApprovals);
    return cards;
  },

  loadChannelApprovals: async (channelId) => {
    const cards = await listChannelApprovals(channelId);
    set((state) => ({
      pendingApprovals: removeResolved(state.pendingApprovals, cards),
      approvalsByChannelId: {
        ...state.approvalsByChannelId,
        [channelId]: mergeHistory(cards, state.approvalsByChannelId[channelId] ?? []),
      },
    }));
    useBotActivityStore.getState().syncPendingApprovals(get().pendingApprovals);
    return cards;
  },

  decideApproval: async (approvalId, approved, note) => {
    const existingInFlight = inFlightDecisions.get(approvalId);
    if (existingInFlight) {
      return existingInFlight;
    }

    const known = findApprovalInState(get(), approvalId);
    if (known && !isApprovalPending(known.status)) {
      return known;
    }

    const request: Promise<ActionApproval> = (async () => {
      const updated = await decideActionApproval(approvalId, approved, note);
      get().applyApprovalEvent({ kind: 'updated', approval: updated });
      return findApprovalInState(get(), approvalId, updated) ?? updated;
    })();

    inFlightDecisions.set(approvalId, request);
    try {
      return await request;
    } finally {
      if (inFlightDecisions.get(approvalId) === request) {
        inFlightDecisions.delete(approvalId);
      }
    }
  },

  applyApprovalEvent: (event) => {
    const card = event.approval;
    let accepted = false;
    set((state) => {
      const current = currentCard(state, card);
      if (!shouldReplaceApproval(current, card)) return state;
      accepted = true;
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
        briefingApprovals:
          !card.channelId && !card.threadId
            ? upsertApproval(state.briefingApprovals, card).slice(-100)
            : state.briefingApprovals,
        approvalsByThreadId: nextByThread,
        approvalsByChannelId: nextByChannel,
        pendingApprovals: nextPending,
      };
    });
    if (accepted) {
      useBotActivityStore.getState().onApprovalEvent(card);
    }
  },

  reset: () => {
    inFlightDecisions.clear();
    useBotActivityStore.getState().reset();
    set({ ...initialState });
  },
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
