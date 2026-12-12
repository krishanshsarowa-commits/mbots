import { create } from 'zustand';
import {
  createThread as apiCreateThread,
  deleteThread as apiDeleteThread,
  listMessages as apiListMessages,
  listThreads as apiListThreads,
  renameThread as apiRenameThread,
  sendMessage as apiSendMessage,
  stopGeneration as apiStopGeneration,
  subscribeChatEvents,
  type ChatMessage,
  type ChatStreamEvent,
  type Thread,
  type ToolEvent,
} from '../lib/api';
import { useMinionsStore } from './minionsStore';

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
  hasMoreByThreadId: Record<string, boolean>;
  nextBeforeByThreadId: Record<string, string | null>;
  loadingThreadId: string | null;
  loadingOlderThreadId: string | null;
  streamingByThreadId: Record<string, StreamingBuffer>;
  threadAccessOrder: string[];
  loadThreads: (minionId: string) => Promise<Thread[]>;
  selectThread: (minionId: string, threadId: string) => Promise<void>;
  loadMessages: (threadId: string) => Promise<void>;
  loadOlderMessages: (threadId: string) => Promise<void>;
  createThread: (minionId: string, title: string) => Promise<Thread>;
  renameThread: (minionId: string, threadId: string, title: string) => Promise<Thread>;
  deleteThread: (minionId: string, threadId: string) => Promise<void>;
  sendMessage: (minionId: string, threadId: string, content: string) => Promise<void>;
  stopGeneration: (threadId: string) => Promise<void>;
  handleStreamEvent: (event: ChatStreamEvent) => void;
  clearMinionState: (minionId: string) => void;
  reset: () => void;
}

function makeSnippet(text: string): string {
  const cleaned = text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/^#{1,6}\s+/gm, '');
  const collapsed = cleaned.replace(/\s+/g, ' ').trim();
  return collapsed.length <= 120 ? collapsed : `${collapsed.slice(0, 119)}…`;
}

function pruneInactiveThreads(
  messagesByThreadId: Record<string, ChatMessage[]>,
  hasMoreByThreadId: Record<string, boolean>,
  nextBeforeByThreadId: Record<string, string | null>,
  streamingByThreadId: Record<string, StreamingBuffer>,
  accessOrder: string[],
  keepThreadId: string,
): {
  messagesByThreadId: Record<string, ChatMessage[]>;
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
      hasMoreByThreadId,
      nextBeforeByThreadId,
      threadAccessOrder: nextOrder,
    };
  }

  const nextMsgs = { ...messagesByThreadId };
  const nextHasMore = { ...hasMoreByThreadId };
  const nextBefore = { ...nextBeforeByThreadId };

  for (const candidate of nextOrder) {
    if (Object.keys(nextMsgs).length <= MAX_CACHED_INACTIVE_THREADS) break;
    if (candidate === keepThreadId) continue;
    if (streamingByThreadId[candidate]) continue;
    delete nextMsgs[candidate];
    delete nextHasMore[candidate];
    delete nextBefore[candidate];
  }

  const survivingOrder = nextOrder.filter((id) => id in nextMsgs);
  return {
    messagesByThreadId: nextMsgs,
    hasMoreByThreadId: nextHasMore,
    nextBeforeByThreadId: nextBefore,
    threadAccessOrder: survivingOrder,
  };
}

let unsubscribeHandle: (() => void) | null = null;
let subscribePromise: Promise<void> | null = null;

export function ensureChatEventSubscription(): Promise<void> {
  if (unsubscribeHandle) return Promise.resolve();
  if (subscribePromise) return subscribePromise;
  subscribePromise = subscribeChatEvents((event) => {
    useChatStore.getState().handleStreamEvent(event);
  })
    .then((unsub) => {
      unsubscribeHandle = unsub;
    })
    .finally(() => {
      subscribePromise = null;
    });
  return subscribePromise;
}

export function teardownChatEventSubscription(): void {
  if (unsubscribeHandle) {
    unsubscribeHandle();
    unsubscribeHandle = null;
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  threadsByMinionId: {},
  activeThreadIdByMinionId: {},
  messagesByThreadId: {},
  hasMoreByThreadId: {},
  nextBeforeByThreadId: {},
  loadingThreadId: null,
  loadingOlderThreadId: null,
  streamingByThreadId: {},
  threadAccessOrder: [],

  loadThreads: async (minionId) => {
    const threads = await apiListThreads(minionId);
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

  selectThread: async (minionId, threadId) => {
    set((state) => ({
      activeThreadIdByMinionId: {
        ...state.activeThreadIdByMinionId,
        [minionId]: threadId,
      },
    }));
    await get().loadMessages(threadId);
  },

  loadMessages: async (threadId) => {
    set({ loadingThreadId: threadId });
    try {
      const page = await apiListMessages(threadId, PAGE_SIZE);
      set((state) => {
        const mergedMessages = page.messages.map((msg) => {
          const live = state.streamingByThreadId[threadId];
          if (live && live.messageId === msg.id && msg.status === 'streaming') {
            return {
              ...msg,
              content: live.text || msg.content,
              thinking: live.thinking || msg.thinking,
              toolEvents: live.toolEvents.length > 0 ? live.toolEvents : msg.toolEvents,
            };
          }
          return msg;
        });

        const pruned = pruneInactiveThreads(
          { ...state.messagesByThreadId, [threadId]: mergedMessages },
          { ...state.hasMoreByThreadId, [threadId]: page.hasMore },
          { ...state.nextBeforeByThreadId, [threadId]: page.nextBeforeId },
          state.streamingByThreadId,
          state.threadAccessOrder,
          threadId,
        );

        return {
          ...pruned,
          loadingThreadId:
            state.loadingThreadId === threadId ? null : state.loadingThreadId,
        };
      });
    } catch (err) {
      set((state) => ({
        loadingThreadId:
          state.loadingThreadId === threadId ? null : state.loadingThreadId,
      }));
      throw err;
    }
  },

  loadOlderMessages: async (threadId) => {
    const cursor = get().nextBeforeByThreadId[threadId];
    if (!cursor || get().loadingOlderThreadId === threadId) return;
    set({ loadingOlderThreadId: threadId });
    try {
      const page = await apiListMessages(threadId, PAGE_SIZE, cursor);
      set((state) => {
        const existing = state.messagesByThreadId[threadId] ?? [];
        const existingIds = new Set(existing.map((m) => m.id));
        const older = page.messages.filter((m) => !existingIds.has(m.id));
        return {
          messagesByThreadId: {
            ...state.messagesByThreadId,
            [threadId]: [...older, ...existing],
          },
          hasMoreByThreadId: {
            ...state.hasMoreByThreadId,
            [threadId]: page.hasMore,
          },
          nextBeforeByThreadId: {
            ...state.nextBeforeByThreadId,
            [threadId]: page.nextBeforeId,
          },
          loadingOlderThreadId: null,
        };
      });
    } catch (err) {
      set({ loadingOlderThreadId: null });
      throw err;
    }
  },

  createThread: async (minionId, title) => {
    const created = await apiCreateThread(minionId, title);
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
        messagesByThreadId: {
          ...state.messagesByThreadId,
          [created.id]: [],
        },
        hasMoreByThreadId: {
          ...state.hasMoreByThreadId,
          [created.id]: false,
        },
        nextBeforeByThreadId: {
          ...state.nextBeforeByThreadId,
          [created.id]: null,
        },
      };
    });
    return created;
  },

  renameThread: async (minionId, threadId, title) => {
    const updated = await apiRenameThread(threadId, title);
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
    await apiDeleteThread(threadId);
    let fallbackThreadId: string | undefined;
    set((state) => {
      const remaining = (state.threadsByMinionId[minionId] ?? []).filter(
        (t) => t.id !== threadId,
      );
      const nextMsgs = { ...state.messagesByThreadId };
      delete nextMsgs[threadId];
      const nextStream = { ...state.streamingByThreadId };
      delete nextStream[threadId];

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
        messagesByThreadId: nextMsgs,
        streamingByThreadId: nextStream,
      };
    });
    if (fallbackThreadId && !(fallbackThreadId in get().messagesByThreadId)) {
      await get().loadMessages(fallbackThreadId);
    }
  },

  sendMessage: async (minionId, threadId, content) => {
    await ensureChatEventSubscription();
    const ack = await apiSendMessage(threadId, content);

    set((state) => {
      const prevMsgs = state.messagesByThreadId[threadId] ?? [];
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

    useMinionsStore
      .getState()
      .updateMinionPreview(
        minionId,
        makeSnippet(ack.userMessage.content),
        ack.userMessage.createdAt,
      );
  },

  stopGeneration: async (threadId) => {
    await apiStopGeneration(threadId);
  },

  handleStreamEvent: (event) => {
    set((state) => {
      const { threadId, messageId, minionId } = event;
      const prevStream = state.streamingByThreadId[threadId] ?? {
        messageId,
        minionId,
        text: '',
        thinking: '',
        toolEvents: [],
      };
      const prevMsgs = state.messagesByThreadId[threadId] ?? [];

      if (event.kind === 'delta' && event.delta) {
        const nextText = prevStream.text + event.delta;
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

      // done or error: clear active streaming buffer and commit finalized message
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
        messagesByThreadId: {
          ...state.messagesByThreadId,
          [threadId]: updatedMsgs,
        },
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
    set((state) => {
      const removedThreads = state.threadsByMinionId[minionId] ?? [];
      const nextThreads = { ...state.threadsByMinionId };
      delete nextThreads[minionId];
      const nextActive = { ...state.activeThreadIdByMinionId };
      delete nextActive[minionId];
      const nextMsgs = { ...state.messagesByThreadId };
      const nextStream = { ...state.streamingByThreadId };
      for (const t of removedThreads) {
        delete nextMsgs[t.id];
        delete nextStream[t.id];
      }
      return {
        threadsByMinionId: nextThreads,
        activeThreadIdByMinionId: nextActive,
        messagesByThreadId: nextMsgs,
        streamingByThreadId: nextStream,
      };
    });
  },

  reset: () => {
    set({
      threadsByMinionId: {},
      activeThreadIdByMinionId: {},
      messagesByThreadId: {},
      hasMoreByThreadId: {},
      nextBeforeByThreadId: {},
      loadingThreadId: null,
      loadingOlderThreadId: null,
      streamingByThreadId: {},
      threadAccessOrder: [],
    });
  },
}));
