import { create } from 'zustand';
import { formatApiError } from '../lib/api';
import {
  createMuseThread,
  deleteMuseThread,
  getMuseMessages,
  getMuseOverview,
  resolveMuseProposal,
  sendMuseMessage,
  stopMuseTask,
  subscribeMuseUpdates,
  toggleMuseThreadPin,
  type MuseMessage,
  type MuseOverview,
  type MuseTask,
  type ResolveMuseProposalResult,
  type SendMuseMessageResult,
} from '../lib/museApi';
import { useMinionsStore } from './minionsStore';

// Strictly lazy: imported only inside MuseWorkspace (0 bytes on initial Full Team startup).

export interface MuseStoreState {
  overview: MuseOverview | null;
  activeThreadId: string | null;
  messagesByThreadId: Record<string, MuseMessage[]>;
  loading: boolean;
  sending: boolean;
  busyTaskId: string | null;
  error: string | null;

  loadOverview: () => Promise<MuseOverview | null>;
  selectThread: (threadId: string | null) => Promise<void>;
  createThread: (title?: string) => Promise<string>;
  deleteThread: (threadId: string) => Promise<void>;
  togglePinThread: (threadId: string) => Promise<void>;
  sendMessage: (content: string) => Promise<SendMuseMessageResult>;
  stopTask: (taskId: string) => Promise<MuseTask>;
  resolveProposal: (
    taskId: string,
    decision: 'approve' | 'decline',
  ) => Promise<ResolveMuseProposalResult>;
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
  messagesByThreadId: {},
  loading: false,
  sending: false,
  busyTaskId: null,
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
      set({ overview, activeThreadId: nextActive, loading: false });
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
    set({ activeThreadId: threadId, error: null });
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

  createThread: async (title) => {
    overviewSeq += 1;
    set({ error: null });
    const thread = await createMuseThread(title ?? null);
    set((state) => ({
      activeThreadId: thread.id,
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
    set({ sending: true, error: null });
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

  reset: () => {
    set({
      overview: null,
      activeThreadId: null,
      messagesByThreadId: {},
      loading: false,
      sending: false,
      busyTaskId: null,
      error: null,
    });
  },
}));
