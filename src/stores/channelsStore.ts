import { wordPreview } from '../lib/ownerText';
import { create } from 'zustand';
import {
  createChannel as apiCreateChannel,
  deleteChannel as apiDeleteChannel,
  listChannelMessages as apiListChannelMessages,
  listChannels as apiListChannels,
  sendChannelMessage as apiSendChannelMessage,
  stopChannelGeneration as apiStopChannelGeneration,
  subscribeChannelEvents,
  updateChannel as apiUpdateChannel,
  type Channel,
  type ChannelMessage,
  type ChannelStreamEvent,
  type CreateChannelInput,
  type ToolEvent,
  type UpdateChannelInput,
} from '../lib/api';
import { useToastStore } from './toastStore';
import { useProvidersStore } from './providersStore';
import { useBotActivityStore } from './botActivityStore';

const PAGE_SIZE = 50;
const MAX_CACHED_INACTIVE_CHANNELS = 6;

export interface ChannelsState {
  channels: Channel[];
  selectedChannelId: string | null;
  loaded: boolean;
  messagesByChannelId: Record<string, ChannelMessage[]>;
  hasMoreByChannelId: Record<string, boolean>;
  nextBeforeByChannelId: Record<string, string | null>;
  loadingOlder: Record<string, boolean>;
  activeChannelIds: Record<string, boolean>;
  drafts: Record<string, string>;
  channelAccessOrder: string[];
  setDraft: (channelId: string, draft: string) => void;
  loadChannels: () => Promise<Channel[]>;
  selectChannel: (id: string | null) => void;
  createChannel: (input: CreateChannelInput) => Promise<Channel>;
  updateChannel: (input: UpdateChannelInput) => Promise<Channel>;
  deleteChannel: (id: string) => Promise<void>;
  loadChannelMessages: (channelId: string) => Promise<void>;
  loadOlderChannelMessages: (channelId: string) => Promise<void>;
  sendChannelMessage: (channelId: string, content: string) => Promise<void>;
  stopChannelGeneration: (channelId: string) => Promise<void>;
  handleChannelEvent: (event: ChannelStreamEvent) => void;
  removeMinionFromChannels: (minionId: string) => void;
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

function withoutKeys<T>(map: Record<string, T>, ids: string[]): Record<string, T> {
  const next = { ...map };
  for (const id of ids) delete next[id];
  return next;
}

function pruneInactiveChannels(
  messagesByChannelId: Record<string, ChannelMessage[]>,
  hasMoreByChannelId: Record<string, boolean>,
  nextBeforeByChannelId: Record<string, string | null>,
  activeChannelIds: Record<string, boolean>,
  accessOrder: string[],
  keepChannelId: string,
) {
  const nextOrder = [
    ...accessOrder.filter((id) => id !== keepChannelId),
    keepChannelId,
  ];
  if (Object.keys(messagesByChannelId).length <= MAX_CACHED_INACTIVE_CHANNELS) {
    return {
      messagesByChannelId,
      hasMoreByChannelId,
      nextBeforeByChannelId,
      channelAccessOrder: nextOrder,
    };
  }
  const nextMsgs = { ...messagesByChannelId };
  const nextHasMore = { ...hasMoreByChannelId };
  const nextBefore = { ...nextBeforeByChannelId };
  const selected = useChannelsStore.getState().selectedChannelId;
  for (const candidate of nextOrder) {
    if (Object.keys(nextMsgs).length <= MAX_CACHED_INACTIVE_CHANNELS) break;
    if (candidate === keepChannelId || candidate === selected || activeChannelIds[candidate] || pendingChannelSends.has(candidate)) continue;
    delete nextMsgs[candidate];
    delete nextHasMore[candidate];
    delete nextBefore[candidate];
  }
  return {
    messagesByChannelId: nextMsgs,
    hasMoreByChannelId: nextHasMore,
    nextBeforeByChannelId: nextBefore,
    channelAccessOrder: nextOrder.filter((id) => id in nextMsgs),
  };
}

let channelSubGeneration = 0;
let channelUnsub: (() => void) | null = null;
let channelSubPromise: Promise<void> | null = null;
const activeTurns = new Map<string, string>();
let listGeneration = 0;
const pendingChannelPages = new Map<string, symbol>();
const pendingChannelSends = new Map<string, ChannelStreamEvent[]>();

export function ensureChannelEventSubscription(): Promise<void> {
  if (channelUnsub) return Promise.resolve();
  if (channelSubPromise) return channelSubPromise;
  const gen = channelSubGeneration;
  channelSubPromise = subscribeChannelEvents((ev) => {
    if (gen === channelSubGeneration) {
      useChannelsStore.getState().handleChannelEvent(ev);
    }
  })
    .then((unsub) => {
      if (gen === channelSubGeneration) channelUnsub = unsub;
      else unsub();
    })
    .finally(() => {
      if (gen === channelSubGeneration) channelSubPromise = null;
    });
  return channelSubPromise;
}

export function teardownChannelEventSubscription(): void {
  channelSubGeneration += 1;
  channelSubPromise = null;
  if (channelUnsub) {
    channelUnsub();
    channelUnsub = null;
  }
}

export const useChannelsStore = create<ChannelsState>((set, get) => ({
  channels: [],
  selectedChannelId: null,
  loaded: false,
  messagesByChannelId: {},
  hasMoreByChannelId: {},
  nextBeforeByChannelId: {},
  loadingOlder: {},
  activeChannelIds: {},
  drafts: {},
  channelAccessOrder: [],

  setDraft: (channelId, draft) =>
    set((state) => ({
      drafts: draft
        ? { ...state.drafts, [channelId]: draft }
        : withoutKeys(state.drafts, [channelId]),
    })),

  loadChannels: async () => {
    const generation = ++listGeneration;
    const channels = await apiListChannels();
    if (generation !== listGeneration) return get().channels;
    set((state) => ({
      channels,
      selectedChannelId:
        state.selectedChannelId && channels.some((c) => c.id === state.selectedChannelId)
          ? state.selectedChannelId
          : null,
      loaded: true,
    }));
    return channels;
  },

  selectChannel: (id) => {
    set({ selectedChannelId: id });
  },

  createChannel: async (input) => {
    const created = await apiCreateChannel(input);
    listGeneration++;
    set((state) => ({
      channels: [created, ...state.channels],
      selectedChannelId: created.id,
      ...pruneInactiveChannels(
        { ...state.messagesByChannelId, [created.id]: [] },
        { ...state.hasMoreByChannelId, [created.id]: false },
        { ...state.nextBeforeByChannelId, [created.id]: null },
        state.activeChannelIds, state.channelAccessOrder, created.id,
      ),
      loaded: true,
    }));
    return created;
  },

  updateChannel: async (input) => {
    const updated = await apiUpdateChannel(input);
    listGeneration++;
    set((state) => ({
      channels: state.channels.map((c) => (c.id === updated.id ? updated : c)),
    }));
    return updated;
  },

  deleteChannel: async (id) => {
    await apiDeleteChannel(id);
    listGeneration++;
    activeTurns.delete(id);
    pendingChannelPages.delete(id);
    pendingChannelSends.delete(id);
    useBotActivityStore.getState().clearChannelActivity(id);
    set((state) => ({
      channels: state.channels.filter((c) => c.id !== id),
      selectedChannelId: state.selectedChannelId === id ? null : state.selectedChannelId,
      messagesByChannelId: withoutKeys(state.messagesByChannelId, [id]),
      hasMoreByChannelId: withoutKeys(state.hasMoreByChannelId, [id]),
      nextBeforeByChannelId: withoutKeys(state.nextBeforeByChannelId, [id]),
      loadingOlder: withoutKeys(state.loadingOlder, [id]),
      activeChannelIds: withoutKeys(state.activeChannelIds, [id]),
      drafts: withoutKeys(state.drafts, [id]),
      channelAccessOrder: state.channelAccessOrder.filter((cid) => cid !== id),
    }));
  },

  loadChannelMessages: async (channelId) => {
    const state = get();
    if (state.messagesByChannelId[channelId]) {
      set({
        channelAccessOrder: [
          ...state.channelAccessOrder.filter((id) => id !== channelId),
          channelId,
        ],
      });
      return;
    }
    const req = Symbol();
    pendingChannelPages.set(channelId, req);
    try {
      const page = await apiListChannelMessages(channelId, PAGE_SIZE);
      if (pendingChannelPages.get(channelId) !== req) return;
      set((s) =>
        pruneInactiveChannels(
          { ...s.messagesByChannelId, [channelId]: page.messages },
          { ...s.hasMoreByChannelId, [channelId]: page.hasMore },
          { ...s.nextBeforeByChannelId, [channelId]: page.nextBeforeId },
          s.activeChannelIds,
          s.channelAccessOrder,
          channelId,
        ),
      );
    } finally {
      if (pendingChannelPages.get(channelId) === req) pendingChannelPages.delete(channelId);
    }
  },

  loadOlderChannelMessages: async (channelId) => {
    const cursor = get().nextBeforeByChannelId[channelId];
    if (!cursor || get().loadingOlder[channelId]) return;
    set((s) => ({ loadingOlder: { ...s.loadingOlder, [channelId]: true } }));
    try {
      const page = await apiListChannelMessages(channelId, PAGE_SIZE, cursor);
      set((s) => {
        const existing = s.messagesByChannelId[channelId];
        if (!existing || s.nextBeforeByChannelId[channelId] !== cursor) return s;
        return {
          messagesByChannelId: {
            ...s.messagesByChannelId,
            [channelId]: [...page.messages, ...existing],
          },
          hasMoreByChannelId: { ...s.hasMoreByChannelId, [channelId]: page.hasMore },
          nextBeforeByChannelId: { ...s.nextBeforeByChannelId, [channelId]: page.nextBeforeId },
        };
      });
    } finally {
      set((s) => ({ loadingOlder: withoutKeys(s.loadingOlder, [channelId]) }));
    }
  },

  sendChannelMessage: async (channelId, content) => {
    if (pendingChannelSends.has(channelId) || get().activeChannelIds[channelId]) {
      throw new Error('Teammates are still replying in this channel.');
    }
    const early: ChannelStreamEvent[] = [];
    pendingChannelSends.set(channelId, early);
    let ack;
    try {
      await ensureChannelEventSubscription();
      if (pendingChannelSends.get(channelId) !== early) return;
      const provState = useProvidersStore.getState();
      ack = await apiSendChannelMessage(
        channelId,
        content,
        provState.defaultAccountId ?? provState.defaultProviderId,
      );
      if (pendingChannelSends.get(channelId) !== early) return;
    } finally {
      if (pendingChannelSends.get(channelId) === early) pendingChannelSends.delete(channelId);
    }
    pendingChannelPages.delete(channelId);
    activeTurns.set(channelId, ack.userMessage.id);

    set((state) => {
      const prev = (state.messagesByChannelId[channelId] ?? []).filter(
        (m) => m.id !== ack.userMessage.id,
      );
      const updatedChannels = state.channels
        .map((c) =>
          c.id === channelId
            ? {
                ...c,
                lastMessagePreview: makeSnippet(ack.userMessage.content),
                lastMessageAt: ack.userMessage.createdAt,
                updatedAt: ack.userMessage.createdAt,
              }
            : c,
        )
        .sort((a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt));

      return {
        channels: updatedChannels,
        messagesByChannelId: {
          ...state.messagesByChannelId,
          [channelId]: [...prev, ack.userMessage],
        },
        activeChannelIds: {
          ...state.activeChannelIds,
          [channelId]: true,
        },
      };
    });

    for (const ev of early) {
      get().handleChannelEvent(ev);
    }
  },

  stopChannelGeneration: async (channelId) => {
    await apiStopChannelGeneration(channelId);
  },

  handleChannelEvent: (event) => {
    const { channelId, messageId } = event;
    const pending = pendingChannelSends.get(channelId);
    if (pending) {
      pending.push(event);
      return;
    }

    if (activeTurns.get(channelId) !== event.turnId || !activeTurns.has(channelId)) return;
    if (event.message && (event.message.channelId !== channelId || event.message.id !== messageId ||
      event.message.senderMinionId !== event.minionId || event.message.senderType !== 'minion')) return;
    if (event.kind === 'error' && !messageId) {
      useToastStore.getState().showToast(event.error ?? 'Could not finish this reply.');
      return;
    }
    if (event.kind === 'wave_done') {
      activeTurns.delete(channelId);
      useBotActivityStore.getState().onChannelEvent(event);
      set((state) => ({
        activeChannelIds: withoutKeys(state.activeChannelIds, [channelId]),
      }));
      return;
    }

    let accepted = false;
    set((state) => {
      const prevMsgs = state.messagesByChannelId[channelId] ?? [];

      if (event.kind === 'start' && event.message) {
        if (prevMsgs.some((m) => m.id === messageId)) return state;
        accepted = true;
        return {
          activeChannelIds: { ...state.activeChannelIds, [channelId]: true },
          messagesByChannelId: {
            ...state.messagesByChannelId,
            [channelId]: [...prevMsgs, event.message],
          },
        };
      }

      if (!messageId) return state;
      const current = prevMsgs.find((m) => m.id === messageId);
      if (current && (current.status !== 'streaming' || current.senderMinionId !== event.minionId)) return state;
      if (!current && !event.message) return state;

      if ((event.kind === 'delta' || event.kind === 'snapshot') && event.delta !== null) {
        accepted = true;
        return {
          messagesByChannelId: {
            ...state.messagesByChannelId,
            [channelId]: prevMsgs.map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    content: event.kind === 'snapshot' ? event.delta! : m.content + event.delta!,
                  }
                : m,
            ),
          },
        };
      }

      if (event.kind === 'thinking') {
        accepted = true;
        if (!event.delta) return state;
        return {
          messagesByChannelId: {
            ...state.messagesByChannelId,
            [channelId]: prevMsgs.map((m) =>
              m.id === messageId
                ? { ...m, thinking: (m.thinking ?? '') + event.delta }
                : m,
            ),
          },
        };
      }

      if (event.kind === 'tool' && event.toolEvent) {
        accepted = true;
        const incoming: ToolEvent = event.toolEvent;
        return {
          messagesByChannelId: {
            ...state.messagesByChannelId,
            [channelId]: prevMsgs.map((m) => {
              if (m.id !== messageId) return m;
              const exists = m.toolEvents.some((t) => t.id === incoming.id);
              const nextTools = exists
                ? m.toolEvents.map((t) => (t.id === incoming.id ? incoming : t))
                : [...m.toolEvents, incoming];
              return { ...m, toolEvents: nextTools };
            }),
          },
        };
      }

      if (event.kind === 'done' || event.kind === 'error') {
        accepted = true;
        const finalMsg = event.message;
        const nextMsgs = prevMsgs.map((m) => {
          if (m.id !== messageId) return m;
          if (finalMsg) return finalMsg;
          return {
            ...m,
            status: event.kind === 'error' ? ('error' as const) : ('completed' as const),
            errorText: event.error ?? m.errorText,
            completedAt: Date.now(),
          };
        });

        if (!current && finalMsg) nextMsgs.push(finalMsg);
        let nextChannels = state.channels;
        if (finalMsg && finalMsg.content.trim()) {
          const preview = makeSnippet(`${finalMsg.senderName}: ${finalMsg.content}`);
          const ts = finalMsg.completedAt ?? Date.now();
          nextChannels = state.channels
            .map((c) =>
              c.id === channelId
                ? { ...c, lastMessagePreview: preview, lastMessageAt: ts, updatedAt: ts }
                : c,
            )
            .sort((a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt));
        }

        return {
          channels: nextChannels,
          messagesByChannelId: {
            ...state.messagesByChannelId,
            [channelId]: nextMsgs,
          },
        };
      }

      return state;
    });
    if (accepted) {
      useBotActivityStore.getState().onChannelEvent(event);
    }
  },

  removeMinionFromChannels: (minionId) => {
    set((state) => ({
      channels: state.channels.map((c) => ({
        ...c,
        memberIds: c.memberIds.filter((id) => id !== minionId),
      })),
    }));
  },

  reset: () => {
    listGeneration++;
    activeTurns.clear();
    pendingChannelPages.clear();
    pendingChannelSends.clear();
    useBotActivityStore.getState().reset();
    set({
      channels: [],
      selectedChannelId: null,
      loaded: false,
      messagesByChannelId: {},
      hasMoreByChannelId: {},
      nextBeforeByChannelId: {},
      loadingOlder: {},
      activeChannelIds: {},
      drafts: {},
      channelAccessOrder: [],
    });
  },
}));
