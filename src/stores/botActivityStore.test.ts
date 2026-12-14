import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionApproval, AutomationRun, CliProviderStatus } from '../lib/api';
import {
  SLEEP_AFTER_MS,
  SUCCESS_SMILE_MS,
  useBotActivityStore,
} from './botActivityStore';

const READY_PROVIDERS: CliProviderStatus[] = [
  {
    id: 'codex',
    name: 'Codex',
    binaryPath: '/usr/bin/codex',
    installed: true,
    signedIn: true,
    ready: true,
    version: '1.0',
    statusNote: 'Ready',
    models: ['gpt-5'],
    installHint: '',
    loginCommand: '',
  },
];

const NO_READY_PROVIDERS: CliProviderStatus[] = [
  {
    ...READY_PROVIDERS[0]!,
    installed: false,
    signedIn: false,
    ready: false,
    statusNote: 'Not installed',
  },
];

function makeApproval(overrides: Partial<ActionApproval>): ActionApproval {
  return {
    id: 'ap-1',
    threadId: 't-1',
    channelId: null,
    messageId: 'm-1',
    minionId: 'bot-bramble',
    minionName: 'Bramble',
    minionRoleName: 'Sales Executive',
    minionCharacterId: 'bramble',
    minionPaletteId: 'sky',
    appId: 'app-gmail',
    appName: 'Gmail',
    appIconKey: 'mail',
    toolName: 'gmail_send_email',
    actionTitle: 'Send Email',
    riskLevel: 'send',
    summaryFields: [],
    argumentsJson: '{}',
    status: 'pending',
    decisionNote: null,
    resultSummary: null,
    createdAt: Date.now(),
    decidedAt: null,
    completedAt: null,
    ...overrides,
  };
}

function makeRun(overrides: Partial<AutomationRun>): AutomationRun {
  return {
    id: 'run-1',
    automationId: 'auto-1',
    minionId: 'bot-bramble',
    minionName: 'Bramble',
    minionRoleName: 'Sales Executive',
    minionCharacterId: 'bramble',
    minionPaletteId: 'sky',
    automationName: 'Daily Digest',
    triggerKind: 'scheduled',
    status: 'running',
    providerId: 'codex',
    modelId: null,
    usedBackupModel: false,
    backupReason: null,
    finishCheckPassed: null,
    finishCheckSummary: null,
    retryCount: 0,
    summaryMarkdown: '',
    threadId: 't-1',
    messageId: null,
    errorText: null,
    acknowledgedAt: null,
    startedAt: Date.now(),
    completedAt: null,
    ...overrides,
  };
}

function exprOf(id: string) {
  return useBotActivityStore.getState().expressionByMinionId[id] ?? 'idle';
}

describe('botActivityStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
    useBotActivityStore.getState().reset();
  });

  afterEach(() => {
    useBotActivityStore.getState().reset();
    vi.useRealTimers();
  });

  it('enforces priority waiting > working > thinking > error > success > sleeping > idle', () => {
    const store = useBotActivityStore.getState();
    store.syncEnvironment({
      minions: [{ id: 'bot-1', providerId: null, modelId: null }],
      providers: READY_PROVIDERS,
      providersLoaded: true,
      defaultProviderId: 'codex',
      defaultModels: {},
      appsLoaded: true,
    });

    // Starts idle, sleeps after 15m
    expect(exprOf('bot-1')).toBe('idle');
    vi.advanceTimersByTime(SLEEP_AFTER_MS);
    expect(exprOf('bot-1')).toBe('sleeping');

    // Thinking wakes immediately (uses event.kind only, even with null delta)
    store.onChatStart('bot-1', 't-1', 'm-1');
    store.onChatEvent({
      kind: 'thinking',
      threadId: 't-1',
      minionId: 'bot-1',
      messageId: 'm-1',
      delta: null,
      toolEvent: null,
      message: null,
      error: null,
    });
    expect(exprOf('bot-1')).toBe('thinking');

    // Concurrent working job beats thinking
    store.onAutomationEvent({
      kind: 'run_started',
      run: makeRun({ id: 'run-a', minionId: 'bot-1', status: 'running', completedAt: null }),
    });
    expect(exprOf('bot-1')).toBe('working');

    // Pending approval beats working
    store.onApprovalEvent(makeApproval({ id: 'ap-1', minionId: 'bot-1', status: 'pending' }));
    expect(exprOf('bot-1')).toBe('waiting');

    // Second approval (in a channel) arrives; declining first keeps waiting active
    store.onApprovalEvent(
      makeApproval({
        id: 'ap-2',
        minionId: 'bot-1',
        threadId: null,
        channelId: 'ch-1',
        status: 'pending',
      }),
    );
    store.onApprovalEvent(makeApproval({ id: 'ap-1', minionId: 'bot-1', status: 'declined' }));
    expect(exprOf('bot-1')).toBe('waiting');

    // Automation finishes while ap-2 is still pending -> waiting STILL holds
    store.onAutomationEvent({
      kind: 'run_updated',
      run: makeRun({
        id: 'run-a',
        minionId: 'bot-1',
        status: 'completed',
        completedAt: Date.now(),
      }),
    });
    expect(exprOf('bot-1')).toBe('waiting');

    // Decline second approval -> falls back to thinking (m-1 is still thinking)
    store.onApprovalEvent(
      makeApproval({
        id: 'ap-2',
        minionId: 'bot-1',
        threadId: null,
        channelId: 'ch-1',
        status: 'declined',
      }),
    );
    expect(exprOf('bot-1')).toBe('thinking');

    // Delta switches m-1 from thinking to working
    store.onChatEvent({
      kind: 'delta',
      threadId: 't-1',
      minionId: 'bot-1',
      messageId: 'm-1',
      delta: 'Drafting…',
      toolEvent: null,
      message: null,
      error: null,
    });
    expect(exprOf('bot-1')).toBe('working');

    // Error on m-1 -> error beats any lingering success window
    store.onChatEvent({
      kind: 'error',
      threadId: 't-1',
      minionId: 'bot-1',
      messageId: 'm-1',
      delta: null,
      toolEvent: null,
      message: null,
      error: 'Provider timeout',
    });
    expect(exprOf('bot-1')).toBe('error');

    // Unrelated task success on thread t-2 does NOT clear error on thread t-1
    store.onChatStart('bot-1', 't-2', 'm-2');
    expect(exprOf('bot-1')).toBe('working');
    store.onChatEvent({
      kind: 'done',
      threadId: 't-2',
      minionId: 'bot-1',
      messageId: 'm-2',
      delta: null,
      toolEvent: null,
      message: null,
      error: null,
    });
    expect(exprOf('bot-1')).toBe('error');

    // Retrying thread t-1 clears error on t-1, and confirmed completion smiles for 2s
    store.onChatStart('bot-1', 't-1', 'm-3');
    expect(exprOf('bot-1')).toBe('working');
    store.onChatEvent({
      kind: 'done',
      threadId: 't-1',
      minionId: 'bot-1',
      messageId: 'm-3',
      delta: null,
      toolEvent: null,
      message: null,
      error: null,
    });
    expect(exprOf('bot-1')).toBe('success');

    // 1ms before 2s boundary -> still smiling
    vi.advanceTimersByTime(SUCCESS_SMILE_MS - 1);
    expect(exprOf('bot-1')).toBe('success');

    // Exactly at 2s boundary -> returns to idle
    vi.advanceTimersByTime(1);
    expect(exprOf('bot-1')).toBe('idle');
  });

  it('never smiles on stop, cancel, decline, or historical sync, and ignores late/duplicate events', () => {
    const store = useBotActivityStore.getState();

    // Historical completed runs never trigger a smile
    store.syncAutomationRuns([
      makeRun({
        id: 'hist-1',
        minionId: 'bot-1',
        status: 'completed',
        completedAt: Date.now() - 60_000,
      }),
    ]);
    expect(exprOf('bot-1')).toBe('idle');

    // Stopped chat + running child delegation -> neither bot smiles
    store.onChatStart('bot-mgr', 't-1', 'm-parent');
    store.onDelegationEvent({
      kind: 'upsert',
      threadId: 't-1',
      parentMessageId: 'm-parent',
      delegation: {
        id: 'del-1',
        parentThreadId: 't-1',
        parentMessageId: 'm-parent',
        fromMinionId: 'bot-mgr',
        toMinionId: 'bot-worker',
        toMinionName: 'Bramble',
        toRoleName: 'Sales',
        toCharacterId: 'bramble',
        toPaletteId: 'sky',
        task: 'Draft',
        result: '',
        thinking: null,
        status: 'running',
        providerId: 'codex',
        modelId: null,
        errorText: null,
        depth: 1,
        createdAt: Date.now(),
        completedAt: null,
      },
    });
    expect(exprOf('bot-mgr')).toBe('working');
    expect(exprOf('bot-worker')).toBe('working');

    store.onChatEvent({
      kind: 'done',
      threadId: 't-1',
      minionId: 'bot-mgr',
      messageId: 'm-parent',
      delta: null,
      toolEvent: null,
      message: {
        id: 'm-parent',
        threadId: 't-1',
        role: 'assistant',
        content: 'Partial',
        thinking: null,
        toolEvents: [],
        status: 'stopped',
        providerId: 'codex',
        modelId: null,
        errorText: null,
        createdAt: Date.now(),
        completedAt: Date.now(),
      },
      error: null,
    });
    expect(exprOf('bot-mgr')).toBe('idle');
    expect(exprOf('bot-worker')).toBe('idle');

    // Late delta or duplicate done for already-stopped message is ignored
    store.onChatEvent({
      kind: 'delta',
      threadId: 't-1',
      minionId: 'bot-mgr',
      messageId: 'm-parent',
      delta: 'late chunk',
      toolEvent: null,
      message: null,
      error: null,
    });
    store.onChatEvent({
      kind: 'done',
      threadId: 't-1',
      minionId: 'bot-mgr',
      messageId: 'm-parent',
      delta: null,
      toolEvent: null,
      message: null,
      error: null,
    });
    expect(exprOf('bot-mgr')).toBe('idle');

    // Cancelled approval never smiles, and late pending event for it is ignored
    store.onApprovalEvent(makeApproval({ id: 'ap-cancel', minionId: 'bot-1', status: 'pending' }));
    expect(exprOf('bot-1')).toBe('waiting');
    store.onApprovalEvent(makeApproval({ id: 'ap-cancel', minionId: 'bot-1', status: 'cancelled' }));
    expect(exprOf('bot-1')).toBe('idle');
    store.onApprovalEvent(makeApproval({ id: 'ap-cancel', minionId: 'bot-1', status: 'pending' }));
    expect(exprOf('bot-1')).toBe('idle');

    // Declining an approval during an active chat turn prevents the wrapping reply from smiling
    store.onChatStart('bot-decline', 't-decline', 'm-decline');
    store.onApprovalEvent(
      makeApproval({
        id: 'ap-decline-turn',
        minionId: 'bot-decline',
        threadId: 't-decline',
        messageId: 'm-decline',
        status: 'pending',
      }),
    );
    expect(exprOf('bot-decline')).toBe('waiting');
    store.onApprovalEvent(
      makeApproval({
        id: 'ap-decline-turn',
        minionId: 'bot-decline',
        threadId: 't-decline',
        messageId: 'm-decline',
        status: 'declined',
      }),
    );
    store.onChatEvent({
      kind: 'done',
      threadId: 't-decline',
      minionId: 'bot-decline',
      messageId: 'm-decline',
      delta: null,
      toolEvent: null,
      message: null,
      error: null,
    });
    expect(exprOf('bot-decline')).toBe('idle');
  });

  it('sleeps only after 15m of observed inactivity once known, never on setup failure, and uses one shared timer', () => {
    const store = useBotActivityStore.getState();

    // Missing/unready provider -> NEVER sleeps even after 30 minutes
    store.syncEnvironment({
      minions: [
        { id: 'bot-a', providerId: null, modelId: null },
        { id: 'bot-b', providerId: null, modelId: null },
      ],
      providers: NO_READY_PROVIDERS,
      providersLoaded: true,
      defaultProviderId: null,
      defaultModels: {},
      appsLoaded: true,
    });
    vi.advanceTimersByTime(SLEEP_AFTER_MS * 2);
    expect(exprOf('bot-a')).toBe('idle');
    expect(exprOf('bot-b')).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);

    // Provider becomes ready -> starts counting from now with ONE shared timer for 2 bots
    store.syncEnvironment({
      minions: [
        { id: 'bot-a', providerId: null, modelId: null },
        { id: 'bot-b', providerId: null, modelId: null },
      ],
      providers: READY_PROVIDERS,
      providersLoaded: true,
      defaultProviderId: 'codex',
      defaultModels: {},
      appsLoaded: true,
    });
    expect(vi.getTimerCount()).toBe(1);

    // 1ms before 15 minutes -> still idle
    vi.advanceTimersByTime(SLEEP_AFTER_MS - 1);
    expect(exprOf('bot-a')).toBe('idle');
    expect(exprOf('bot-b')).toBe('idle');

    // Exactly at 15 minutes -> both sleep
    vi.advanceTimersByTime(1);
    expect(exprOf('bot-a')).toBe('sleeping');
    expect(exprOf('bot-b')).toBe('sleeping');
    expect(vi.getTimerCount()).toBe(0);

    // New approval wakes bot-a immediately while bot-b keeps sleeping
    store.onApprovalEvent(makeApproval({ id: 'ap-wake', minionId: 'bot-a', status: 'pending' }));
    expect(exprOf('bot-a')).toBe('waiting');
    expect(exprOf('bot-b')).toBe('sleeping');

    // If provider disconnects later, sleeping bot returns to neutral idle (never shows setup failure as sleep)
    store.syncEnvironment({
      minions: [
        { id: 'bot-a', providerId: null, modelId: null },
        { id: 'bot-b', providerId: null, modelId: null },
      ],
      providers: NO_READY_PROVIDERS,
      providersLoaded: true,
      defaultProviderId: null,
      defaultModels: {},
      appsLoaded: true,
    });
    expect(exprOf('bot-b')).toBe('idle');
    expect(exprOf('bot-a')).toBe('waiting');
  });

  it('counts idle time from completion and never replays a masked smile', () => {
    const store = useBotActivityStore.getState();
    const id = 'bot-bramble';
    store.syncEnvironment({
      minions: [{ id, providerId: null, modelId: null }],
      providers: READY_PROVIDERS, providersLoaded: true, defaultProviderId: 'codex',
      defaultModels: {}, appsLoaded: true,
    });
    const finish = (runId: string) => store.onAutomationEvent({
      kind: 'run_updated',
      run: makeRun({ id: runId, status: 'completed', completedAt: Date.now() }),
    });
    finish('first');
    expect(exprOf(id)).toBe('success');
    vi.advanceTimersByTime(SLEEP_AFTER_MS - 1);
    expect(exprOf(id)).toBe('idle');
    vi.advanceTimersByTime(1);
    expect(exprOf(id)).toBe('sleeping');

    finish('second');
    store.onApprovalEvent(makeApproval({ status: 'pending' }));
    finish('other');
    expect(exprOf(id)).toBe('waiting');
    store.onApprovalEvent(makeApproval({ status: 'declined' }));
    expect(exprOf(id)).toBe('idle');
    finish('third');
    store.onAutomationEvent({ kind: 'run_started', run: makeRun({ id: 'stop' }) });
    store.onAutomationEvent({
      kind: 'run_updated',
      run: makeRun({ id: 'stop', status: 'stopped', completedAt: Date.now() }),
    });
    expect(exprOf(id)).toBe('idle');
  });

  it('keeps failed action alerts separate from chat and acknowledges just one at a time', () => {
    const store = useBotActivityStore.getState();
    const id = 'bot-bramble';
    store.onApprovalEvent(makeApproval({ status: 'error' }));
    store.onApprovalEvent(makeApproval({ id: 'ap-2', status: 'error' }));
    store.onChatStart(id, 't-1', 'unrelated');
    store.onChatEvent({
      kind: 'done', minionId: id, threadId: 't-1', messageId: 'unrelated',
      delta: null, toolEvent: null, message: null, error: null,
    });
    store.acknowledgeError(id, 'approval:ap-1');
    expect(exprOf(id)).toBe('error');
    expect(useBotActivityStore.getState().activeErrorIds).toEqual({ 'approval:ap-2': true });
    store.acknowledgeError(id, 'approval:ap-2');
    expect(exprOf(id)).toBe('idle');
  });

  it('keeps schedule retry history from restoring an obsolete alert or a late start', () => {
    const store = useBotActivityStore.getState();
    const id = 'bot-bramble';
    const failed = makeRun({ status: 'failed', completedAt: Date.now() });
    store.syncAutomationRuns([failed]);
    expect(exprOf(id)).toBe('error');
    vi.advanceTimersByTime(10);
    const retry = makeRun({ id: 'retry', status: 'completed', completedAt: Date.now() });
    store.syncAutomationRuns([retry, failed]);
    expect(exprOf(id)).toBe('idle');
    store.onAutomationEvent({ kind: 'run_started', run: makeRun({ id: 'retry' }) });
    expect(exprOf(id)).toBe('idle');
  });

  it('avoids redundant store updates on repeated streaming delta events', () => {
    const store = useBotActivityStore.getState();
    const listener = vi.fn();
    const unsub = useBotActivityStore.subscribe(listener);

    try {
      store.onChatStart('bot-1', 't-1', 'm-1');
      expect(listener).toHaveBeenCalledTimes(1);

      for (let i = 0; i < 200; i += 1) {
        store.onChatEvent({
          kind: 'delta',
          threadId: 't-1',
          minionId: 'bot-1',
          messageId: 'm-1',
          delta: `chunk-${i} `,
          toolEvent: null,
          message: null,
          error: null,
        });
      }

      // Zero additional store notifications across 200 streaming deltas
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });
});
