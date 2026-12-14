import { create } from 'zustand';
import type {
  ActionApproval,
  AutomationRun,
  AutomationUiEvent,
  ChannelStreamEvent,
  ChatStreamEvent,
  CliProviderId,
  CliProviderStatus,
  Minion,
  ProviderAccountStatus,
  TeamDelegationEvent,
} from '../lib/api';
import type { BotExpression } from '../minions';
import { resolveEffectiveProvider } from './providersStore';

export const SUCCESS_SMILE_MS = 2_000;
export const SLEEP_AFTER_MS = 15 * 60 * 1_000;
const MAX_TERMINAL_TASK_IDS = 600;

interface ActiveTaskEntry {
  phase: 'working' | 'thinking';
  kind: 'chat' | 'channel' | 'delegation' | 'automation' | 'approval';
  threadId?: string;
  channelId?: string;
  turnId?: string;
  parentMessageId?: string;
  automationId?: string;
  messageId?: string;
  suppressSmile?: boolean;
}

interface ErrorEntry {
  kind: 'chat' | 'channel' | 'delegation' | 'automation' | 'approval';
  threadId?: string;
  channelId?: string;
  automationId?: string;
  runId?: string;
  alertId?: string;
  appId?: string | null;
  toolName?: string;
}

interface BotRuntimeRecord {
  pendingApprovalIds: Record<string, true>;
  waitingRunIds: Record<string, true>;
  activeTasks: Record<string, ActiveTaskEntry>;
  errors: Record<string, ErrorEntry>;
  successUntil: number | null;
  observedIdleSince: number | null;
  providerReady: boolean;
  knownInSession: boolean;
}

interface EnvironmentSnapshot {
  minions: Pick<Minion, 'id' | 'providerId' | 'providerAccountId' | 'modelId'>[];
  providers: CliProviderStatus[];
  accounts?: ProviderAccountStatus[];
  providersLoaded: boolean;
  defaultProviderId: CliProviderId | null;
  defaultAccountId?: string | null;
  defaultModels: Partial<Record<CliProviderId, string>>;
  appsLoaded: boolean;
}

export interface BotActivityState {
  expressionByMinionId: Record<string, BotExpression>;
  /** Live phase for currently streaming chat/channel messages (keyed by messageId). */
  messagePhaseById: Record<string, 'thinking' | 'working'>;
  /** Active alerts are separate from the recorded outcome on each item. */
  activeErrorIds: Record<string, true>;

  syncEnvironment: (env: EnvironmentSnapshot) => void;
  syncPendingApprovals: (approvals: ActionApproval[]) => void;
  onApprovalEvent: (card: ActionApproval) => void;
  onChatStart: (minionId: string, threadId: string, messageId: string) => void;
  onChatEvent: (event: ChatStreamEvent) => void;
  onDelegationEvent: (event: TeamDelegationEvent) => void;
  onChannelEvent: (event: ChannelStreamEvent) => void;
  syncAutomationRuns: (runs: AutomationRun[]) => void;
  onAutomationEvent: (event: AutomationUiEvent) => void;
  acknowledgeAutomationRuns: (runIds: string[] | null) => void;
  acknowledgeError: (minionId: string, alertId: string) => void;
  clearThreadActivity: (minionId: string, threadId: string) => void;
  clearChannelActivity: (channelId: string) => void;
  clearAutomationActivity: (automationId: string) => void;
  clearMinion: (minionId: string) => void;
  flushDeadlines: () => void;
  reset: () => void;
}

// Module-level runtime state keeps high-frequency bookkeeping outside React subscriptions.
const records = new Map<string, BotRuntimeRecord>();
const terminalTaskIds = new Set<string>();
const approvalRankById = new Map<string, number>();
const suppressedSmileMessageIds = new Set<string>();

let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
let scheduledDeadlineAt: number | null = null;

function createEmptyRecord(): BotRuntimeRecord {
  return {
    pendingApprovalIds: {},
    waitingRunIds: {},
    activeTasks: {},
    errors: {},
    successUntil: null,
    observedIdleSince: null,
    providerReady: false,
    knownInSession: false,
  };
}

function getOrCreateRecord(minionId: string): BotRuntimeRecord {
  let rec = records.get(minionId);
  if (!rec) {
    rec = createEmptyRecord();
    records.set(minionId, rec);
  }
  return rec;
}

function remember(ids: Set<string>, id: string): void {
  ids.add(id);
  if (ids.size > MAX_TERMINAL_TASK_IDS) ids.delete(ids.values().next().value!);
}

function markTerminal(taskKey: string): void {
  remember(terminalTaskIds, taskKey);
}

function approvalRank(status: ActionApproval['status']): number {
  switch (status) {
    case 'pending':
      return 0;
    case 'approved':
      return 1;
    case 'running':
      return 2;
    default:
      return 3;
  }
}

function hasAnyKey(obj: Record<string, unknown>): boolean {
  for (const _ in obj) return true;
  return false;
}

function computeExpression(rec: BotRuntimeRecord, now: number): BotExpression {
  if (hasAnyKey(rec.pendingApprovalIds) || hasAnyKey(rec.waitingRunIds)) {
    return 'waiting';
  }

  let hasThinking = false;
  for (const task of Object.values(rec.activeTasks)) {
    if (task.phase === 'working') return 'working';
    if (task.phase === 'thinking') hasThinking = true;
  }
  if (hasThinking) return 'thinking';

  if (hasAnyKey(rec.errors)) {
    return 'error';
  }

  if (rec.successUntil !== null && now < rec.successUntil) {
    return 'success';
  }

  if (
    rec.providerReady &&
    rec.knownInSession &&
    rec.observedIdleSince !== null &&
    now >= rec.observedIdleSince + SLEEP_AFTER_MS
  ) {
    return 'sleeping';
  }

  return 'idle';
}

function hasNoOpenWork(rec: BotRuntimeRecord): boolean {
  return (
    !hasAnyKey(rec.pendingApprovalIds) &&
    !hasAnyKey(rec.waitingRunIds) &&
    !hasAnyKey(rec.activeTasks) &&
    !hasAnyKey(rec.errors)
  );
}

function clearDeadlineTimer(): void {
  if (deadlineTimer !== null) {
    clearTimeout(deadlineTimer);
    deadlineTimer = null;
  }
  scheduledDeadlineAt = null;
}

function rescheduleSharedDeadline(now: number): void {
  let earliest: number | null = null;

  for (const rec of records.values()) {
    if (rec.successUntil !== null && rec.successUntil > now) {
      if (earliest === null || rec.successUntil < earliest) {
        earliest = rec.successUntil;
      }
      continue;
    }

    if (
      rec.providerReady &&
      rec.knownInSession &&
      rec.observedIdleSince !== null &&
      hasNoOpenWork(rec)
    ) {
      const sleepAt = rec.observedIdleSince + SLEEP_AFTER_MS;
      if (sleepAt > now && (earliest === null || sleepAt < earliest)) {
        earliest = sleepAt;
      }
    }
  }

  if (earliest === null) {
    clearDeadlineTimer();
    return;
  }

  if (deadlineTimer !== null && scheduledDeadlineAt === earliest) {
    return;
  }

  clearDeadlineTimer();
  scheduledDeadlineAt = earliest;
  const delay = Math.max(0, earliest - now);
  deadlineTimer = setTimeout(() => {
    deadlineTimer = null;
    scheduledDeadlineAt = null;
    useBotActivityStore.getState().flushDeadlines();
  }, delay);
}

function collectActiveErrorIds(): Record<string, true> {
  const map: Record<string, true> = {};
  for (const rec of records.values()) {
    for (const err of Object.values(rec.errors)) {
      if (err.alertId) map[err.alertId] = true;
    }
  }
  return map;
}

function sameTrueMap(a: Record<string, true>, b: Record<string, true>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (!b[k]) return false;
  }
  return true;
}

function commitChanges(
  affectedMinionIds: Iterable<string>,
  now: number,
  messagePhaseDelta?: { messageId: string; phase: 'thinking' | 'working' | null },
  checkErrors = false,
): void {
  const prevState = useBotActivityStore.getState();
  let nextExpressions: Record<string, BotExpression> | null = null;

  for (const minionId of affectedMinionIds) {
    const rec = records.get(minionId);
    if (rec) updateIdleTrackingAfterTransition(rec, now);
    const nextExpr: BotExpression = rec ? computeExpression(rec, now) : 'idle';
    const prevExpr = prevState.expressionByMinionId[minionId] ?? 'idle';
    if (nextExpr !== prevExpr) {
      if (!nextExpressions) nextExpressions = { ...prevState.expressionByMinionId };
      if (nextExpr === 'idle' && !rec) {
        delete nextExpressions[minionId];
      } else {
        nextExpressions[minionId] = nextExpr;
      }
    }
  }

  let nextPhases: Record<string, 'thinking' | 'working'> | null = null;
  if (messagePhaseDelta) {
    const { messageId, phase } = messagePhaseDelta;
    const prevPhase = prevState.messagePhaseById[messageId];
    if (phase === null) {
      if (prevPhase !== undefined) {
        nextPhases = { ...prevState.messagePhaseById };
        delete nextPhases[messageId];
      }
    } else if (prevPhase !== phase) {
      nextPhases = { ...prevState.messagePhaseById, [messageId]: phase };
    }
  }

  let nextErrorMsgs: Record<string, true> | null = null;
  if (checkErrors) {
    const fresh = collectActiveErrorIds();
    if (!sameTrueMap(prevState.activeErrorIds, fresh)) {
      nextErrorMsgs = fresh;
    }
  }

  if (nextExpressions || nextPhases || nextErrorMsgs) {
    useBotActivityStore.setState({
      ...(nextExpressions ? { expressionByMinionId: nextExpressions } : {}),
      ...(nextPhases ? { messagePhaseById: nextPhases } : {}),
      ...(nextErrorMsgs ? { activeErrorIds: nextErrorMsgs } : {}),
    });
  }

  rescheduleSharedDeadline(now);
}

function updateIdleTrackingAfterTransition(rec: BotRuntimeRecord, now: number): void {
  // A smile is part of idle time. Never replay a masked success when a
  // different task stops, an approval is declined, or an alert is dismissed.
  const idle = hasNoOpenWork(rec);
  if (!idle) rec.successUntil = null;
  if (idle && rec.providerReady && rec.knownInSession) rec.observedIdleSince ??= now;
  else rec.observedIdleSince = null;
}

export const useBotActivityStore = create<BotActivityState>(() => ({
  expressionByMinionId: {},
  messagePhaseById: {},
  activeErrorIds: {},

  syncEnvironment: ({
    minions,
    providers,
    accounts = [],
    providersLoaded,
    defaultProviderId,
    defaultAccountId = null,
    defaultModels,
    appsLoaded,
  }) => {
    const now = Date.now();
    const touched: string[] = [];

    for (const minion of minions) {
      const rec = getOrCreateRecord(minion.id);
      const effective = resolveEffectiveProvider(
        minion,
        providers,
        defaultProviderId,
        defaultModels,
        accounts,
        defaultAccountId,
      );
      const ready = providersLoaded && effective.ready;
      rec.providerReady = ready;
      rec.knownInSession = ready && appsLoaded;
      touched.push(minion.id);
    }

    commitChanges(touched, now);
  },

  syncPendingApprovals: (approvals) => {
    const now = Date.now();
    const touched = new Set<string>();
    const pendingByMinion = new Map<string, Set<string>>();

    for (const card of approvals) {
      if (card.status !== 'pending' || !card.minionId) continue;
      const key = `approval:${card.id}`;
      if (terminalTaskIds.has(key)) continue;
      const existingRank = approvalRankById.get(card.id);
      if (existingRank !== undefined && existingRank > 0) continue;
      approvalRankById.set(card.id, 0);
      let set = pendingByMinion.get(card.minionId);
      if (!set) {
        set = new Set();
        pendingByMinion.set(card.minionId, set);
      }
      set.add(card.id);
    }

    // Clear any previously tracked pending approvals that are no longer pending.
    for (const [minionId, rec] of records.entries()) {
      const incoming = pendingByMinion.get(minionId);
      let changed = false;
      for (const id of Object.keys(rec.pendingApprovalIds)) {
        if (!incoming?.has(id)) {
          delete rec.pendingApprovalIds[id];
          changed = true;
        }
      }
      if (changed) {
        touched.add(minionId);
      }
    }

    // Add newly observed pending approvals.
    for (const [minionId, ids] of pendingByMinion.entries()) {
      const rec = getOrCreateRecord(minionId);
      for (const id of ids) {
        if (!rec.pendingApprovalIds[id]) {
          rec.pendingApprovalIds[id] = true;
          touched.add(minionId);
        }
      }
    }

    if (touched.size > 0) {
      commitChanges(touched, now);
    }
  },

  onApprovalEvent: (card) => {
    const minionId = card.minionId;
    if (!minionId) return;

    const taskKey = `approval:${card.id}`;
    const nextRank = approvalRank(card.status);
    const prevRank = approvalRankById.get(card.id);

    if (prevRank !== undefined && prevRank > nextRank) {
      return;
    }
    if (terminalTaskIds.has(taskKey)) {
      return;
    }

    approvalRankById.set(card.id, nextRank);
    const now = Date.now();
    const rec = getOrCreateRecord(minionId);
    rec.knownInSession = true;

    if (card.status === 'pending') {
      // A new request for the same action is a retry. Typing an unrelated
      // message in that conversation must leave the old alert intact.
      const retried = Object.entries(rec.errors).find(([, error]) =>
        error.kind === 'approval' && error.appId === card.appId && error.toolName === card.toolName &&
        ((card.threadId && error.threadId === card.threadId) ||
          (card.channelId && error.channelId === card.channelId)),
      );
      if (retried) delete rec.errors[retried[0]];
      rec.pendingApprovalIds[card.id] = true;
      commitChanges([minionId], now, undefined, Boolean(retried));
      return;
    }

    if (card.status === 'approved' || card.status === 'running') {
      delete rec.pendingApprovalIds[card.id];
      rec.activeTasks[taskKey] = {
        phase: 'working',
        kind: 'approval',
        threadId: card.threadId ?? undefined,
        channelId: card.channelId ?? undefined,
      };
      commitChanges([minionId], now);
      return;
    }

    // Terminal outcome: completed | declined | cancelled | error
    delete rec.pendingApprovalIds[card.id];
    delete rec.activeTasks[taskKey];
    approvalRankById.delete(card.id);
    markTerminal(taskKey);

    let checkErrors = false;
    if (card.status === 'completed') {
      rec.successUntil = now + SUCCESS_SMILE_MS;
    } else {
      // Decline, cancel, or action error must suppress any smile on the wrapping reply turn.
      if (card.messageId) {
        remember(suppressedSmileMessageIds, card.messageId);
      }
      for (const task of Object.values(rec.activeTasks)) {
        if (
          card.messageId
            ? task.messageId === card.messageId || task.parentMessageId === card.messageId
            : (card.threadId && task.kind === 'chat' && task.threadId === card.threadId) ||
              (card.channelId && task.kind === 'channel' && task.channelId === card.channelId)
        ) {
          task.suppressSmile = true;
        }
      }
      if (card.status === 'error') {
        rec.errors[taskKey] = {
          kind: 'approval',
          alertId: taskKey,
          appId: card.appId,
          toolName: card.toolName,
          threadId: card.threadId ?? undefined,
          channelId: card.channelId ?? undefined,
        };
        checkErrors = true;
      }
    }

    commitChanges([minionId], now, undefined, checkErrors);
  },

  onChatStart: (minionId, threadId, messageId) => {
    const taskKey = `chat:${messageId}`;
    if (terminalTaskIds.has(taskKey)) return;

    const now = Date.now();
    const rec = getOrCreateRecord(minionId);
    rec.knownInSession = true;

    // A retry in the same thread clears its prior alert.
    let clearedError = false;
    for (const [errKey, err] of Object.entries(rec.errors)) {
      if (err.kind === 'chat' && err.threadId === threadId) {
        delete rec.errors[errKey];
        clearedError = true;
      }
    }

    rec.activeTasks[taskKey] = {
      phase: 'working',
      kind: 'chat',
      threadId,
      messageId,
    };

    commitChanges(
      [minionId],
      now,
      { messageId, phase: 'working' },
      clearedError,
    );
  },

  onChatEvent: (event) => {
    const { minionId, threadId, messageId, kind } = event;
    const taskKey = `chat:${messageId}`;
    if (terminalTaskIds.has(taskKey)) return;

    const rec = getOrCreateRecord(minionId);

    // Performance fast-path: repeated delta/snapshot/tool events while already working do nothing.
    if (kind === 'delta' || kind === 'snapshot' || kind === 'tool') {
      const existing = rec.activeTasks[taskKey];
      if (existing && existing.phase === 'working') {
        return;
      }
      const now = Date.now();
      rec.knownInSession = true;
      rec.activeTasks[taskKey] = {
        ...existing,
        phase: 'working',
        kind: 'chat',
        threadId,
        messageId,
      };
      commitChanges([minionId], now, { messageId, phase: 'working' });
      return;
    }

    // Thinking uses ONLY event.kind — never inspects event.delta or reasoning text.
    if (kind === 'thinking') {
      const existing = rec.activeTasks[taskKey];
      if (existing && existing.phase === 'thinking') {
        return;
      }
      const now = Date.now();
      rec.knownInSession = true;
      rec.activeTasks[taskKey] = {
        ...existing,
        phase: 'thinking',
        kind: 'chat',
        threadId,
        messageId,
      };
      commitChanges([minionId], now, { messageId, phase: 'thinking' });
      return;
    }

    if (kind !== 'done' && kind !== 'error') return;

    const now = Date.now();
    rec.knownInSession = true;
    const finishedTask = rec.activeTasks[taskKey];
    const suppressSmile =
      suppressedSmileMessageIds.delete(messageId) || Boolean(finishedTask?.suppressSmile);
    delete rec.activeTasks[taskKey];
    markTerminal(taskKey);

    const finalStatus =
      kind === 'error' ? 'error' : (event.message?.status ?? 'completed');
    const touched = new Set<string>([minionId]);
    let checkErrors = false;

    if (finalStatus === 'stopped') {
      // Stop any still-running delegations under this stopped parent message without smiling.
      for (const [otherId, otherRec] of records.entries()) {
        let otherChanged = false;
        for (const [k, task] of Object.entries(otherRec.activeTasks)) {
          if (task.kind === 'delegation' && task.parentMessageId === messageId) {
            delete otherRec.activeTasks[k];
            markTerminal(k);
            otherChanged = true;
          }
        }
        if (otherChanged) {
          touched.add(otherId);
        }
      }
    } else if (finalStatus === 'error') {
      rec.errors[`chat:${threadId}`] = {
        kind: 'chat',
        threadId,
        alertId: messageId,
      };
      checkErrors = true;
    } else if (finalStatus === 'completed' && !suppressSmile) {
      // Confirmed fresh success -> 2-second smile
      rec.successUntil = now + SUCCESS_SMILE_MS;
    }

    commitChanges(touched, now, { messageId, phase: null }, checkErrors);
  },

  onDelegationEvent: (event) => {
    const { delegation, threadId, parentMessageId } = event;
    const minionId = delegation.toMinionId;
    if (!minionId) return;

    const taskKey = `delegation:${delegation.id}`;
    if (terminalTaskIds.has(taskKey)) return;

    const now = Date.now();
    const rec = getOrCreateRecord(minionId);
    rec.knownInSession = true;

    if (delegation.status === 'queued' || delegation.status === 'running') {
      const existing = rec.activeTasks[taskKey];
      if (existing && existing.phase === 'working') return;
      rec.activeTasks[taskKey] = {
        phase: 'working',
        kind: 'delegation',
        threadId,
        parentMessageId,
      };
      commitChanges([minionId], now);
      return;
    }

    const suppressed = rec.activeTasks[taskKey]?.suppressSmile;
    delete rec.activeTasks[taskKey];
    markTerminal(taskKey);

    let checkErrors = false;
    if (delegation.status === 'completed' && !suppressed) {
      rec.successUntil = now + SUCCESS_SMILE_MS;
    } else if (delegation.status === 'error') {
      rec.errors[taskKey] = {
        kind: 'delegation',
        alertId: taskKey,
        threadId,
      };
      checkErrors = true;
    }

    commitChanges([minionId], now, undefined, checkErrors);
  },

  onChannelEvent: (event) => {
    const now = Date.now();

    if (event.kind === 'wave_done') {
      const touched = new Set<string>();
      const clearedMsgIds: string[] = [];
      for (const [minionId, rec] of records.entries()) {
        let changed = false;
        for (const [k, task] of Object.entries(rec.activeTasks)) {
          if (
            task.kind === 'channel' &&
            task.channelId === event.channelId &&
            task.turnId === event.turnId
          ) {
            delete rec.activeTasks[k];
            markTerminal(k);
            if (task.messageId) clearedMsgIds.push(task.messageId);
            changed = true;
          }
        }
        if (changed) {
          touched.add(minionId);
        }
      }
      if (clearedMsgIds.length > 0) {
        const nextPhases = { ...useBotActivityStore.getState().messagePhaseById };
        for (const id of clearedMsgIds) delete nextPhases[id];
        useBotActivityStore.setState({ messagePhaseById: nextPhases });
      }
      if (touched.size > 0) commitChanges(touched, now);
      return;
    }

    const { minionId, channelId, messageId, turnId, kind } = event;
    if (!minionId || !messageId) return;

    const taskKey = `channel:${messageId}`;
    if (terminalTaskIds.has(taskKey)) return;

    const rec = getOrCreateRecord(minionId);

    if (kind === 'start') {
      rec.knownInSession = true;
      let clearedError = false;
      for (const [errKey, err] of Object.entries(rec.errors)) {
        if (err.kind === 'channel' && err.channelId === channelId) {
          delete rec.errors[errKey];
          clearedError = true;
        }
      }
      rec.activeTasks[taskKey] = {
        phase: 'working',
        kind: 'channel',
        channelId,
        turnId,
        messageId,
      };
      commitChanges([minionId], now, { messageId, phase: 'working' }, clearedError);
      return;
    }

    if (kind === 'delta' || kind === 'snapshot' || kind === 'tool') {
      const existing = rec.activeTasks[taskKey];
      if (existing && existing.phase === 'working') {
        return;
      }
      rec.knownInSession = true;
      rec.activeTasks[taskKey] = {
        ...existing,
        phase: 'working',
        kind: 'channel',
        channelId,
        turnId,
        messageId,
      };
      commitChanges([minionId], now, { messageId, phase: 'working' });
      return;
    }

    // Thinking uses ONLY event.kind — never inspects reasoning text.
    if (kind === 'thinking') {
      const existing = rec.activeTasks[taskKey];
      if (existing && existing.phase === 'thinking') {
        return;
      }
      rec.knownInSession = true;
      rec.activeTasks[taskKey] = {
        ...existing,
        phase: 'thinking',
        kind: 'channel',
        channelId,
        turnId,
        messageId,
      };
      commitChanges([minionId], now, { messageId, phase: 'thinking' });
      return;
    }

    if (kind !== 'done' && kind !== 'error') return;

    rec.knownInSession = true;
    const finishedTask = rec.activeTasks[taskKey];
    const suppressSmile =
      suppressedSmileMessageIds.delete(messageId) || Boolean(finishedTask?.suppressSmile);
    delete rec.activeTasks[taskKey];
    markTerminal(taskKey);

    const finalStatus =
      kind === 'error' ? 'error' : (event.message?.status ?? 'completed');
    let checkErrors = false;

    if (finalStatus === 'error') {
      rec.errors[`channel:${channelId}:${messageId}`] = {
        kind: 'channel',
        channelId,
        alertId: messageId,
      };
      checkErrors = true;
    } else if (finalStatus === 'completed' && !suppressSmile) {
      rec.successUntil = now + SUCCESS_SMILE_MS;
    }

    commitChanges([minionId], now, { messageId, phase: null }, checkErrors);
  },

  syncAutomationRuns: (runs) => {
    const now = Date.now();
    const touched = new Set<string>();

    const runningByMinion = new Map<string, Map<string, AutomationRun>>();
    const waitingByMinion = new Map<string, Set<string>>();
    const unackFailedByMinion = new Map<string, Map<string, AutomationRun>>();

    // An older failure stays in the briefing, but a newer attempt for the
    // same schedule must not revive its alert on the next snapshot.
    const latestAttempt = new Map<string, number>();
    for (const run of runs) {
      if (!run.automationId) continue;
      const previous = latestAttempt.get(run.automationId) ?? -Infinity;
      latestAttempt.set(run.automationId, Math.max(previous, run.startedAt));
    }
    for (const run of runs) {
      if (!run.minionId) continue;
      const taskKey = `automation:${run.id}`;

      if (run.completedAt !== null) markTerminal(taskKey);
      if (run.completedAt === null && run.status === 'running') {
        if (terminalTaskIds.has(taskKey)) continue;
        let map = runningByMinion.get(run.minionId);
        if (!map) {
          map = new Map();
          runningByMinion.set(run.minionId, map);
        }
        map.set(taskKey, run);
      } else if (run.completedAt === null && run.status === 'needs_approval') {
        if (terminalTaskIds.has(taskKey)) continue;
        let set = waitingByMinion.get(run.minionId);
        if (!set) {
          set = new Set();
          waitingByMinion.set(run.minionId, set);
        }
        set.add(run.id);
      } else if (run.status === 'failed' && run.acknowledgedAt === null &&
        (!run.automationId || latestAttempt.get(run.automationId) === run.startedAt)) {
        let map = unackFailedByMinion.get(run.minionId);
        if (!map) {
          map = new Map();
          unackFailedByMinion.set(run.minionId, map);
        }
        map.set(taskKey, run);
      }
    }

    for (const [minionId, rec] of records.entries()) {
      let changed = false;
      const liveRunning = runningByMinion.get(minionId);
      for (const [k, task] of Object.entries(rec.activeTasks)) {
        if (task.kind === 'automation' && !liveRunning?.has(k)) {
          delete rec.activeTasks[k];
          changed = true;
        }
      }
      const liveWaiting = waitingByMinion.get(minionId);
      for (const id of Object.keys(rec.waitingRunIds)) {
        if (!liveWaiting?.has(id)) {
          delete rec.waitingRunIds[id];
          changed = true;
        }
      }
      const liveFailed = unackFailedByMinion.get(minionId);
      for (const [errKey, err] of Object.entries(rec.errors)) {
        if (err.kind === 'automation' && !liveFailed?.has(errKey)) {
          delete rec.errors[errKey];
          changed = true;
        }
      }
      if (changed) {
        touched.add(minionId);
      }
    }

    for (const [minionId, map] of runningByMinion.entries()) {
      const rec = getOrCreateRecord(minionId);
      for (const [taskKey, run] of map.entries()) {
        if (!rec.activeTasks[taskKey]) {
          rec.activeTasks[taskKey] = {
            phase: 'working',
            kind: 'automation',
            automationId: run.automationId ?? undefined,
          };
          touched.add(minionId);
        }
      }
    }

    for (const [minionId, set] of waitingByMinion.entries()) {
      const rec = getOrCreateRecord(minionId);
      for (const runId of set) {
        if (!rec.waitingRunIds[runId]) {
          rec.waitingRunIds[runId] = true;
          touched.add(minionId);
        }
      }
    }

    for (const [minionId, map] of unackFailedByMinion.entries()) {
      const rec = getOrCreateRecord(minionId);
      for (const [errKey, run] of map.entries()) {
        if (!rec.errors[errKey]) {
          rec.errors[errKey] = {
            kind: 'automation',
            automationId: run.automationId ?? undefined,
            runId: run.id,
          };
          touched.add(minionId);
        }
      }
    }

    if (touched.size > 0) {
      commitChanges(touched, now);
    }
  },

  onAutomationEvent: (event) => {
    const run = event.run;
    if (!run || !run.minionId) return;

    const minionId = run.minionId;
    const taskKey = `automation:${run.id}`;
    if (terminalTaskIds.has(taskKey)) return;

    const now = Date.now();
    const rec = getOrCreateRecord(minionId);
    rec.knownInSession = true;

    if (run.completedAt === null && run.status === 'running') {
      if (event.kind === 'run_started' && rec.waitingRunIds[run.id]) return;
      // Retrying/re-running an automation clears its prior failed run errors.
      if (run.automationId) {
        for (const [errKey, err] of Object.entries(rec.errors)) {
          if (err.kind === 'automation' && err.automationId === run.automationId) {
            delete rec.errors[errKey];
          }
        }
      }
      delete rec.waitingRunIds[run.id];
      rec.activeTasks[taskKey] = {
        phase: 'working',
        kind: 'automation',
        automationId: run.automationId ?? undefined,
      };
      commitChanges([minionId], now);
      return;
    }

    if (run.completedAt === null && run.status === 'needs_approval') {
      delete rec.activeTasks[taskKey];
      rec.waitingRunIds[run.id] = true;
      commitChanges([minionId], now);
      return;
    }

    // Terminal outcome for this run
    delete rec.activeTasks[taskKey];
    delete rec.waitingRunIds[run.id];
    markTerminal(taskKey);

    const suppressed = run.messageId && suppressedSmileMessageIds.delete(run.messageId);
    if (run.status === 'completed' && !suppressed) {
      // Clear prior failure for this same automation if it succeeded on retry.
      if (run.automationId) {
        for (const [errKey, err] of Object.entries(rec.errors)) {
          if (err.kind === 'automation' && err.automationId === run.automationId) {
            delete rec.errors[errKey];
          }
        }
      }
      rec.successUntil = now + SUCCESS_SMILE_MS;
    } else if (run.status === 'failed') {
      if (run.acknowledgedAt === null) {
        rec.errors[taskKey] = {
          kind: 'automation',
          automationId: run.automationId ?? undefined,
          runId: run.id,
        };
      }
    }

    commitChanges([minionId], now);
  },

  acknowledgeAutomationRuns: (runIds) => {
    const now = Date.now();
    const idSet = runIds ? new Set(runIds) : null;
    const touched: string[] = [];

    for (const [minionId, rec] of records.entries()) {
      let changed = false;
      for (const [errKey, err] of Object.entries(rec.errors)) {
        if (
          err.kind === 'automation' &&
          (idSet === null || (err.runId && idSet.has(err.runId)))
        ) {
          delete rec.errors[errKey];
          changed = true;
        }
      }
      if (changed) {
        touched.push(minionId);
      }
    }

    if (touched.length > 0) {
      commitChanges(touched, now);
    }
  },

  acknowledgeError: (minionId, alertId) => {
    const rec = records.get(minionId);
    if (!rec) return;
    const now = Date.now();
    let changed = false;
    for (const [errKey, err] of Object.entries(rec.errors)) {
      if (err.alertId === alertId) {
        delete rec.errors[errKey];
        changed = true;
      }
    }
    if (changed) {
      commitChanges([minionId], now, undefined, true);
    }
  },

  clearThreadActivity: (minionId, threadId) => {
    const rec = records.get(minionId);
    if (!rec) return;
    const now = Date.now();
    let changed = false;
    for (const [k, task] of Object.entries(rec.activeTasks)) {
      if (task.threadId === threadId) {
        delete rec.activeTasks[k];
        changed = true;
      }
    }
    for (const [errKey, err] of Object.entries(rec.errors)) {
      if (err.threadId === threadId) {
        delete rec.errors[errKey];
        changed = true;
      }
    }
    if (changed) {
      commitChanges([minionId], now, undefined, true);
    }
  },

  clearChannelActivity: (channelId) => {
    const now = Date.now();
    const touched: string[] = [];
    for (const [minionId, rec] of records.entries()) {
      let changed = false;
      for (const [k, task] of Object.entries(rec.activeTasks)) {
        if (task.channelId === channelId) {
          delete rec.activeTasks[k];
          changed = true;
        }
      }
      for (const [errKey, err] of Object.entries(rec.errors)) {
        if (err.channelId === channelId) {
          delete rec.errors[errKey];
          changed = true;
        }
      }
      if (changed) {
        touched.push(minionId);
      }
    }
    if (touched.length > 0) {
      commitChanges(touched, now, undefined, true);
    }
  },

  clearAutomationActivity: (automationId) => {
    const now = Date.now();
    const touched: string[] = [];
    for (const [minionId, rec] of records.entries()) {
      let changed = false;
      for (const [k, task] of Object.entries(rec.activeTasks)) {
        if (task.automationId === automationId) {
          delete rec.activeTasks[k];
          changed = true;
        }
      }
      for (const [errKey, err] of Object.entries(rec.errors)) {
        if (err.automationId === automationId) {
          delete rec.errors[errKey];
          changed = true;
        }
      }
      if (changed) {
        touched.push(minionId);
      }
    }
    if (touched.length > 0) {
      commitChanges(touched, now);
    }
  },

  clearMinion: (minionId) => {
    if (!records.has(minionId)) return;
    records.delete(minionId);
    commitChanges([minionId], Date.now(), undefined, true);
  },

  flushDeadlines: () => {
    const now = Date.now();
    const touched: string[] = [];

    for (const [minionId, rec] of records.entries()) {
      if (rec.successUntil !== null && now >= rec.successUntil) {
        rec.successUntil = null;
        touched.push(minionId);
      } else if (
        rec.providerReady &&
        rec.knownInSession &&
        rec.observedIdleSince !== null &&
        hasNoOpenWork(rec) &&
        now >= rec.observedIdleSince + SLEEP_AFTER_MS
      ) {
        touched.push(minionId);
      }
    }

    if (touched.length > 0) {
      commitChanges(touched, now);
    } else {
      rescheduleSharedDeadline(now);
    }
  },

  reset: () => {
    clearDeadlineTimer();
    records.clear();
    terminalTaskIds.clear();
    approvalRankById.clear();
    suppressedSmileMessageIds.clear();
    useBotActivityStore.setState({
      expressionByMinionId: {},
      messagePhaseById: {},
      activeErrorIds: {},
    });
  },
}));

/** Primitive per-bot selector so one bot changing expression never re-renders siblings. */
export function useBotExpression(minionId: string | null | undefined): BotExpression {
  return useBotActivityStore((state) =>
    minionId ? (state.expressionByMinionId[minionId] ?? 'idle') : 'idle',
  );
}
