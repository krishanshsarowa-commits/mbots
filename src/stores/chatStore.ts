import { wordPreview } from '../lib/ownerText';
import { create } from 'zustand';
import {
  createThread as apiCreateThread,
  deleteThread as apiDeleteThread,
  listMessages as apiListMessages,
  listThreadDelegations as apiListThreadDelegations,
  listThreads as apiListThreads,
  renameThread as apiRenameThread,
  sendMessage as apiSendMessage,
  stopGeneration as apiStopGeneration,
  subscribeChatEvents,
  subscribeTeamDelegationEvents,
  type ChatMessage,
  type ChatStreamEvent,
  type DelegationRecord,
  type TeamDelegationEvent,
  type Thread,
  type ToolEvent,
} from '../lib/api';
import { useProvidersStore } from './providersStore';
import { useMinionsStore } from './minionsStore';
import { useBotActivityStore } from './botActivityStore';

const PAGE_SIZE = 50;
const MAX_CACHED_INACTIVE_THREADS = 6;

export interface StreamingBuffer {
  messageId: string;
  minionId: string;
  text: string;
  thinking: string;
  toolEvents: ToolEvent[];
}

export interface ChatState {
  threadsByMinionId: Record<string, Thread[]>;
  activeThreadIdByMinionId: Record<string, string>;
  messagesByThreadId: Record<string, ChatMessage[]>;
  delegationsByThreadId: Record<string, DelegationRecord[]>;
  hasMoreByThreadId: Record<string, boolean>;
  nextBeforeByThreadId: Record<string, string | null>;
  loadingOlder: Record<string, boolean>;
  drafts: Record<string, string>;
  setDraft: (id: string, draft: string) => void;
  streamingByThreadId: Record<string, StreamingBuffer>;
  threadAccessOrder: string[];
  loadThreads: (minionId: string) => Promise<Thread[]>;
  selectThread: (minionId: string, threadId: string, signal?: AbortSignal) => Promise<void>;
  refreshScheduledMessages: (threadId: string) => Promise<void>;
  loadMessages: (threadId: string) => Promise<void>;
  loadOlderMessages: (threadId: string) => Promise<void>;
  createThread: (minionId: string, title: string) => Promise<Thread>;
  renameThread: (minionId: string, threadId: string, title: string) => Promise<Thread>;
  deleteThread: (minionId: string, threadId: string) => Promise<void>;
  sendMessage: (minionId: string, threadId: string, content: string) => Promise<void>;
  stopGeneration: (threadId: string) => Promise<void>;
  handleStreamEvent: (event: ChatStreamEvent) => void;
  handleDelegationEvent: (event: TeamDelegationEvent) => void;
  clearMinionState: (minionId: string) => void;
  reset: () => void;
}

function makeSnippet(text: string): string {
  const cleaned = text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/^#{1,6}\s+/gm, '');
  return wordPreview(cleaned, 120);
}

function pruneInactiveThreads(
  messagesByThreadId: Record<string, ChatMessage[]>,
  delegationsByThreadId: Record<string, DelegationRecord[]>,
  hasMoreByThreadId: Record<string, boolean>,
  nextBeforeByThreadId: Record<string, string | null>,
  streamingByThreadId: Record<string, StreamingBuffer>,
  accessOrder: string[],
  keepThreadId: string,
): {
  messagesByThreadId: Record<string, ChatMessage[]>;
  delegationsByThreadId: Record<string, DelegationRecord[]>;
  hasMoreByThreadId: Record<string, boolean>;
  nextBeforeByThreadId: Record<string, string | null>;
  threadAccessOrder: string[];
} {
  const nextOrder = [
    ...accessOrder.filter((id) => id !== keepThreadId),
    keepThreadId,
  ];
  const cachedIds = Object.keys(messagesByThreadId);
  if (cachedIds.length <= MAX_CACHED_INACTIVE_THREADS) {
    return {
      messagesByThreadId,
      delegationsByThreadId,
      hasMoreByThreadId,
      nextBeforeByThreadId,
      threadAccessOrder: nextOrder,
    };
  }

  const nextMsgs = { ...messagesByThreadId };
  const nextDels = { ...delegationsByThreadId };
  const nextHasMore = { ...hasMoreByThreadId };
  const nextBefore = { ...nextBeforeByThreadId };

  for (const candidate of nextOrder) {
    if (Object.keys(nextMsgs).length <= MAX_CACHED_INACTIVE_THREADS) break;
    if (candidate === keepThreadId) continue;
    if (streamingByThreadId[candidate] || pendingSends.has(candidate)) continue;
    const selected = useMinionsStore.getState().selectedMinionId;
    if (selected && useChatStore.getState().activeThreadIdByMinionId[selected] === candidate) continue;
    delete nextMsgs[candidate];
    delete nextDels[candidate];
    delete nextHasMore[candidate];
    delete nextBefore[candidate];
  }

  const survivingOrder = nextOrder.filter((id) => id in nextMsgs);
  return {
    messagesByThreadId: nextMsgs,
    delegationsByThreadId: nextDels,
    hasMoreByThreadId: nextHasMore,
    nextBeforeByThreadId: nextBefore,
    threadAccessOrder: survivingOrder,
  };
}

const pendingSends = new Map<string, (ChatStreamEvent | TeamDelegationEvent)[]>();
const pendingPages = new Map<string, symbol>();
const pendingLists = new Map<string, symbol>();

function withoutKeys<T>(map: Record<string, T>, ids: string[]): Record<string, T> {
  const next = { ...map };
  for (const id of ids) delete next[id];
  return next;
}

function forgetThreads(state: ChatState, ids: string[]) {
  for (const id of ids) {
    pendingPages.delete(id);
    pendingSends.delete(id);
  }
  return {
    messagesByThreadId: withoutKeys(state.messagesByThreadId, ids),
    delegationsByThreadId: withoutKeys(state.delegationsByThreadId, ids),
    streamingByThreadId: withoutKeys(state.streamingByThreadId, ids),
    hasMoreByThreadId: withoutKeys(state.hasMoreByThreadId, ids),
    nextBeforeByThreadId: withoutKeys(state.nextBeforeByThreadId, ids),
    loadingOlder: withoutKeys(state.loadingOlder, ids),
    drafts: withoutKeys(state.drafts, ids),
    threadAccessOrder: state.threadAccessOrder.filter((id) => !ids.includes(id)),
  };
}

let subscriptionGeneration = 0;
let unsubscribeHandle: (() => void) | null = null;
let unsubscribeDelegationHandle: (() => void) | null = null;
let subscribePromise: Promise<void> | null = null;

export function ensureChatEventSubscription(): Promise<void> {
  if (unsubscribeHandle && unsubscribeDelegationHandle) return Promise.resolve();
  if (subscribePromise) return subscribePromise;
  const generation = subscriptionGeneration;
  subscribePromise = Promise.allSettled([
    subscribeChatEvents((event) => {
      if (generation === subscriptionGeneration) useChatStore.getState().handleStreamEvent(event);
    }),
    subscribeTeamDelegationEvents((event) => {
      if (generation === subscriptionGeneration) useChatStore.getState().handleDelegationEvent(event);
    }),
  ])
    .then(([chat, del]) => {
      if (chat.status === 'rejected' || del.status === 'rejected') {
        if (chat.status === 'fulfilled') chat.value();
        if (del.status === 'fulfilled') del.value();
        throw new Error('Could not connect to your chats. Try again.');
      }
      const unsubChat = chat.value;
      const unsubDel = del.value;
      if (generation === subscriptionGeneration) {
        unsubscribeHandle = unsubChat;
        unsubscribeDelegationHandle = unsubDel;
      } else {
        unsubChat();
        unsubDel();
      }
    })
    .finally(() => {
      if (generation === subscriptionGeneration) subscribePromise = null;
    });
  return subscribePromise;
}

export function teardownChatEventSubscription(): void {
  subscriptionGeneration++;
  subscribePromise = null;
  if (unsubscribeHandle) {
    unsubscribeHandle();
    unsubscribeHandle = null;
  }
  if (unsubscribeDelegationHandle) {
    unsubscribeDelegationHandle();
    unsubscribeDelegationHandle = null;
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  threadsByMinionId: {},
  activeThreadIdByMinionId: {},
  messagesByThreadId: {},
  delegationsByThreadId: {},
  hasMoreByThreadId: {},
  nextBeforeByThreadId: {},
  loadingOlder: {},
  drafts: {},
  setDraft: (id, draft) => set((state) => ({
    drafts: draft ? { ...state.drafts, [id]: draft } : withoutKeys(state.drafts, [id]),
  })),
  streamingByThreadId: {},
  threadAccessOrder: [],

  loadThreads: async (minionId) => {
    const request = Symbol();
    pendingLists.set(minionId, request);
    const threads = await apiListThreads(minionId).catch((err) => {
      if (pendingLists.get(minionId) === request) pendingLists.delete(minionId);
      throw err;
    });
    if (pendingLists.get(minionId) !== request) return get().threadsByMinionId[minionId] ?? [];
    pendingLists.delete(minionId);
    const existingActive = get().activeThreadIdByMinionId[minionId];
    const stillValid =
      existingActive !== undefined && threads.some((t) => t.id === existingActive);
    const nextActiveId = stillValid
      ? existingActive
      : (threads.find((t) => t.isMain)?.id ?? threads[0]?.id);

    set((state) => ({
      threadsByMinionId: {
        ...state.threadsByMinionId,
        [minionId]: threads,
      },
      activeThreadIdByMinionId: nextActiveId
        ? { ...state.activeThreadIdByMinionId, [minionId]: nextActiveId }
        : state.activeThreadIdByMinionId,
    }));

    if (nextActiveId) {
      await get().loadMessages(nextActiveId);
    }
    return threads;
  },

  selectThread: async (minionId, threadId, signal) => {
    // Briefing can be dismissed or superseded while the conversation loads.
    // Leave the previously selected thread intact until this request is ready.
    if (signal) {
      await get().loadMessages(threadId);
      if (signal.aborted) return;
    }
    set((state) => ({
      activeThreadIdByMinionId: {
        ...state.activeThreadIdByMinionId,
        [minionId]: threadId,
      },
    }));
    if (signal) return;
    try {
      await get().loadMessages(threadId);
    } catch (err) {
      const main = get().threadsByMinionId[minionId]?.find((thread) => thread.isMain);
      if (main && get().activeThreadIdByMinionId[minionId] === threadId) {
        set((state) => ({
          activeThreadIdByMinionId: { ...state.activeThreadIdByMinionId, [minionId]: main.id },
        }));
        await get().loadMessages(main.id);
      }
      throw err;
    }
  },

  refreshScheduledMessages: async (threadId) => {
    // Scheduled turns have no chat stream. Merge the latest page into an open
    // thread without discarding older pages, drafts or live interactive replies.
    if (pendingPages.has(threadId)) {
      pendingPages.delete(threadId);
      await get().loadMessages(threadId);
      return;
    }
    if (!get().messagesByThreadId[threadId]) return;
    const page = await apiListMessages(threadId, PAGE_SIZE);
    set((state) => {
      const cached = state.messagesByThreadId[threadId];
      if (!cached || state.streamingByThreadId[threadId]) return state;
      const ids = new Set(page.messages.map((message) => message.id));
      const messages = [...cached.filter((m) => !ids.has(m.id)), ...page.messages];
      return { messagesByThreadId: { ...state.messagesByThreadId, [threadId]: messages } };
    });
  },

  loadMessages: async (threadId) => {
    // Cached pages receive stream updates directly. Replacing them with a
    // database snapshot could lose live text or discard earlier pages.
    const state = get();
    if (state.messagesByThreadId[threadId]) {
      set({ threadAccessOrder: [...state.threadAccessOrder.filter((id) => id !== threadId), threadId] });
      return;
    }
    const request = Symbol();
    pendingPages.set(threadId, request);
    try {
      const page = await apiListMessages(threadId, PAGE_SIZE);
      if (pendingPages.get(threadId) !== request) return;
      const delegations = await apiListThreadDelegations(threadId, page.messages.map((m) => m.id));
      if (pendingPages.get(threadId) !== request) return;
      set((state) =>
        pruneInactiveThreads(
          { ...state.messagesByThreadId, [threadId]: page.messages },
          { ...state.delegationsByThreadId, [threadId]: delegations },
          { ...state.hasMoreByThreadId, [threadId]: page.hasMore },
          { ...state.nextBeforeByThreadId, [threadId]: page.nextBeforeId },
          state.streamingByThreadId, state.threadAccessOrder, threadId,
        ),
      );
    } finally {
      if (pendingPages.get(threadId) === request) pendingPages.delete(threadId);
    }
  },

  loadOlderMessages: async (threadId) => {
    const cursor = get().nextBeforeByThreadId[threadId];
    if (!cursor || get().loadingOlder[threadId]) return;
    set((state) => ({ loadingOlder: { ...state.loadingOlder, [threadId]: true } }));
    try {
      const page = await apiListMessages(threadId, PAGE_SIZE, cursor);
      const delegations = await apiListThreadDelegations(threadId, page.messages.map((m) => m.id));
      set((state) => {
        const existing = state.messagesByThreadId[threadId];
        if (!existing || state.nextBeforeByThreadId[threadId] !== cursor) return state;
        return {
          messagesByThreadId: { ...state.messagesByThreadId, [threadId]: [...page.messages, ...existing] },
          delegationsByThreadId: {
            ...state.delegationsByThreadId,
            [threadId]: [...delegations, ...(state.delegationsByThreadId[threadId] ?? [])],
          },
          hasMoreByThreadId: { ...state.hasMoreByThreadId, [threadId]: page.hasMore },
          nextBeforeByThreadId: { ...state.nextBeforeByThreadId, [threadId]: page.nextBeforeId },
        };
      });
    } finally {
      set((state) => ({ loadingOlder: withoutKeys(state.loadingOlder, [threadId]) }));
    }
  },

  createThread: async (minionId, title) => {
    const created = await apiCreateThread(minionId, title);
    pendingLists.delete(minionId);
    set((state) => {
      const prev = state.threadsByMinionId[minionId] ?? [];
      const main = prev.filter((t) => t.isMain);
      const others = prev.filter((t) => !t.isMain);
      return {
        threadsByMinionId: {
          ...state.threadsByMinionId,
          [minionId]: [...main, created, ...others],
        },
        activeThreadIdByMinionId: {
          ...state.activeThreadIdByMinionId,
          [minionId]: created.id,
        },
        ...pruneInactiveThreads(
          { ...state.messagesByThreadId, [created.id]: [] },
          { ...state.delegationsByThreadId, [created.id]: [] },
          { ...state.hasMoreByThreadId, [created.id]: false },
          { ...state.nextBeforeByThreadId, [created.id]: null },
          state.streamingByThreadId, state.threadAccessOrder, created.id,
        ),
      };
    });
    return created;
  },

  renameThread: async (minionId, threadId, title) => {
    const updated = await apiRenameThread(threadId, title);
    pendingLists.delete(minionId);
    set((state) => ({
      threadsByMinionId: {
        ...state.threadsByMinionId,
        [minionId]: (state.threadsByMinionId[minionId] ?? []).map((t) =>
          t.id === threadId ? updated : t,
        ),
      },
    }));
    return updated;
  },

  deleteThread: async (minionId, threadId) => {
    const updated = await apiDeleteThread(threadId);
    useMinionsStore.setState((state) => ({
      minions: state.minions.map((m) => m.id !== minionId ? m : {
        ...m, lastMessageAt: updated.lastMessageAt, lastMessagePreview: updated.lastMessagePreview,
      }),
    }));
    pendingLists.delete(minionId);
    let fallbackThreadId: string | undefined;
    set((state) => {
      const remaining = (state.threadsByMinionId[minionId] ?? []).filter(
        (t) => t.id !== threadId,
      );
      const wasActive = state.activeThreadIdByMinionId[minionId] === threadId;
      fallbackThreadId = wasActive
        ? (remaining.find((t) => t.isMain)?.id ?? remaining[0]?.id)
        : state.activeThreadIdByMinionId[minionId];

      return {
        threadsByMinionId: {
          ...state.threadsByMinionId,
          [minionId]: remaining,
        },
        activeThreadIdByMinionId: fallbackThreadId
          ? { ...state.activeThreadIdByMinionId, [minionId]: fallbackThreadId }
          : state.activeThreadIdByMinionId,
        ...forgetThreads(state, [threadId]),
      };
    });
    useBotActivityStore.getState().clearThreadActivity(minionId, threadId);
    if (fallbackThreadId && !(fallbackThreadId in get().messagesByThreadId)) {
      await get().loadMessages(fallbackThreadId);
    }
  },

  sendMessage: async (minionId, threadId, content) => {
    if (pendingSends.has(threadId) || get().streamingByThreadId[threadId]) {
      throw new Error('A reply is already in progress.');
    }
    // Native events may beat the invoke response. Queue only for this send,
    // then replay against its actual message ID after installing the rows.
    const early: (ChatStreamEvent | TeamDelegationEvent)[] = [];
    pendingSends.set(threadId, early);
    let ack;
    try {
      await ensureChatEventSubscription();
      if (pendingSends.get(threadId) !== early) return;
      const provState = useProvidersStore.getState();
      ack = await apiSendMessage(
        threadId,
        content,
        provState.defaultAccountId ?? provState.defaultProviderId,
      );
      if (pendingSends.get(threadId) !== early) return;
    } finally {
      if (pendingSends.get(threadId) === early) pendingSends.delete(threadId);
    }
    pendingLists.delete(minionId);
    pendingPages.delete(threadId);

    set((state) => {
      const prevMsgs = (state.messagesByThreadId[threadId] ?? []).filter(
        (m) => m.id !== ack.userMessage.id && m.id !== ack.assistantMessage.id,
      );
      const prevThreads = state.threadsByMinionId[minionId] ?? [];
      return {
        messagesByThreadId: {
          ...state.messagesByThreadId,
          [threadId]: [...prevMsgs, ack.userMessage, ack.assistantMessage],
        },
        threadsByMinionId: {
          ...state.threadsByMinionId,
          [minionId]: prevThreads.map((t) =>
            t.id === threadId
              ? {
                  ...t,
                  messageCount: t.messageCount + 2,
                  updatedAt: ack.userMessage.createdAt,
                }
              : t,
          ),
        },
        streamingByThreadId: {
          ...state.streamingByThreadId,
          [threadId]: {
            messageId: ack.assistantMessage.id,
            minionId,
            text: '',
            thinking: '',
            toolEvents: [],
          },
        },
      };
    });

    useBotActivityStore
      .getState()
      .onChatStart(minionId, threadId, ack.assistantMessage.id);

    useMinionsStore
      .getState()
      .updateMinionPreview(
        minionId,
        makeSnippet(ack.userMessage.content),
        ack.userMessage.createdAt,
      );
    for (const event of early) {
      if (event.kind === 'upsert') get().handleDelegationEvent(event);
      else get().handleStreamEvent(event);
    }
  },

  stopGeneration: async (threadId) => {
    await apiStopGeneration(threadId);
  },

  handleDelegationEvent: (event) => {
    const { threadId, parentMessageId, delegation } = event;
    if (delegation.parentThreadId !== threadId || delegation.parentMessageId !== parentMessageId) return;
    const pending = pendingSends.get(threadId);
    if (pending) {
      pending.push(event);
      return;
    }
    if (get().streamingByThreadId[threadId]?.messageId !== parentMessageId) return;
    let accepted = false;
    set((state) => {
      const prev = state.delegationsByThreadId[threadId] ?? [];
      const exists = prev.find((d) => d.id === delegation.id);
      if (exists && (exists.completedAt !== null || (exists.status === 'running' && delegation.status === 'queued'))) return state;
      accepted = true;
      const next = exists
        ? prev.map((d) => (d.id === delegation.id ? delegation : d))
        : [...prev, delegation];
      return {
        delegationsByThreadId: {
          ...state.delegationsByThreadId,
          [threadId]: next,
        },
      };
    });
    if (accepted) {
      useBotActivityStore.getState().onDelegationEvent(event);
    }
  },

  handleStreamEvent: (event) => {
    const { threadId, messageId } = event;
    const pending = pendingSends.get(threadId);
    if (pending) {
      pending.push(event);
      return;
    }
    const prevStream = get().streamingByThreadId[threadId];
    if (!prevStream || prevStream.messageId !== messageId || prevStream.minionId !== event.minionId) return;
    useBotActivityStore.getState().onChatEvent(event);
    set((state) => {
      const prevMsgs = state.messagesByThreadId[threadId] ?? [];

      if ((event.kind === 'delta' || event.kind === 'snapshot') && event.delta !== null) {
        const nextText = event.kind === 'snapshot' ? event.delta : prevStream.text + event.delta;
        const nextStream: StreamingBuffer = { ...prevStream, text: nextText };
        return {
          streamingByThreadId: {
            ...state.streamingByThreadId,
            [threadId]: nextStream,
          },
          messagesByThreadId: {
            ...state.messagesByThreadId,
            [threadId]: prevMsgs.map((m) =>
              m.id === messageId ? { ...m, content: nextText } : m,
            ),
          },
        };
      }

      if (event.kind === 'thinking' && event.delta) {
        const nextThinking = prevStream.thinking + event.delta;
        const nextStream: StreamingBuffer = { ...prevStream, thinking: nextThinking };
        return {
          streamingByThreadId: {
            ...state.streamingByThreadId,
            [threadId]: nextStream,
          },
          messagesByThreadId: {
            ...state.messagesByThreadId,
            [threadId]: prevMsgs.map((m) =>
              m.id === messageId ? { ...m, thinking: nextThinking } : m,
            ),
          },
        };
      }

      if (event.kind === 'tool' && event.toolEvent) {
        const incoming: ToolEvent = event.toolEvent;
        const exists = prevStream.toolEvents.some((t) => t.id === incoming.id);
        const nextTools = exists
          ? prevStream.toolEvents.map((t) => (t.id === incoming.id ? incoming : t))
          : [...prevStream.toolEvents, incoming];
        const nextStream: StreamingBuffer = { ...prevStream, toolEvents: nextTools };
        return {
          streamingByThreadId: {
            ...state.streamingByThreadId,
            [threadId]: nextStream,
          },
          messagesByThreadId: {
            ...state.messagesByThreadId,
            [threadId]: prevMsgs.map((m) =>
              m.id === messageId ? { ...m, toolEvents: nextTools } : m,
            ),
          },
        };
      }

      if (event.kind !== 'done' && event.kind !== 'error') return state;
      const nextStreamingMap = { ...state.streamingByThreadId };
      delete nextStreamingMap[threadId];

      const finalMsg: ChatMessage | null = event.message;
      const updatedMsgs = prevMsgs.map((m) => {
        if (m.id !== messageId) return m;
        if (finalMsg) return finalMsg;
        return {
          ...m,
          status: event.kind === 'error' ? ('error' as const) : ('completed' as const),
          errorText: event.error ?? m.errorText,
          completedAt: Date.now(),
        };
      });

      return {
        streamingByThreadId: nextStreamingMap,
        ...pruneInactiveThreads(
          { ...state.messagesByThreadId, [threadId]: updatedMsgs },
          state.delegationsByThreadId,
          state.hasMoreByThreadId, state.nextBeforeByThreadId, nextStreamingMap,
          state.threadAccessOrder, threadId,
        ),
      };
    });

    if (
      (event.kind === 'done' || event.kind === 'error') &&
      event.message &&
      event.message.content.trim()
    ) {
      useMinionsStore
        .getState()
        .updateMinionPreview(
          event.minionId,
          makeSnippet(event.message.content),
          event.message.completedAt ?? Date.now(),
        );
    }
  },

  clearMinionState: (minionId) => {
    pendingLists.delete(minionId);
    useBotActivityStore.getState().clearMinion(minionId);
    set((state) => ({
      threadsByMinionId: withoutKeys(state.threadsByMinionId, [minionId]),
      activeThreadIdByMinionId: withoutKeys(state.activeThreadIdByMinionId, [minionId]),
      ...forgetThreads(state, (state.threadsByMinionId[minionId] ?? []).map((t) => t.id)),
    }));
  },

  reset: () => {
    pendingSends.clear();
    pendingPages.clear();
    pendingLists.clear();
    useBotActivityStore.getState().reset();
    set({
      threadsByMinionId: {},
      activeThreadIdByMinionId: {},
      messagesByThreadId: {},
      delegationsByThreadId: {},
      hasMoreByThreadId: {},
      nextBeforeByThreadId: {},
      loadingOlder: {},
      drafts: {},
      streamingByThreadId: {},
      threadAccessOrder: [],
    });
  },
}));
