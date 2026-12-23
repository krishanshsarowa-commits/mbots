import { create } from 'zustand';
import { formatApiError } from '../lib/api';
import {
  acknowledgeMuseHeartbeatRun,
  createMessengerPairingCode,
  createMuseSpaceFromPrompt,
  createMuseThread,
  deleteMuseHeartbeat,
  deleteMuseSpace,
  deleteMuseThread,
  dispatchMessengerApprovalChallenge,
  getMuseMessages,
  getMuseMessengersOverview,
  getMuseOverview,
  getMuseVoiceConfig,
  resolveMuseProposal,
  revokeMessengerSender,
  runMuseHeartbeatNow,
  saveMuseHeartbeat,
  sendMuseMessage,
  setMuseHeartbeatEnabled,
  setMuseMessengerSecret,
  setMuseVoiceApiKey,
  simulateMessengerInbound,
  stopMuseTask,
  subscribeMuseUpdates,
  toggleMuseChecklistItem,
  toggleMuseSpacePin,
  toggleMuseThreadPin,
  updateMuseMessengerConfig,
  updateMuseVoiceConfig,
  type DispatchMessengerApprovalInput,
  type DispatchMessengerApprovalResult,
  type InboundMessengerOutcome,
  type MessengerPairingCodeView,
  type MuseHeartbeat,
  type MuseMessage,
  type MuseMessengerPlatform,
  type MuseMessengersOverview,
  type MuseMessengerView,
  type MuseOverview,
  type MuseSpaceView,
  type MuseTask,
  type MuseVoiceCloudProvider,
  type MuseVoiceConfigView,
  type ResolveMuseProposalResult,
  type RunMuseHeartbeatResult,
  type SaveMuseHeartbeatInput,
  type SendMuseMessageResult,
  type UpdateMuseMessengerConfigInput,
  type UpdateMuseVoiceConfigInput,
} from '../lib/museApi';
import { useMinionsStore } from './minionsStore';

// Strictly lazy: imported only inside MuseWorkspace (0 bytes on initial Full Team startup).

export interface MuseStoreState {
  overview: MuseOverview | null;
  activeThreadId: string | null;
  activeSpaceId: string | null;
  messagesByThreadId: Record<string, MuseMessage[]>;
  loading: boolean;
  sending: boolean;
  busyTaskId: string | null;
  busySpaceId: string | null;
  busyHeartbeatId: string | null;
  voiceConfig: MuseVoiceConfigView | null;
  busyVoice: boolean;
  messengersOverview: MuseMessengersOverview | null;
  busyMessenger: boolean;
  latestPairingCode: MessengerPairingCodeView | null;
  error: string | null;

  loadOverview: () => Promise<MuseOverview | null>;
  selectThread: (threadId: string | null) => Promise<void>;
  openSpace: (spaceId: string | null) => void;
  createThread: (title?: string) => Promise<string>;
  deleteThread: (threadId: string) => Promise<void>;
  togglePinThread: (threadId: string) => Promise<void>;
  sendMessage: (content: string) => Promise<SendMuseMessageResult>;
  stopTask: (taskId: string) => Promise<MuseTask>;
  resolveProposal: (
    taskId: string,
    decision: 'approve' | 'decline',
  ) => Promise<ResolveMuseProposalResult>;
  createSpaceFromPrompt: (prompt: string) => Promise<MuseSpaceView>;
  toggleSpacePin: (spaceId: string) => Promise<MuseSpaceView>;
  deleteSpace: (spaceId: string) => Promise<void>;
  toggleChecklistItem: (widgetId: string, itemId: string) => Promise<MuseSpaceView>;
  saveHeartbeat: (input: SaveMuseHeartbeatInput) => Promise<MuseHeartbeat>;
  setHeartbeatEnabled: (heartbeatId: string, enabled: boolean) => Promise<MuseHeartbeat>;
  deleteHeartbeat: (heartbeatId: string) => Promise<void>;
  runHeartbeatNow: (heartbeatId: string) => Promise<RunMuseHeartbeatResult>;
  acknowledgeHeartbeatRun: (runId: string) => Promise<void>;
  loadVoiceConfig: () => Promise<MuseVoiceConfigView | null>;
  updateVoiceConfig: (input: UpdateMuseVoiceConfigInput) => Promise<MuseVoiceConfigView>;
  setVoiceApiKey: (
    provider: MuseVoiceCloudProvider,
    apiKey: string | null,
  ) => Promise<MuseVoiceConfigView>;
  loadMessengersOverview: () => Promise<MuseMessengersOverview | null>;
  updateMessengerConfig: (input: UpdateMuseMessengerConfigInput) => Promise<MuseMessengerView>;
  setMessengerSecret: (
    platform: MuseMessengerPlatform,
    secret: string | null,
  ) => Promise<MuseMessengerView>;
  createPairingCode: (platform: MuseMessengerPlatform) => Promise<MessengerPairingCodeView>;
  revokeMessenger: (platform: MuseMessengerPlatform) => Promise<MuseMessengerView>;
  dispatchMessengerApproval: (
    input: DispatchMessengerApprovalInput,
  ) => Promise<DispatchMessengerApprovalResult>;
  simulateMessengerInbound: (
    platform: MuseMessengerPlatform,
    senderId: string,
    senderName: string,
    text: string,
  ) => Promise<InboundMessengerOutcome>;
  reset: () => void;
}

let unlistenMuse: (() => void) | null = null;
let subPromise: Promise<void> | null = null;
let overviewSeq = 0;

export function ensureMuseEventSubscription(): Promise<void> {
  if (unlistenMuse) return Promise.resolve();
  if (subPromise) return subPromise;
  subPromise = subscribeMuseUpdates(() => {
    void useMuseStore.getState().loadOverview();
  })
    .then((fn) => {
      unlistenMuse = fn;
    })
    .finally(() => {
      subPromise = null;
    });
  return subPromise;
}

export function teardownMuseEventSubscription(): void {
  if (unlistenMuse) {
    unlistenMuse();
    unlistenMuse = null;
  }
}

export const useMuseStore = create<MuseStoreState>((set, get) => ({
  overview: null,
  activeThreadId: null,
  activeSpaceId: null,
  messagesByThreadId: {},
  loading: false,
  sending: false,
  busyTaskId: null,
  busySpaceId: null,
  busyHeartbeatId: null,
  voiceConfig: null,
  busyVoice: false,
  messengersOverview: null,
  busyMessenger: false,
  latestPairingCode: null,
  error: null,

  loadOverview: async () => {
    const seq = ++overviewSeq;
    set({ loading: true, error: null });
    try {
      const overview = await getMuseOverview();
      if (seq !== overviewSeq) return get().overview;
      const prevActive = get().activeThreadId;
      const stillExists = prevActive && overview.threads.some((t) => t.id === prevActive);
      const nextActive = stillExists ? prevActive : null;
      const prevSpace = get().activeSpaceId;
      const spaceExists = prevSpace && overview.spaces.some((s) => s.id === prevSpace);
      set({
        overview,
        activeThreadId: nextActive,
        activeSpaceId: spaceExists ? prevSpace : null,
        loading: false,
      });
      if (nextActive) {
        const msgs = await getMuseMessages(nextActive);
        if (seq !== overviewSeq) return get().overview;
        set((state) => ({
          messagesByThreadId: { ...state.messagesByThreadId, [nextActive]: msgs },
        }));
      }
      return overview;
    } catch (err) {
      if (seq === overviewSeq) {
        set({ loading: false, error: formatApiError(err) });
      }
      return null;
    }
  },

  selectThread: async (threadId) => {
    set({ activeThreadId: threadId, activeSpaceId: null, error: null });
    if (!threadId) return;
    try {
      const msgs = await getMuseMessages(threadId);
      set((state) => ({
        messagesByThreadId: { ...state.messagesByThreadId, [threadId]: msgs },
      }));
    } catch (err) {
      set({ error: formatApiError(err) });
    }
  },

  openSpace: (spaceId) => {
    set({ activeSpaceId: spaceId, error: null });
  },

  createThread: async (title) => {
    overviewSeq += 1;
    set({ error: null, activeSpaceId: null });
    const thread = await createMuseThread(title ?? null);
    set((state) => ({
      activeThreadId: thread.id,
      activeSpaceId: null,
      messagesByThreadId: { ...state.messagesByThreadId, [thread.id]: [] },
      overview: state.overview
        ? {
            ...state.overview,
            threads: [thread, ...state.overview.threads.filter((t) => t.id !== thread.id)],
          }
        : state.overview,
    }));
    return thread.id;
  },

  deleteThread: async (threadId) => {
    overviewSeq += 1;
    set({ error: null });
    await deleteMuseThread(threadId);
    const wasActive = get().activeThreadId === threadId;
    set((state) => {
      const nextMap = { ...state.messagesByThreadId };
      delete nextMap[threadId];
      return {
        activeThreadId: wasActive ? null : state.activeThreadId,
        messagesByThreadId: nextMap,
      };
    });
    await get().loadOverview();
  },

  togglePinThread: async (threadId) => {
    overviewSeq += 1;
    set({ error: null });
    await toggleMuseThreadPin(threadId);
    await get().loadOverview();
  },

  sendMessage: async (content) => {
    overviewSeq += 1;
    set({ sending: true, activeSpaceId: null, error: null });
    try {
      const res = await sendMuseMessage(get().activeThreadId, content);
      const seq = ++overviewSeq;
      const [msgs, overview] = await Promise.all([
        getMuseMessages(res.thread.id),
        getMuseOverview(),
      ]);
      if (seq === overviewSeq) {
        set((state) => ({
          overview,
          activeThreadId: res.thread.id,
          activeSpaceId: null,
          messagesByThreadId: { ...state.messagesByThreadId, [res.thread.id]: msgs },
          sending: false,
        }));
      } else {
        set({ sending: false });
      }
      return res;
    } catch (err) {
      const message = formatApiError(err);
      set({ sending: false, error: message });
      throw err;
    }
  },

  stopTask: async (taskId) => {
    overviewSeq += 1;
    set({ busyTaskId: taskId, error: null });
    try {
      const updated = await stopMuseTask(taskId);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busyTaskId: null });
      } else {
        set({ busyTaskId: null });
      }
      return updated;
    } catch (err) {
      set({ busyTaskId: null, error: formatApiError(err) });
      throw err;
    }
  },

  resolveProposal: async (taskId, decision) => {
    overviewSeq += 1;
    set({ busyTaskId: taskId, error: null });
    try {
      const res = await resolveMuseProposal(taskId, decision);
      if (res.createdMinion) {
        await useMinionsStore.getState().loadMinions().catch(() => {});
      }
      if (res.createdAutomationId) {
        void import('./automationsStore')
          .then((m) => m.useAutomationsStore.getState().loadAutomationsData())
          .catch(() => {});
      }
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busyTaskId: null });
      } else {
        set({ busyTaskId: null });
      }
      return res;
    } catch (err) {
      set({ busyTaskId: null, error: formatApiError(err) });
      throw err;
    }
  },

  createSpaceFromPrompt: async (prompt) => {
    overviewSeq += 1;
    set({ busySpaceId: 'new', error: null });
    try {
      const space = await createMuseSpaceFromPrompt(prompt);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, activeSpaceId: space.id, busySpaceId: null });
      } else {
        set({ activeSpaceId: space.id, busySpaceId: null });
      }
      return space;
    } catch (err) {
      set({ busySpaceId: null, error: formatApiError(err) });
      throw err;
    }
  },

  toggleSpacePin: async (spaceId) => {
    overviewSeq += 1;
    set({ busySpaceId: spaceId, error: null });
    try {
      const updated = await toggleMuseSpacePin(spaceId);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busySpaceId: null });
      } else {
        set({ busySpaceId: null });
      }
      return updated;
    } catch (err) {
      set({ busySpaceId: null, error: formatApiError(err) });
      throw err;
    }
  },

  deleteSpace: async (spaceId) => {
    overviewSeq += 1;
    set({ busySpaceId: spaceId, error: null });
    try {
      await deleteMuseSpace(spaceId);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      const wasActive = get().activeSpaceId === spaceId;
      if (seq === overviewSeq) {
        set({
          overview,
          activeSpaceId: wasActive ? null : get().activeSpaceId,
          busySpaceId: null,
        });
      } else {
        set({ busySpaceId: null });
      }
    } catch (err) {
      set({ busySpaceId: null, error: formatApiError(err) });
      throw err;
    }
  },

  toggleChecklistItem: async (widgetId, itemId) => {
    overviewSeq += 1;
    set({ error: null });
    const updated = await toggleMuseChecklistItem(widgetId, itemId);
    const seq = ++overviewSeq;
    const overview = await getMuseOverview();
    if (seq === overviewSeq) {
      set({ overview });
    }
    return updated;
  },

  saveHeartbeat: async (input) => {
    overviewSeq += 1;
    set({ busyHeartbeatId: input.id ?? 'new', error: null });
    try {
      const hb = await saveMuseHeartbeat(input);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busyHeartbeatId: null });
      } else {
        set({ busyHeartbeatId: null });
      }
      return hb;
    } catch (err) {
      set({ busyHeartbeatId: null, error: formatApiError(err) });
      throw err;
    }
  },

  setHeartbeatEnabled: async (heartbeatId, enabled) => {
    overviewSeq += 1;
    set({ busyHeartbeatId: heartbeatId, error: null });
    try {
      const hb = await setMuseHeartbeatEnabled(heartbeatId, enabled);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busyHeartbeatId: null });
      } else {
        set({ busyHeartbeatId: null });
      }
      return hb;
    } catch (err) {
      set({ busyHeartbeatId: null, error: formatApiError(err) });
      throw err;
    }
  },

  deleteHeartbeat: async (heartbeatId) => {
    overviewSeq += 1;
    set({ busyHeartbeatId: heartbeatId, error: null });
    try {
      await deleteMuseHeartbeat(heartbeatId);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busyHeartbeatId: null });
      } else {
        set({ busyHeartbeatId: null });
      }
    } catch (err) {
      set({ busyHeartbeatId: null, error: formatApiError(err) });
      throw err;
    }
  },

  runHeartbeatNow: async (heartbeatId) => {
    overviewSeq += 1;
    set({ busyHeartbeatId: heartbeatId, error: null });
    try {
      const res = await runMuseHeartbeatNow(heartbeatId);
      const seq = ++overviewSeq;
      const overview = await getMuseOverview();
      if (seq === overviewSeq) {
        set({ overview, busyHeartbeatId: null });
      } else {
        set({ busyHeartbeatId: null });
      }
      return res;
    } catch (err) {
      set({ busyHeartbeatId: null, error: formatApiError(err) });
      throw err;
    }
  },

  acknowledgeHeartbeatRun: async (runId) => {
    overviewSeq += 1;
    set({ error: null });
    await acknowledgeMuseHeartbeatRun(runId);
    const seq = ++overviewSeq;
    const overview = await getMuseOverview();
    if (seq === overviewSeq) {
      set({ overview });
    }
  },

  loadVoiceConfig: async () => {
    try {
      const voiceConfig = await getMuseVoiceConfig();
      set({ voiceConfig });
      return voiceConfig;
    } catch (err) {
      set({ error: formatApiError(err) });
      return null;
    }
  },

  updateVoiceConfig: async (input) => {
    set({ busyVoice: true, error: null });
    try {
      const voiceConfig = await updateMuseVoiceConfig(input);
      set({ voiceConfig, busyVoice: false });
      return voiceConfig;
    } catch (err) {
      set({ busyVoice: false, error: formatApiError(err) });
      throw err;
    }
  },

  setVoiceApiKey: async (provider, apiKey) => {
    set({ busyVoice: true, error: null });
    try {
      const voiceConfig = await setMuseVoiceApiKey(provider, apiKey);
      set({ voiceConfig, busyVoice: false });
      return voiceConfig;
    } catch (err) {
      set({ busyVoice: false, error: formatApiError(err) });
      throw err;
    }
  },

  loadMessengersOverview: async () => {
    try {
      const messengersOverview = await getMuseMessengersOverview();
      set({ messengersOverview });
      return messengersOverview;
    } catch (err) {
      set({ error: formatApiError(err) });
      return null;
    }
  },

  updateMessengerConfig: async (input) => {
    set({ busyMessenger: true, error: null });
    try {
      const updated = await updateMuseMessengerConfig(input);
      const messengersOverview = await getMuseMessengersOverview();
      set({ messengersOverview, busyMessenger: false });
      return updated;
    } catch (err) {
      set({ busyMessenger: false, error: formatApiError(err) });
      throw err;
    }
  },

  setMessengerSecret: async (platform, secret) => {
    set({ busyMessenger: true, error: null });
    try {
      const updated = await setMuseMessengerSecret(platform, secret);
      const messengersOverview = await getMuseMessengersOverview();
      set({ messengersOverview, busyMessenger: false });
      return updated;
    } catch (err) {
      set({ busyMessenger: false, error: formatApiError(err) });
      throw err;
    }
  },

  createPairingCode: async (platform) => {
    set({ busyMessenger: true, error: null });
    try {
      const code = await createMessengerPairingCode(platform);
      const messengersOverview = await getMuseMessengersOverview();
      set({ messengersOverview, latestPairingCode: code, busyMessenger: false });
      return code;
    } catch (err) {
      set({ busyMessenger: false, error: formatApiError(err) });
      throw err;
    }
  },

  revokeMessenger: async (platform) => {
    set({ busyMessenger: true, error: null });
    try {
      const updated = await revokeMessengerSender(platform);
      const messengersOverview = await getMuseMessengersOverview();
      set({
        messengersOverview,
        latestPairingCode:
          get().latestPairingCode?.platform === platform ? null : get().latestPairingCode,
        busyMessenger: false,
      });
      return updated;
    } catch (err) {
      set({ busyMessenger: false, error: formatApiError(err) });
      throw err;
    }
  },

  dispatchMessengerApproval: async (input) => {
    set({ busyMessenger: true, error: null });
    try {
      const res = await dispatchMessengerApprovalChallenge(input);
      const messengersOverview = await getMuseMessengersOverview();
      set({ messengersOverview, busyMessenger: false });
      return res;
    } catch (err) {
      set({ busyMessenger: false, error: formatApiError(err) });
      throw err;
    }
  },

  simulateMessengerInbound: async (platform, senderId, senderName, text) => {
    set({ busyMessenger: true, error: null });
    try {
      const res = await simulateMessengerInbound(platform, senderId, senderName, text);
      if (res.outcome === 'approved') {
        await useMinionsStore.getState().loadMinions().catch(() => {});
        void import('./automationsStore')
          .then((m) => m.useAutomationsStore.getState().loadAutomationsData())
          .catch(() => {});
      }
      const [messengersOverview] = await Promise.all([
        getMuseMessengersOverview(),
        get().loadOverview(),
      ]);
      set({
        messengersOverview,
        latestPairingCode:
          res.outcome === 'paired' && get().latestPairingCode?.platform === platform
            ? null
            : get().latestPairingCode,
        busyMessenger: false,
      });
      return res;
    } catch (err) {
      set({ busyMessenger: false, error: formatApiError(err) });
      throw err;
    }
  },

  reset: () => {
    overviewSeq += 1;
    set({
      overview: null,
      activeThreadId: null,
      activeSpaceId: null,
      messagesByThreadId: {},
      loading: false,
      sending: false,
      busyTaskId: null,
      busySpaceId: null,
      busyHeartbeatId: null,
      voiceConfig: null,
      busyVoice: false,
      messengersOverview: null,
      busyMessenger: false,
      latestPairingCode: null,
      error: null,
    });
  },
}));
