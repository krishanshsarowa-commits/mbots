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
const inFlightTests = new Map<string, Promise<ConnectedApp>>();
const inFlightRemovals = new Map<string, Promise<void>>();
const inFlightConnects = new Map<string, Promise<ConnectComposioAppResult>>();
const permissionQueues = new Map<string, Promise<void>>();
const inFlightPermCounts = new Map<string, number>();

let storeResetVersion = 0;
let loadSeq = 0;
let mutationEpoch = 0;
let composioEpoch = 0;
const deletedAppEpoch = new Map<string, number>();
const appMutationEpoch = new Map<string, number>();
const permissionMutationEpoch = new Map<string, number>();

function permKey(minionId: string, appId: string): string {
  return `${minionId}:${appId}`;
}

function mergeLoadedApps(
  incoming: ConnectedApp[],
  current: ConnectedApp[],
  startEpoch: number,
): ConnectedApp[] {
  const currentById = new Map(current.map((a) => [a.id, a]));
  const result: ConnectedApp[] = [];
  const seen = new Set<string>();

  for (const app of incoming) {
    if ((deletedAppEpoch.get(app.id) ?? 0) > startEpoch) continue;
    const mutatedAfter = (appMutationEpoch.get(app.id) ?? 0) > startEpoch;
    const chosen = mutatedAfter ? currentById.get(app.id) : app;
    if (chosen) {
      result.push(chosen);
      seen.add(chosen.id);
    }
  }

  for (const app of current) {
    if (seen.has(app.id)) continue;
    if ((deletedAppEpoch.get(app.id) ?? 0) > startEpoch) continue;
    if ((appMutationEpoch.get(app.id) ?? 0) > startEpoch) {
      result.push(app);
    }
  }

  return result;
}

function mergeLoadedPermissions(
  incoming: MinionAppPermission[],
  current: Record<string, Record<string, 'read_only' | 'ask_to_act'>>,
  startEpoch: number,
): Record<string, Record<string, 'read_only' | 'ask_to_act'>> {
  const next = indexPermissions(
    incoming.filter((p) => (deletedAppEpoch.get(p.appId) ?? 0) <= startEpoch),
  );

  // Preserve confirmed values for any (minion, app) pair mutated or in-flight after load started.
  const protectedKeys = new Set<string>();
  for (const [key, ep] of permissionMutationEpoch.entries()) {
    if (ep > startEpoch) protectedKeys.add(key);
  }
  for (const key of inFlightPermCounts.keys()) {
    protectedKeys.add(key);
  }

  for (const key of protectedKeys) {
    const sep = key.indexOf(':');
    if (sep === -1) continue;
    const minionId = key.slice(0, sep);
    const appId = key.slice(sep + 1);
    if ((deletedAppEpoch.get(appId) ?? 0) > startEpoch) {
      if (next[minionId]) {
        delete next[minionId][appId];
        if (Object.keys(next[minionId]).length === 0) delete next[minionId];
      }
      continue;
    }
    const confirmed = current[minionId]?.[appId];
    if (confirmed) {
      const map = next[minionId] ?? (next[minionId] = {});
      map[appId] = confirmed;
    } else if (next[minionId]) {
      delete next[minionId][appId];
      if (Object.keys(next[minionId]).length === 0) delete next[minionId];
    }
  }

  return next;
}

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
    const myReset = storeResetVersion;
    const myLoadSeq = ++loadSeq;
    const startEpoch = mutationEpoch;
    const [starterApps, composioStatus, apps, perms, pendingApprovals] = await Promise.all([
      listStarterApps(),
      getComposioStatus(),
      listConnectedApps(),
      listAllMinionAppPermissions(),
      listPendingApprovals(),
    ]);
    if (myReset !== storeResetVersion || myLoadSeq !== loadSeq) return;
    set((state) => ({
      starterApps,
      composioStatus: composioEpoch > startEpoch ? state.composioStatus : composioStatus,
      apps: mergeLoadedApps(apps, state.apps, startEpoch),
      permissionsByMinionId: mergeLoadedPermissions(perms, state.permissionsByMinionId, startEpoch),
      pendingApprovals: mergeHistory(pendingApprovals, state.pendingApprovals).filter((card) => {
        const known = currentCard(state, card) ?? card;
        return isApprovalPending(known.status);
      }),
      loaded: true,
    }));
    useBotActivityStore.getState().syncPendingApprovals(get().pendingApprovals);
  },

  saveComposioKey: async (apiKey) => {
    const myReset = storeResetVersion;
    const startEpoch = ++mutationEpoch;
    const status = await setComposioApiKey(apiKey);
    const refreshed = await listConnectedApps();
    if (myReset !== storeResetVersion || composioEpoch > startEpoch) return status;
    const apps = mergeLoadedApps(refreshed, get().apps, startEpoch);
    composioEpoch = ++mutationEpoch;
    for (const app of apps) {
      if (app.kind === 'composio') appMutationEpoch.set(app.id, composioEpoch);
    }
    set({ composioStatus: status, apps });
    return status;
  },

  connectComposio: async (input) => {
    const dedupKey = input.toolkit.trim().toLowerCase();
    const existingInFlight = inFlightConnects.get(dedupKey);
    if (existingInFlight) return existingInFlight;

    const myReset = storeResetVersion;
    const request = (async () => {
      const res = await connectComposioApp(input);
      if (myReset !== storeResetVersion) return res;
      if (deletedAppEpoch.has(res.app.id)) throw new Error('This connection was removed.');
      appMutationEpoch.set(res.app.id, ++mutationEpoch);
      set((state) => {
        const exists = state.apps.some((a) => a.id === res.app.id);
        return {
          apps: exists
            ? state.apps.map((a) => (a.id === res.app.id ? res.app : a))
            : [...state.apps, res.app],
        };
      });
      return res;
    })();

    inFlightConnects.set(dedupKey, request);
    try {
      return await request;
    } finally {
      if (inFlightConnects.get(dedupKey) === request) {
        inFlightConnects.delete(dedupKey);
      }
    }
  },

  saveDirectMcp: async (input) => {
    const myReset = storeResetVersion;
    const saved = await saveDirectMcpApp(input);
    if (myReset !== storeResetVersion) return saved;
    if (deletedAppEpoch.has(saved.id)) throw new Error('This connection was removed.');
    appMutationEpoch.set(saved.id, ++mutationEpoch);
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
    const existingInFlight = inFlightTests.get(appId);
    if (existingInFlight) return existingInFlight;

    const myReset = storeResetVersion;
    const myEpoch = ++mutationEpoch;
    appMutationEpoch.set(appId, myEpoch);

    const request = (async () => {
      const updated = await testConnectedApp(appId);
      if (myReset !== storeResetVersion) return updated;
      if ((deletedAppEpoch.get(appId) ?? 0) > myEpoch) return updated;
      if ((appMutationEpoch.get(appId) ?? 0) > myEpoch) return updated;
      appMutationEpoch.set(appId, ++mutationEpoch);
      set((state) => {
        if (!state.apps.some((a) => a.id === appId)) return state;
        return {
          apps: state.apps.map((a) => (a.id === appId ? updated : a)),
        };
      });
      return updated;
    })();

    inFlightTests.set(appId, request);
    try {
      return await request;
    } finally {
      if (inFlightTests.get(appId) === request) {
        inFlightTests.delete(appId);
      }
    }
  },

  removeApp: async (appId) => {
    const existingInFlight = inFlightRemovals.get(appId);
    if (existingInFlight) return existingInFlight;

    const myReset = storeResetVersion;
    const request = (async () => {
      await deleteConnectedApp(appId);
      if (myReset !== storeResetVersion) return;
      const delEpoch = ++mutationEpoch;
      deletedAppEpoch.set(appId, delEpoch);
      appMutationEpoch.set(appId, delEpoch);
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
    })();

    inFlightRemovals.set(appId, request);
    try {
      return await request;
    } finally {
      if (inFlightRemovals.get(appId) === request) {
        inFlightRemovals.delete(appId);
      }
    }
  },

  setMinionAppAccess: async (minionId, appId, mode) => {
    const key = permKey(minionId, appId);
    const myReset = storeResetVersion;
    const prev = permissionQueues.get(key) ?? Promise.resolve();
    inFlightPermCounts.set(key, (inFlightPermCounts.get(key) ?? 0) + 1);

    const task = prev
      .catch(() => {})
      .then(async () => {
        if (myReset !== storeResetVersion) return;
        if (deletedAppEpoch.has(appId)) throw new Error('This connection was removed.');
        const saved = await setMinionAppPermission(minionId, appId, mode);
        if (myReset !== storeResetVersion) return;
        if (deletedAppEpoch.has(appId)) throw new Error('This connection was removed.');
        // A refresh that began during this save can still carry the previous grant.
        permissionMutationEpoch.set(key, ++mutationEpoch);
        set((state) => {
          const current = { ...(state.permissionsByMinionId[minionId] ?? {}) };
          if (!saved) {
            delete current[appId];
          } else {
            current[appId] = saved.accessMode;
          }
          const nextPerms = { ...state.permissionsByMinionId };
          if (Object.keys(current).length === 0) {
            delete nextPerms[minionId];
          } else {
            nextPerms[minionId] = current;
          }
          return { permissionsByMinionId: nextPerms };
        });
      });

    const settled = task
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        const remaining = (inFlightPermCounts.get(key) ?? 1) - 1;
        if (remaining <= 0) inFlightPermCounts.delete(key);
        else inFlightPermCounts.set(key, remaining);
        if (permissionQueues.get(key) === settled) {
          permissionQueues.delete(key);
        }
      });
    permissionQueues.set(key, settled);
    return task;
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
    storeResetVersion += 1;
    loadSeq = 0;
    mutationEpoch = 0;
    composioEpoch = 0;
    inFlightDecisions.clear();
    inFlightTests.clear();
    inFlightRemovals.clear();
    inFlightConnects.clear();
    permissionQueues.clear();
    inFlightPermCounts.clear();
    deletedAppEpoch.clear();
    appMutationEpoch.clear();
    permissionMutationEpoch.clear();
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
