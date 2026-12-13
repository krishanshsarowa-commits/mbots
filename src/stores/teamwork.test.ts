import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { plainText, wordPreview } from '../lib/ownerText';
import { teardownChannelEventSubscription, useChannelsStore } from './channelsStore';
import { teardownChatEventSubscription, useChatStore } from './chatStore';

const channels = useChannelsStore.getState;
const chat = useChatStore.getState;
const hire = (name: string) =>
  api.createMinion({ name, roleId: 'sales', characterId: 'mochi', paletteId: 'mint' });

describe('Team event ordering and cancellation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    channels().reset();
    chat().reset();
    api.resetBrowserApiState();
  });

  afterEach(() => {
    teardownChannelEventSubscription();
    teardownChatEventSubscription();
    api.resetBrowserApiState();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('replays only the acknowledged turn, accepts early failures, and ignores deleted channels', async () => {
    const member = await hire('Nova');
    const { id } = await channels().createChannel({ name: 'Sales', memberIds: [member.id] });
    const send = api.sendChannelMessage;
    let early: api.ChannelStreamEvent;
    vi.spyOn(api, 'sendChannelMessage').mockImplementation(async (...args) => {
      const ack = await send(...args);
      const message: api.ChannelMessage = {
        ...ack.userMessage, id: 'reply', senderType: 'minion', senderMinionId: member.id,
        senderName: member.name, status: 'error', content: '', errorText: 'Please sign in.',
      };
      early = {
        kind: 'error', channelId: id, messageId: message.id, turnId: ack.userMessage.id,
        minionId: member.id, message, error: message.errorText, delta: null, toolEvent: null,
      };
      channels().handleChannelEvent({ ...early, kind: 'wave_done', turnId: 'previous' });
      channels().handleChannelEvent(early);
      channels().selectChannel(null);
      return ack;
    });
    const first = channels().sendChannelMessage(id, 'Hi');
    await expect(channels().sendChannelMessage(id, 'Again')).rejects.toThrow(/still replying/);
    await first;
    expect(channels().selectedChannelId).toBeNull();
    expect(channels().activeChannelIds[id]).toBe(true);
    expect(channels().messagesByChannelId[id]?.[1]?.status).toBe('error');
    await channels().deleteChannel(id);
    channels().handleChannelEvent({ ...early!, kind: 'start' });
    expect(channels().messagesByChannelId[id]).toBeUndefined();
    expect(channels().activeChannelIds[id]).toBeUndefined();
  });

  it('keeps a wide wave active through its last reply and stops pending work', async () => {
    const members = await Promise.all(['Jo', 'Nova', 'Nova Crew', 'Lee', 'Anna'].map(hire));
    const { id } = await channels().createChannel({ name: 'Sales', memberIds: members.map((m) => m.id) });
    await channels().sendChannelMessage(id, '@team');
    await vi.advanceTimersByTimeAsync(130);
    expect(channels().activeChannelIds[id]).toBe(true);
    await channels().stopChannelGeneration(id);
    await vi.runAllTimersAsync();
    const messages = channels().messagesByChannelId[id]!;
    expect(messages.some((m) => m.status === 'stopped')).toBe(true);
    expect(messages.some((m) => m.status === 'streaming')).toBe(false);
    expect((await api.listChannelMessages(id)).messages).toEqual(messages);
    const next = await api.sendChannelMessage(id, 'İ K `@Jo`\n~~~~\n@Lee\n~~~~\nα@Anna @Nova Crew');
    expect(next.targetMinionIds).toEqual([members[2]!.id]);
    await expect(api.updateChannel({ id, name: 'x'.repeat(61), memberIds: [members[0]!.id] })).rejects.toThrow(/60/);
  });

  it('cancels planned handoffs when a member leaves the channel', async () => {
    const first = await hire('Nova');
    const next = await hire('Jo');
    const { id } = await channels().createChannel({ name: 'Sales', memberIds: [first.id, next.id] });
    await channels().sendChannelMessage(id, '@Nova review');
    await vi.advanceTimersByTimeAsync(40);
    await channels().updateChannel({ id, name: 'Sales', memberIds: [first.id] });
    await vi.runAllTimersAsync();
    const page = await api.listChannelMessages(id);
    expect(page.messages.map((m) => m.status)).toEqual(['completed', 'stopped']);
    expect(channels().activeChannelIds[id]).toBeUndefined();
  });

  it('buffers early delegation updates, stops queued work and rejects stale parent messages', async () => {
    const lead = await hire('Lead');
    const report = await hire('Nova');
    await api.setMinionManager(report.id, lead.id);
    const thread = (await api.listThreads(lead.id))[0]!;
    const send = api.sendMessage;
    let event: api.TeamDelegationEvent;
    vi.spyOn(api, 'sendMessage').mockImplementation(async (...args) => {
      const ack = await send(...args);
      const parentMessageId = ack.assistantMessage.id;
      const [record] = await api.listThreadDelegations(thread.id, [parentMessageId]);
      event = { kind: 'upsert', threadId: thread.id, parentMessageId, delegation: record! };
      chat().handleDelegationEvent(event);
      expect(chat().delegationsByThreadId[thread.id]).toBeUndefined();
      return ack;
    });
    await chat().sendMessage(lead.id, thread.id, 'Review');
    expect(chat().delegationsByThreadId[thread.id]?.[0]?.status).toBe('queued');
    await chat().stopGeneration(thread.id);
    chat().handleDelegationEvent(event!);
    expect(chat().delegationsByThreadId[thread.id]?.[0]?.status).toBe('stopped');
    expect(await api.listThreadDelegations(thread.id, ['different'])).toEqual([]);
    expect(await api.listThreadDelegations(thread.id, [event!.parentMessageId]))
      .toEqual(chat().delegationsByThreadId[thread.id]);
  });

  it('keeps internal instructions out of previews and preserves words and emoji', () => {
    expect(plainText('## Update\n[[delegate to="Nova"]]hidden[[/delegate]]DAG'))
      .toBe('Update\nreporting structure');
    expect(wordPreview('🍵 Launch schedule tomorrow', 14)).toBe('🍵 Launch…');
  });
});
