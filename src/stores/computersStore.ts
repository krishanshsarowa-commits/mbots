import { create } from 'zustand';
import { formatApiError, type ChatMessage } from '../lib/api';
import type {
  ActiveHomeConnection,
  ComputersOverview,
  CreatePairingInviteInput,
  DiscoveredLanHost,
  DispatchRemoteJobInput,
  EnqueueWorkloadTaskInput,
  HandleComputerOfflineOutcome,
  PairedComputer,
  PairingInviteView,
  RemoteComputerAccount,
  RemoteJob,
  RemoteWorkspaceSnapshot,
  ResolveWorkloadOutcomeInput,
  RouteKind,
  RoutePrerequisiteCheck,
  UpdateComputerWorkloadPolicyInput,
  UpdateLocalComputerInput,
  UpdateRemoteRouteInput,
  WorkerApprovalOutcomeReport,
  WorkloadOverview,
  WorkloadQueueItem,
} from '../lib/computersApi';

// Strictly lazy: computersApi & browserComputers are dynamically imported only when a user
// actually opens Settings -> Paired Computers or activates a paired Home workspace.

export interface ComputersStoreState {
  overview: ComputersOverview | null;
  loading: boolean;
  error: string | null;
  discoveredHosts: DiscoveredLanHost[];
  scanning: boolean;
  latestInvite: PairingInviteView | null;

  // Shared remote Home workspace view (kept active even across brief disconnects so unsent drafts stay safe)
  remoteWorkspaceActive: boolean;
  remoteSnapshot: RemoteWorkspaceSnapshot | null;
  remoteSelectedMinionId: string | null;
  remoteSelectedThreadByMinionId: Record<string, string>;
  remoteMessagesByThreadId: Record<string, ChatMessage[]>;
  remoteDraftsByMinionId: Record<string, string>;
  loadingRemoteMessages: boolean;

  // B.17 Remote bot execution (synced remote accounts + dispatched remote jobs)
  remoteAccounts: RemoteComputerAccount[];
  remoteJobs: RemoteJob[];
  loadingRemoteJobs: boolean;

  // B.18 Optional remote connection routes (Tailscale + Cloudflare Tunnel/Access)
  routeChecks: Partial<Record<RouteKind, RoutePrerequisiteCheck>>;
  checkingRoute: RouteKind | null;

  // B.19 Automatic workload distribution
  workloadOverview: WorkloadOverview | null;
  loadingWorkload: boolean;

  loadOverview: () => Promise<ComputersOverview | null>;
  loadWorkloadOverview: () => Promise<WorkloadOverview | null>;
  setAutoDistribute: (enabled: boolean) => Promise<WorkloadOverview>;
  updateWorkloadPolicy: (input: UpdateComputerWorkloadPolicyInput) => Promise<WorkloadOverview>;
  enqueueWorkloadTask: (input: EnqueueWorkloadTaskInput) => Promise<WorkloadQueueItem>;
  completeWorkloadItem: (
    itemId: string,
    status: 'completed' | 'stopped',
    note?: string | null,
  ) => Promise<WorkloadQueueItem>;
  markComputerOffline: (computerId: string) => Promise<HandleComputerOfflineOutcome>;
  resolveWorkloadReview: (input: ResolveWorkloadOutcomeInput) => Promise<WorkloadQueueItem>;
  checkRoutePrerequisites: (routeKind: RouteKind) => Promise<RoutePrerequisiteCheck>;
  updateRouteConfig: (input: UpdateRemoteRouteInput) => Promise<ComputersOverview>;
  loadRemoteAccounts: (computerId?: string | null) => Promise<RemoteComputerAccount[]>;
  syncLocalCapabilities: () => Promise<RemoteComputerAccount[]>;
  loadRemoteJobs: (minionId?: string | null, threadId?: string | null) => Promise<RemoteJob[]>;
  dispatchRemoteJob: (input: DispatchRemoteJobInput) => Promise<RemoteJob>;
  stopRemoteJob: (jobId: string) => Promise<RemoteJob>;
  decideRemoteJobApproval: (
    jobId: string,
    decision: 'approve' | 'decline',
    note?: string | null,
  ) => Promise<RemoteJob>;
  resolveRemoteJobReview: (
    jobId: string,
    outcomeConfirmed: 'completed' | 'stopped',
    note?: string | null,
  ) => Promise<RemoteJob>;
  reconcileRemoteJobs: (
    workerDeviceId: string,
    reports?: WorkerApprovalOutcomeReport[],
  ) => Promise<RemoteJob[]>;
  updateLocalSettings: (input: UpdateLocalComputerInput) => Promise<ComputersOverview>;
  createInvite: (input?: CreatePairingInviteInput) => Promise<PairingInviteView>;
  cancelInvite: (inviteId: string) => Promise<void>;
  clearLatestInvite: () => void;
  scanLan: () => Promise<DiscoveredLanHost[]>;
  pairWithHome: (inviteCode: string) => Promise<PairedComputer>;
  connectToHome: (homeDeviceId: string, endpointOverride?: string | null) => Promise<ActiveHomeConnection>;
  openSharedWorkspace: () => Promise<void>;
  disconnectHome: (reason?: string | null) => Promise<void>;
  returnToLocal: () => Promise<void>;
  revokeComputer: (deviceId: string, reason?: string | null) => Promise<PairedComputer>;
  selectRemoteMinion: (minionId: string) => Promise<void>;
  selectRemoteThread: (minionId: string, threadId: string) => Promise<void>;
  loadRemoteMessages: (threadId: string) => Promise<void>;
  sendRemoteMessage: (threadId: string, minionId: string, content: string) => Promise<ChatMessage>;
  setRemoteDraft: (minionId: string, text: string) => void;
  reset: () => void;
}

let msgCounter = 1;

export const useComputersStore = create<ComputersStoreState>((set, get) => ({
  overview: null,
  loading: false,
  error: null,
  discoveredHosts: [],
  scanning: false,
  latestInvite: null,

  remoteWorkspaceActive: false,
  remoteSnapshot: null,
  remoteSelectedMinionId: null,
  remoteSelectedThreadByMinionId: {},
  remoteMessagesByThreadId: {},
  remoteDraftsByMinionId: {},
  loadingRemoteMessages: false,

  remoteAccounts: [],
  remoteJobs: [],
  loadingRemoteJobs: false,

  routeChecks: {},
  checkingRoute: null,

  workloadOverview: null,
  loadingWorkload: false,

  loadOverview: async () => {
    set({ loading: true, error: null });
    try {
      const api = await import('../lib/computersApi');
      const overview = await api.getComputersOverview();
      set({ overview, loading: false });
      return overview;
    } catch (err) {
      set({ error: formatApiError(err), loading: false });
      return null;
    }
  },

  checkRoutePrerequisites: async (routeKind) => {
    set({ checkingRoute: routeKind, error: null });
    try {
      const api = await import('../lib/computersApi');
      const check = await api.checkRemoteRoutePrerequisites(routeKind);
      const overview = await api.getComputersOverview().catch(() => get().overview);
      set((s) => ({
        overview,
        routeChecks: { ...s.routeChecks, [routeKind]: check },
        checkingRoute: null,
      }));
      return check;
    } catch (err) {
      set({ error: formatApiError(err), checkingRoute: null });
      throw err;
    }
  },

  updateRouteConfig: async (input) => {
    const api = await import('../lib/computersApi');
    try {
      const overview = await api.updateRemoteRouteConfig(input);
      set({ overview, error: null });
      return overview;
    } catch (err) {
      const overview = await api.getComputersOverview().catch(() => get().overview);
      set({ overview, error: formatApiError(err) });
      throw err;
    }
  },

  loadWorkloadOverview: async () => {
    set({ loadingWorkload: true });
    try {
      const api = await import('../lib/computersApi');
      const workloadOverview = await api.getWorkloadOverview();
      set({ workloadOverview, loadingWorkload: false });
      return workloadOverview;
    } catch (err) {
      set({ error: formatApiError(err), loadingWorkload: false });
      return null;
    }
  },

  setAutoDistribute: async (enabled) => {
    const api = await import('../lib/computersApi');
    const workloadOverview = await api.setAutoDistributeEnabled(enabled);
    const overview = await api.getComputersOverview().catch(() => get().overview);
    set({ workloadOverview, overview, error: null });
    return workloadOverview;
  },

  updateWorkloadPolicy: async (input) => {
    const api = await import('../lib/computersApi');
    const workloadOverview = await api.updateComputerWorkloadPolicy(input);
    const overview = await api.getComputersOverview().catch(() => get().overview);
    set({ workloadOverview, overview, error: null });
    return workloadOverview;
  },

  enqueueWorkloadTask: async (input) => {
    const api = await import('../lib/computersApi');
    const item = await api.enqueueWorkloadTask(input);
    const workloadOverview = await api.getWorkloadOverview().catch(() => get().workloadOverview);
    set({ workloadOverview, error: null });
    return item;
  },

  completeWorkloadItem: async (itemId, status, note = null) => {
    const api = await import('../lib/computersApi');
    const item = await api.completeWorkloadItem(itemId, status, note);
    const workloadOverview = await api.getWorkloadOverview().catch(() => get().workloadOverview);
    set({ workloadOverview, error: null });
    return item;
  },

  markComputerOffline: async (computerId) => {
    const api = await import('../lib/computersApi');
    const outcome = await api.handleComputerOffline(computerId);
    const workloadOverview = await api.getWorkloadOverview().catch(() => get().workloadOverview);
    const overview = await api.getComputersOverview().catch(() => get().overview);
    set({ workloadOverview, overview, error: null });
    return outcome;
  },

  resolveWorkloadReview: async (input) => {
    const api = await import('../lib/computersApi');
    const item = await api.resolveWorkloadNeedsReview(input);
    const workloadOverview = await api.getWorkloadOverview().catch(() => get().workloadOverview);
    set({ workloadOverview, error: null });
    return item;
  },

  loadRemoteAccounts: async (computerId = null) => {
    try {
      const api = await import('../lib/computersApi');
      const list = await api.listRemoteComputerAccounts(computerId);
      set((s) => {
        if (!computerId) return { remoteAccounts: list };
        const rest = s.remoteAccounts.filter((a) => a.computerId !== computerId);
        return { remoteAccounts: [...rest, ...list] };
      });
      return list;
    } catch (err) {
      set({ error: formatApiError(err) });
      return [];
    }
  },

  syncLocalCapabilities: async () => {
    const api = await import('../lib/computersApi');
    const list = await api.syncLocalCapabilitiesToHome();
    const all = await api.listRemoteComputerAccounts(null).catch(() => list);
    set({ remoteAccounts: all, error: null });
    return list;
  },

  loadRemoteJobs: async (minionId = null, threadId = null) => {
    set({ loadingRemoteJobs: true });
    try {
      const api = await import('../lib/computersApi');
      const jobs = await api.listRemoteJobs(minionId, threadId, 60);
      set((s) => {
        if (!minionId && !threadId) {
          return { remoteJobs: jobs, loadingRemoteJobs: false };
        }
        const byId = new Map<string, RemoteJob>();
        for (const existing of s.remoteJobs) byId.set(existing.id, existing);
        for (const fresh of jobs) byId.set(fresh.id, fresh);
        const merged = Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
        return { remoteJobs: merged, loadingRemoteJobs: false };
      });
      return jobs;
    } catch (err) {
      set({ loadingRemoteJobs: false, error: formatApiError(err) });
      return [];
    }
  },

  dispatchRemoteJob: async (input) => {
    const api = await import('../lib/computersApi');
    const job = await api.dispatchRemoteJob(input);
    set((s) => ({
      remoteJobs: [job, ...s.remoteJobs.filter((j) => j.id !== job.id)],
      error: null,
    }));
    return job;
  },

  stopRemoteJob: async (jobId) => {
    const api = await import('../lib/computersApi');
    const job = await api.stopRemoteJob(jobId);
    set((s) => ({
      remoteJobs: s.remoteJobs.map((j) => (j.id === job.id ? job : j)),
      error: null,
    }));
    return job;
  },

  decideRemoteJobApproval: async (jobId, decision, note = null) => {
    const api = await import('../lib/computersApi');
    const job = await api.decideRemoteJobApproval(jobId, decision, note);
    set((s) => ({
      remoteJobs: s.remoteJobs.map((j) => (j.id === job.id ? job : j)),
      error: null,
    }));
    return job;
  },

  resolveRemoteJobReview: async (jobId, outcomeConfirmed, note = null) => {
    const api = await import('../lib/computersApi');
    const job = await api.resolveRemoteJobReview(jobId, outcomeConfirmed, note);
    set((s) => ({
      remoteJobs: s.remoteJobs.map((j) => (j.id === job.id ? job : j)),
      error: null,
    }));
    return job;
  },

  reconcileRemoteJobs: async (workerDeviceId, reports = []) => {
    const api = await import('../lib/computersApi');
    const reconciled = await api.reconcileRemoteComputerJobs(workerDeviceId, reports);
    set((s) => {
      const byId = new Map(s.remoteJobs.map((j) => [j.id, j]));
      for (const j of reconciled) byId.set(j.id, j);
      return {
        remoteJobs: Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt),
        error: null,
      };
    });
    return reconciled;
  },

  updateLocalSettings: async (input) => {
    const api = await import('../lib/computersApi');
    const overview = await api.updateLocalComputerSettings(input);
    set({ overview, error: null });
    return overview;
  },

  createInvite: async (input) => {
    const api = await import('../lib/computersApi');
    const invite = await api.createPairingInvite(input);
    const overview = await api.getComputersOverview();
    set({ latestInvite: invite, overview, error: null });
    return invite;
  },

  cancelInvite: async (inviteId) => {
    const api = await import('../lib/computersApi');
    await api.cancelPairingInvite(inviteId);
    const overview = await api.getComputersOverview();
    set((s) => ({
      overview,
      latestInvite: s.latestInvite?.id === inviteId ? null : s.latestInvite,
      error: null,
    }));
  },

  clearLatestInvite: () => set({ latestInvite: null }),

  scanLan: async () => {
    set({ scanning: true, error: null });
    try {
      const api = await import('../lib/computersApi');
      const discoveredHosts = await api.scanLanComputers();
      set({ discoveredHosts, scanning: false });
      return discoveredHosts;
    } catch (err) {
      set({ error: formatApiError(err), scanning: false });
      return [];
    }
  },

  pairWithHome: async (inviteCode) => {
    const api = await import('../lib/computersApi');
    try {
      const paired = await api.pairWithHomeComputer(inviteCode);
      const overview = await api.getComputersOverview();
      set({ overview, error: null });
      return paired;
    } catch (err) {
      const overview = await api.getComputersOverview().catch(() => get().overview);
      set({ overview, error: formatApiError(err) });
      throw err;
    }
  },

  connectToHome: async (homeDeviceId, endpointOverride) => {
    const api = await import('../lib/computersApi');
    try {
      const active = await api.connectToHomeComputer(homeDeviceId, endpointOverride);
      const snap = await api.getRemoteWorkspaceSnapshot();
      const overview = await api.getComputersOverview();
      const prevMinion = get().remoteSelectedMinionId;
      const chosenMinionId =
        prevMinion && snap.minions.some((m) => m.id === prevMinion)
          ? prevMinion
          : snap.minions[0]?.id ?? null;

      const nextThreads = { ...get().remoteSelectedThreadByMinionId };
      let chosenThreadId: string | null = null;
      if (chosenMinionId) {
        const list = snap.threadsByMinion[chosenMinionId] ?? [];
        const existingTid = nextThreads[chosenMinionId];
        chosenThreadId =
          existingTid && list.some((t) => t.id === existingTid)
            ? existingTid
            : list.find((t) => t.isMain)?.id ?? list[0]?.id ?? null;
        if (chosenThreadId) {
          nextThreads[chosenMinionId] = chosenThreadId;
        }
      }

      set({
        overview,
        remoteSnapshot: snap,
        remoteSelectedMinionId: chosenMinionId,
        remoteSelectedThreadByMinionId: nextThreads,
        error: null,
      });

      if (chosenThreadId) {
        await get().loadRemoteMessages(chosenThreadId);
      }
      return active;
    } catch (err) {
      const overview = await api.getComputersOverview().catch(() => get().overview);
      set({ overview, error: formatApiError(err) });
      throw err;
    }
  },

  openSharedWorkspace: async () => {
    const ov = get().overview;
    if (ov?.activeHome?.status === 'connected' && !get().remoteSnapshot) {
      await get().connectToHome(ov.activeHome.homeDeviceId);
    }
    set({ remoteWorkspaceActive: true });
  },

  disconnectHome: async (reason) => {
    const api = await import('../lib/computersApi');
    await api.disconnectFromHomeComputer(reason);
    const overview = await api.getComputersOverview();
    set({ overview });
  },

  returnToLocal: async () => {
    const api = await import('../lib/computersApi');
    await api.returnToLocalWorkspace();
    const overview = await api.getComputersOverview();
    set({
      overview,
      remoteWorkspaceActive: false,
      remoteSnapshot: null,
      remoteSelectedMinionId: null,
    });
  },

  revokeComputer: async (deviceId, reason) => {
    const api = await import('../lib/computersApi');
    const revoked = await api.revokePairedComputer(deviceId, reason);
    const overview = await api.getComputersOverview();
    set((s) => ({
      overview,
      remoteWorkspaceActive:
        s.remoteSnapshot?.homeDeviceId === deviceId ? false : s.remoteWorkspaceActive,
      error: null,
    }));
    return revoked;
  },

  selectRemoteMinion: async (minionId) => {
    const snap = get().remoteSnapshot;
    const threads = snap?.threadsByMinion[minionId] ?? [];
    const existing = get().remoteSelectedThreadByMinionId[minionId];
    const targetThreadId =
      existing && threads.some((t) => t.id === existing)
        ? existing
        : threads.find((t) => t.isMain)?.id ?? threads[0]?.id ?? null;
    set((s) => ({
      remoteSelectedMinionId: minionId,
      remoteSelectedThreadByMinionId: targetThreadId
        ? { ...s.remoteSelectedThreadByMinionId, [minionId]: targetThreadId }
        : s.remoteSelectedThreadByMinionId,
    }));
    if (targetThreadId) {
      await get().loadRemoteMessages(targetThreadId);
    }
  },

  selectRemoteThread: async (minionId, threadId) => {
    set((s) => ({
      remoteSelectedMinionId: minionId,
      remoteSelectedThreadByMinionId: {
        ...s.remoteSelectedThreadByMinionId,
        [minionId]: threadId,
      },
    }));
    await get().loadRemoteMessages(threadId);
  },

  loadRemoteMessages: async (threadId) => {
    set({ loadingRemoteMessages: true });
    const api = await import('../lib/computersApi');
    try {
      const page = await api.getRemoteThreadMessages(threadId, 80);
      set((s) => ({
        remoteMessagesByThreadId: {
          ...s.remoteMessagesByThreadId,
          [threadId]: page.messages,
        },
        loadingRemoteMessages: false,
      }));
    } catch (err) {
      const overview = await api.getComputersOverview().catch(() => get().overview);
      set({ overview, loadingRemoteMessages: false, error: formatApiError(err) });
    }
  },

  sendRemoteMessage: async (threadId, minionId, content) => {
    const api = await import('../lib/computersApi');
    msgCounter += 1;
    const clientMessageId = `peer-msg-${Date.now().toString(36)}-${msgCounter.toString(36)}`;
    try {
      const msg = await api.sendRemoteThreadMessage(threadId, clientMessageId, content);
      set((s) => {
        const prev = s.remoteMessagesByThreadId[threadId] ?? [];
        const exists = prev.some((m) => m.id === msg.id);
        const nextDrafts = { ...s.remoteDraftsByMinionId };
        delete nextDrafts[minionId];
        return {
          remoteMessagesByThreadId: {
            ...s.remoteMessagesByThreadId,
            [threadId]: exists ? prev : [...prev, msg],
          },
          remoteDraftsByMinionId: nextDrafts,
          error: null,
        };
      });
      return msg;
    } catch (err) {
      // Unsent draft stays safely preserved in remoteDraftsByMinionId!
      const overview = await api.getComputersOverview().catch(() => get().overview);
      set({ overview, error: formatApiError(err) });
      throw err;
    }
  },

  setRemoteDraft: (minionId, text) =>
    set((s) => {
      const next = { ...s.remoteDraftsByMinionId };
      if (!text) delete next[minionId];
      else next[minionId] = text;
      return { remoteDraftsByMinionId: next };
    }),

  reset: () =>
    set({
      overview: null,
      loading: false,
      error: null,
      discoveredHosts: [],
      scanning: false,
      latestInvite: null,
      remoteWorkspaceActive: false,
      remoteSnapshot: null,
      remoteSelectedMinionId: null,
      remoteSelectedThreadByMinionId: {},
      remoteMessagesByThreadId: {},
      remoteDraftsByMinionId: {},
      loadingRemoteMessages: false,
      remoteAccounts: [],
      remoteJobs: [],
      loadingRemoteJobs: false,
      routeChecks: {},
      checkingRoute: null,
      workloadOverview: null,
      loadingWorkload: false,
    }),
}));
