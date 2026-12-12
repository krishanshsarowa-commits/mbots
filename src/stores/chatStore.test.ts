import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { memoryNotes, plainText } from '../lib/ownerText';
import {
  ensureChatEventSubscription,
  teardownChatEventSubscription,
  useChatStore,
} from './chatStore';

const reply: api.ChatMessage = {
  id: 'a', threadId: 'thread', role: 'assistant', status: 'streaming', content: '',
  thinking: null, toolEvents: [], providerId: 'codex', modelId: null, errorText: null,
  createdAt: 1, completedAt: null,
};
const event: api.ChatStreamEvent = {
  kind: 'delta', threadId: 'thread', messageId: 'a', minionId: 'm',
  delta: 'First', toolEvent: null, message: null, error: null,
};
const ack: api.SendMessageAck = {
  userMessage: { ...reply, id: 'u', role: 'user', status: 'completed', content: 'Hi' },
  assistantMessage: reply, providerId: 'codex', modelId: null,
};

describe('Conversation lifecycle', () => {
  const chat = useChatStore.getState;
  beforeEach(() => chat().reset());
  afterEach(() => {
    teardownChatEventSubscription();
    vi.restoreAllMocks();
  });

  it('replays events that beat the send response and ignores stale completions', async () => {
    vi.spyOn(api, 'sendMessage').mockImplementation(async () => {
      chat().handleStreamEvent(event);
      chat().handleStreamEvent({ ...event, kind: 'snapshot', delta: '🍵' });
      return ack;
    });
    await chat().sendMessage('m', 'thread', 'Hi');
    expect(chat().messagesByThreadId.thread?.[1]?.content).toBe('🍵');
    chat().handleStreamEvent({ ...event, messageId: 'old', kind: 'done' });
    expect(chat().streamingByThreadId.thread?.text).toBe('🍵');
    chat().handleStreamEvent({ ...event, kind: 'done' });
    chat().handleStreamEvent(event);
    expect(chat().streamingByThreadId.thread).toBeUndefined();
    expect(chat().messagesByThreadId.thread?.[1]?.status).toBe('completed');
  });

  it('handles a failed startup before the first render and releases the buffer', async () => {
    vi.spyOn(api, 'sendMessage').mockImplementation(async () => {
      chat().handleStreamEvent({ ...event, kind: 'error', error: 'Please sign in' });
      return ack;
    });
    await chat().sendMessage('m', 'thread', 'Hi');
    expect(chat().messagesByThreadId.thread?.[1]?.status).toBe('error');
    expect(chat().streamingByThreadId.thread).toBeUndefined();
  });

  it('disposes a native listener that resolves after teardown', async () => {
    const unsubscribe = vi.fn();
    vi.spyOn(api, 'subscribeChatEvents').mockResolvedValue(unsubscribe);
    const pending = ensureChatEventSubscription();
    teardownChatEventSubscription();
    await pending;
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('bounds the cache on creation and clears all associated state on removal', async () => {
    const create = vi.spyOn(api, 'createThread');
    for (let i = 0; i < 12; i++) {
      create.mockResolvedValueOnce({
        id: String(i), title: 'Budget', isMain: false, minionId: 'm',
        createdAt: i, updatedAt: i, cliProvider: null, cliSessionId: null, messageCount: 0,
      });
      await chat().createThread('m', 'Budget');
    }
    expect(chat().threadAccessOrder).toHaveLength(6);
    chat().setDraft('11', 'Confidential');
    chat().clearMinionState('m');
    expect(chat().drafts).toEqual({});
    expect(chat().messagesByThreadId).toEqual({});
    expect(chat().nextBeforeByThreadId).toEqual({});
    expect(chat().threadAccessOrder).toEqual([]);
  });

  it('leaves no stale page or stream when a thread is removed during a load', async () => {
    const side: api.Thread = {
      id: 'thread', minionId: 'm', title: 'Budget', isMain: false,
      createdAt: 1, updatedAt: 1, cliProvider: null, cliSessionId: null, messageCount: 1,
    };
    useChatStore.setState({ threadsByMinionId: { m: [side] } });
    vi.spyOn(api, 'listMessages').mockResolvedValue({ messages: [reply], nextBeforeId: null, hasMore: false });
    const loading = chat().loadMessages('thread');
    chat().clearMinionState('m');
    await loading;
    chat().handleStreamEvent(event);
    expect(chat().messagesByThreadId).toEqual({});
    expect(chat().streamingByThreadId).toEqual({});
  });

  it('keeps file names and internal headers out of notes, tool details and errors', () => {
    const notes = memoryNotes('# Memory — Penny\r\n\r\n## Sales\r\nAsk about pricing.');
    expect(notes).toBe('Sales\nAsk about pricing.');
    expect(plainText('Read AGENTS.md, MEMORY.md, RUN-LOG.md and minion.json'))
      .toBe('Read instructions, memory, activity log and minion details');
    expect(api.formatApiError(new Error('Cannot open MEMORY.md'))).toBe('Cannot open memory');
  });
});
