// Strictly lazy browser preview fallback for Bucket MU.01 (M Muse Simple Mode & M-World Orchestrator).
// Mirrors `src-tauri/src/muse.rs` behavior while reading real M Bots browser DB, CRM, Library,
// Schedules, Pending Approvals, and Paired Computers without loading on initial Full Team startup.
import {
  browserRuntime,
  createMinion,
  saveAutomation,
  type Minion,
  type SaveAutomationInput,
} from './api';
import { getBrowserSettingSync, setSetting } from './tauri';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import type {
  CreateScheduleProposalPayload,
  HireBotProposalPayload,
  MuseCitation,
  MuseMessage,
  MuseOverview,
  MuseTask,
  MuseTaskStep,
  MuseThread,
  ResolveMuseProposalResult,
  SendMuseMessageResult,
  UiMode,
} from './museApi';

export const BROWSER_MUSE_STORAGE_KEY = 'mbots-v2-muse-preview-v1';
const CRM_STORAGE_KEY = 'mbots-v2-crm-preview-v1';
const LIBRARY_STORAGE_KEY = 'mbots-v2-library-preview-v1';
const COMPUTERS_STORAGE_KEY = 'mbots-v2-computers-preview-v1';

interface StoredMuseState {
  threads: MuseThread[];
  messagesByThread: Record<string, MuseMessage[]>;
  tasks: MuseTask[];
}

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

export function subscribeBrowserMuseUpdates(handler: () => void): () => void {
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
  };
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function readMuseState(): StoredMuseState {
  try {
    const raw = window.localStorage.getItem(BROWSER_MUSE_STORAGE_KEY);
    if (!raw) return { threads: [], messagesByThread: {}, tasks: [] };
    const parsed = JSON.parse(raw) as Partial<StoredMuseState>;
    return {
      threads: Array.isArray(parsed.threads) ? parsed.threads : [],
      messagesByThread:
        parsed.messagesByThread && typeof parsed.messagesByThread === 'object'
          ? parsed.messagesByThread
          : {},
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    };
  } catch {
    return { threads: [], messagesByThread: {}, tasks: [] };
  }
}

function writeMuseState(state: StoredMuseState): void {
  try {
    window.localStorage.setItem(BROWSER_MUSE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in browser fallback.
  }
  notifyListeners();
}

export function resetBrowserMuseState(): void {
  try {
    window.localStorage.removeItem(BROWSER_MUSE_STORAGE_KEY);
  } catch {
    // Ignore.
  }
  notifyListeners();
}

interface CrmSnapshot {
  openDeals: Array<{ id: string; title: string; amountMinor: number; stageName: string }>;
  openDealsValueMinor: number;
  upcomingFollowupsCount: number;
}

function readCrmSnapshot(): CrmSnapshot {
  try {
    const raw = window.localStorage.getItem(CRM_STORAGE_KEY);
    if (!raw) return { openDeals: [], openDealsValueMinor: 0, upcomingFollowupsCount: 0 };
    const parsed = JSON.parse(raw) as {
      stages?: Array<{ id: string; name: string; outcome: string }>;
      deals?: Array<{
        id: string;
        title: string;
        amountMinor?: number;
        stageId?: string;
        archived?: boolean;
        updatedAt?: number;
      }>;
      followups?: Array<{ status?: string }>;
    };
    const stageById = new Map((parsed.stages ?? []).map((s) => [s.id, s]));
    const openDeals = (parsed.deals ?? [])
      .filter((d) => !d.archived && stageById.get(d.stageId ?? '')?.outcome === 'open')
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .map((d) => ({
        id: d.id,
        title: d.title,
        amountMinor: Number(d.amountMinor ?? 0),
        stageName: stageById.get(d.stageId ?? '')?.name ?? 'Open',
      }));
    const openDealsValueMinor = openDeals.reduce((sum, d) => sum + d.amountMinor, 0);
    const upcomingFollowupsCount = (parsed.followups ?? []).filter((f) =>
      ['scheduled', 'pending_approval', 'approved'].includes(f.status ?? ''),
    ).length;
    return { openDeals, openDealsValueMinor, upcomingFollowupsCount };
  } catch {
    return { openDeals: [], openDealsValueMinor: 0, upcomingFollowupsCount: 0 };
  }
}

interface LibrarySnapshot {
  totalCount: number;
  recent: Array<{ id: string; title: string; filename: string }>;
}

function readLibrarySnapshot(): LibrarySnapshot {
  try {
    const raw = window.localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return { totalCount: 0, recent: [] };
    const parsed = JSON.parse(raw) as {
      items?: Array<{
        id: string;
        title?: string;
        filename?: string;
        archived?: boolean;
        updatedAt?: number;
      }>;
    };
    const active = (parsed.items ?? [])
      .filter((item) => !item.archived)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    return {
      totalCount: active.length,
      recent: active.slice(0, 2).map((item) => ({
        id: item.id,
        title: item.title || item.filename || 'Saved file',
        filename: item.filename || 'document',
      })),
    };
  } catch {
    return { totalCount: 0, recent: [] };
  }
}

function readPairedComputersMap(): { count: number; nameById: Map<string, string> } {
  const nameById = new Map<string, string>();
  try {
    const raw = window.localStorage.getItem(COMPUTERS_STORAGE_KEY);
    if (!raw) return { count: 0, nameById };
    const parsed = JSON.parse(raw) as {
      pairedComputers?: Array<{ deviceId?: string; displayName?: string; status?: string }>;
    };
    const paired = (parsed.pairedComputers ?? []).filter((c) => c.status === 'paired');
    for (const c of paired) {
      if (c.deviceId && c.displayName) nameById.set(c.deviceId, c.displayName);
    }
    return { count: paired.length, nameById };
  } catch {
    return { count: 0, nameById };
  }
}

function formatCurrencyMinor(minor: number): string {
  const dollars = Math.trunc(minor / 100);
  return `$${dollars.toLocaleString('en-US')}`;
}

function suggestRoleForHire(lower: string): {
  roleId: string;
  roleName: string;
  preferredName: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
} {
  if (lower.includes('cfo') || lower.includes('finance') || lower.includes('budget') || lower.includes('account')) {
    return { roleId: 'cfo', roleName: 'CFO', preferredName: 'Penny', characterId: 'kip', paletteId: 'mint' };
  }
  if (lower.includes('sales') || lower.includes('lead') || lower.includes('deal') || lower.includes('revenue')) {
    return { roleId: 'sales', roleName: 'Sales Executive', preferredName: 'Bramble', characterId: 'bramble', paletteId: 'sky' };
  }
  if (lower.includes('market') || lower.includes('content') || lower.includes('growth') || lower.includes('social')) {
    return { roleId: 'marketing', roleName: 'Marketing Lead', preferredName: 'Clover', characterId: 'clover', paletteId: 'lilac' };
  }
  if (lower.includes('support') || lower.includes('customer') || lower.includes('helpdesk')) {
    return { roleId: 'support', roleName: 'Customer Support', preferredName: 'Pip', characterId: 'mochi', paletteId: 'amber' };
  }
  if (lower.includes('ceo') || lower.includes('chief') || lower.includes('strategy')) {
    return { roleId: 'ceo', roleName: 'Chief of Staff', preferredName: 'Cobalt', characterId: 'cobalt', paletteId: 'slate' };
  }
  return { roleId: 'ops', roleName: 'Operations Manager', preferredName: 'Mochi', characterId: 'mochi', paletteId: 'mint' };
}

function pickUniqueBotName(existing: Minion[], preferred: string): string {
  const taken = (cand: string) =>
    existing.some((m) => m.name.toLowerCase() === cand.toLowerCase());
  if (!taken(preferred)) return preferred;
  for (let n = 2; n <= 20; n += 1) {
    const cand = `${preferred} ${n}`;
    if (!taken(cand)) return cand;
  }
  return `${preferred} Jr`;
}

function parseScheduleTimeHint(lower: string): string {
  if (lower.includes('8am') || lower.includes('8:00 am') || lower.includes('8 am')) return '08:00';
  if (lower.includes('10am') || lower.includes('10:00 am') || lower.includes('10 am')) return '10:00';
  if (lower.includes('6pm') || lower.includes('6:00 pm') || lower.includes('evening')) return '18:00';
  return '09:00';
}

function parseScheduleKindHint(lower: string): {
  kind: CreateScheduleProposalPayload['scheduleKind'];
  days: number[];
  label: string;
} {
  if (lower.includes('monday')) return { kind: 'weekly', days: [1], label: 'Every Monday' };
  if (lower.includes('friday')) return { kind: 'weekly', days: [5], label: 'Every Friday' };
  if (lower.includes('every day') || lower.includes('daily')) return { kind: 'daily', days: [], label: 'Every day' };
  return { kind: 'weekdays', days: [], label: 'Weekdays' };
}

function shouldProposeHire(lower: string): boolean {
  return (
    (lower.includes('hire') ||
      lower.includes('add a new') ||
      lower.includes('create a new bot') ||
      lower.includes('add a ')) &&
    (lower.includes('bot') ||
      lower.includes('minion') ||
      lower.includes('specialist') ||
      lower.includes('cfo') ||
      lower.includes('sales') ||
      lower.includes('marketing') ||
      lower.includes('ops') ||
      lower.includes('support') ||
      lower.includes('ceo'))
  );
}

function shouldProposeSchedule(lower: string): boolean {
  if (lower.includes('summary of my business') || lower.includes('live summary')) {
    return false;
  }
  return (
    lower.includes('schedule a ') ||
    lower.includes('create a schedule') ||
    lower.includes('set up a schedule') ||
    lower.includes('add a schedule') ||
    lower.includes('every weekday') ||
    lower.includes('every day') ||
    lower.includes('every monday') ||
    lower.includes('every friday') ||
    lower.includes('daily briefing') ||
    lower.includes('automate')
  );
}

function shouldOrchestrateTeam(lower: string, minions: Minion[]): boolean {
  if (minions.length === 0) return false;
  if (
    lower.includes('coordinate') ||
    lower.includes('orchestrate') ||
    lower.includes('delegate') ||
    lower.includes('my team') ||
    lower.includes('ask ') ||
    lower.includes('have ') ||
    lower.includes('prepare a plan') ||
    lower.includes('follow up')
  ) {
    return true;
  }
  return minions.some((m) => lower.includes(m.name.toLowerCase()));
}

function selectSpecialists(lower: string, minions: Minion[]): Minion[] {
  const picked: Minion[] = [];
  for (const m of minions) {
    const nameL = m.name.toLowerCase();
    const roleL = m.roleId.toLowerCase();
    const matched =
      lower.includes(nameL) ||
      (roleL === 'sales' &&
        (lower.includes('sales') ||
          lower.includes('deal') ||
          lower.includes('lead') ||
          lower.includes('follow') ||
          lower.includes('northstar'))) ||
      (roleL === 'cfo' &&
        (lower.includes('cfo') ||
          lower.includes('finance') ||
          lower.includes('budget') ||
          lower.includes('cost') ||
          lower.includes('revenue'))) ||
      (roleL === 'ops' &&
        (lower.includes('ops') || lower.includes('operation') || lower.includes('schedule'))) ||
      (roleL === 'ceo' &&
        (lower.includes('ceo') ||
          lower.includes('executive') ||
          lower.includes('strategy') ||
          lower.includes('plan')));
    if (matched && !picked.some((p) => p.id === m.id)) {
      picked.push(m);
    }
  }
  if (picked.length === 0) {
    picked.push(...minions.slice(0, 2));
  }
  return picked.slice(0, 3);
}

export async function browserGetUiMode(): Promise<UiMode> {
  return getBrowserSettingSync('ui_mode') === 'muse' ? 'muse' : 'full';
}

export async function browserSetUiMode(mode: UiMode): Promise<UiMode> {
  const normalized: UiMode = mode === 'muse' ? 'muse' : 'full';
  await setSetting('ui_mode', normalized);
  notifyListeners();
  return normalized;
}

export async function browserGetMuseOverview(): Promise<MuseOverview> {
  const db = browserRuntime.readBrowserDb();
  const state = readMuseState();
  const crm = readCrmSnapshot();
  const lib = readLibrarySnapshot();
  const computers = readPairedComputersMap();
  const uiMode = await browserGetUiMode();

  const pendingApprovals = (db.actionApprovals ?? []).filter((a) => a.status === 'pending');
  const pendingProposalsCount = state.tasks.filter(
    (t) => t.status === 'awaiting_approval' && t.proposalStatus === 'pending',
  ).length;
  const activeSchedulesCount = (db.automations ?? []).filter((a) => a.enabled).length;

  const sortedThreads = [...state.threads]
    .filter((t) => !t.archived)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

  const activeStatuses = new Set(['running', 'planning', 'awaiting_approval', 'needs_review']);
  const sortedTasks = [...state.tasks]
    .sort((a, b) => {
      const aActive = activeStatuses.has(a.status) ? 0 : 1;
      const bActive = activeStatuses.has(b.status) ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return b.updatedAt - a.updatedAt;
    })
    .slice(0, 25);

  return {
    uiMode,
    pulse: {
      teamCount: db.minions.length,
      pendingApprovalsCount: pendingApprovals.length,
      pendingProposalsCount,
      openDealsCount: crm.openDeals.length,
      openDealsValueMinor: crm.openDealsValueMinor,
      upcomingFollowupsCount: crm.upcomingFollowupsCount,
      activeSchedulesCount,
      libraryItemsCount: lib.totalCount,
      pairedComputersCount: computers.count,
      todayUsageAttempts: db.usageState?.records?.length ?? 0,
    },
    threads: sortedThreads,
    recentTasks: sortedTasks,
    pendingApprovals,
  };
}

export async function browserCreateMuseThread(title: string | null): Promise<MuseThread> {
  const state = readMuseState();
  const now = Date.now();
  const cleanTitle = title?.trim().slice(0, 80) || 'New conversation';
  const thread: MuseThread = {
    id: makeId('mth'),
    title: cleanTitle,
    pinned: false,
    archived: false,
    lastMessagePreview: '',
    lastMessageAt: null,
    createdAt: now,
    updatedAt: now,
  };
  state.threads = [thread, ...state.threads];
  state.messagesByThread[thread.id] = [];
  writeMuseState(state);
  return thread;
}

export async function browserDeleteMuseThread(threadId: string): Promise<void> {
  const state = readMuseState();
  state.threads = state.threads.filter((t) => t.id !== threadId);
  delete state.messagesByThread[threadId];
  state.tasks = state.tasks.filter((t) => t.threadId !== threadId);
  writeMuseState(state);
}

export async function browserToggleMuseThreadPin(threadId: string): Promise<MuseThread> {
  const state = readMuseState();
  const idx = state.threads.findIndex((t) => t.id === threadId);
  if (idx === -1) throw new Error('Conversation not found.');
  const updated: MuseThread = {
    ...state.threads[idx]!,
    pinned: !state.threads[idx]!.pinned,
    updatedAt: Date.now(),
  };
  state.threads[idx] = updated;
  writeMuseState(state);
  return updated;
}

export async function browserGetMuseMessages(threadId: string): Promise<MuseMessage[]> {
  const state = readMuseState();
  return [...(state.messagesByThread[threadId] ?? [])].sort((a, b) => a.createdAt - b.createdAt);
}

export async function browserSendMuseMessage(
  threadId: string | null,
  content: string,
): Promise<SendMuseMessageResult> {
  const clean = content.trim().slice(0, 4000);
  if (!clean) throw new Error('Enter a message for M Muse.');

  const db = browserRuntime.readBrowserDb();
  const state = readMuseState();
  const crm = readCrmSnapshot();
  const lib = readLibrarySnapshot();
  const computers = readPairedComputersMap();
  const minions = db.minions;
  const pendingApprovals = (db.actionApprovals ?? []).filter((a) => a.status === 'pending');

  let thread = threadId ? state.threads.find((t) => t.id === threadId) ?? null : null;
  const now = Date.now();
  if (!thread) {
    thread = {
      id: makeId('mth'),
      title: clean.slice(0, 54),
      pinned: false,
      archived: false,
      lastMessagePreview: '',
      lastMessageAt: null,
      createdAt: now,
      updatedAt: now,
    };
    state.threads = [thread, ...state.threads];
    state.messagesByThread[thread.id] = [];
  } else if (thread.title === 'New conversation' && (state.messagesByThread[thread.id]?.length ?? 0) === 0) {
    thread.title = clean.slice(0, 54);
  }

  const userMessage: MuseMessage = {
    id: makeId('mmsg'),
    threadId: thread.id,
    role: 'user',
    content: clean,
    taskId: null,
    mode: 'direct',
    status: 'completed',
    providerId: null,
    modelId: null,
    citations: [],
    createdAt: now,
    completedAt: now,
  };

  const lower = clean.toLowerCase();
  const replyTs = now + 1;
  const assistantMsgId = makeId('mmsg');

  const citations: MuseCitation[] = [];
  const contextBullets: string[] = [];

  if (crm.openDeals.length > 0) {
    const top = crm.openDeals.slice(0, 3);
    const dealLabels = top.map((d) => `${d.title} (${formatCurrencyMinor(d.amountMinor)}, ${d.stageName})`);
    for (const d of top) {
      citations.push({
        kind: 'crm',
        id: d.id,
        label: d.title,
        detail: `${d.stageName} · ${formatCurrencyMinor(d.amountMinor)}`,
      });
    }
    contextBullets.push(`Open CRM deals: ${dealLabels.join('; ')}.`);
  }

  if (crm.upcomingFollowupsCount > 0) {
    contextBullets.push(
      `Scheduled follow-ups: ${crm.upcomingFollowupsCount} active ${
        crm.upcomingFollowupsCount === 1 ? 'follow-up' : 'follow-ups'
      } tracked in CRM.`,
    );
  }

  const activeAutos = (db.automations ?? []).filter((a) => a.enabled);
  if (activeAutos.length > 0) {
    for (const auto of activeAutos.slice(0, 2)) {
      citations.push({
        kind: 'schedule',
        id: auto.id,
        label: auto.name,
        detail: `${auto.scheduleKind} at ${auto.scheduleTime}`,
      });
    }
    contextBullets.push(
      `Active schedules: ${activeAutos.length} enabled (${activeAutos
        .slice(0, 2)
        .map((a) => `${a.name} (${a.scheduleTime})`)
        .join(', ')}).`,
    );
  }

  if (lib.recent.length > 0) {
    for (const item of lib.recent) {
      citations.push({
        kind: 'library',
        id: item.id,
        label: item.title,
        detail: item.filename,
      });
    }
    contextBullets.push(`Library files available: ${lib.recent.map((i) => i.title).join(', ')}.`);
  }

  if (pendingApprovals.length > 0) {
    contextBullets.push(
      `Pending approvals: ${pendingApprovals.length} ${
        pendingApprovals.length === 1 ? 'action is' : 'actions are'
      } waiting for your review before running.`,
    );
  }

  let assistantContent = '';
  let mode: MuseMessage['mode'] = 'direct';
  let msgStatus: MuseMessage['status'] = 'completed';
  let createdTask: MuseTask | null = null;

  if (shouldProposeHire(lower)) {
    const spec = suggestRoleForHire(lower);
    const botName = pickUniqueBotName(minions, spec.preferredName);
    const taskId = makeId('mtask');
    const instructions = `Help the owner with: ${clean}`;
    const payload: HireBotProposalPayload = {
      name: botName,
      roleId: spec.roleId,
      roleName: spec.roleName,
      characterId: spec.characterId,
      paletteId: spec.paletteId,
      instructions,
    };
    const steps: MuseTaskStep[] = [
      {
        id: makeId('mstep'),
        taskId,
        stepOrder: 1,
        kind: 'context',
        title: `Matched ${spec.roleName} role`,
        detail: `Checked your ${minions.length} existing bots and prepared a fresh workspace profile for ${botName}.`,
        minionId: null,
        minionName: '',
        computerName: 'This computer',
        status: 'completed',
        startedAt: now,
        completedAt: replyTs,
      },
      {
        id: makeId('mstep'),
        taskId,
        stepOrder: 2,
        kind: 'proposal',
        title: `Waiting for your approval to hire ${botName}`,
        detail: 'No bot is created until you click Approve & Hire.',
        minionId: null,
        minionName: botName,
        computerName: 'This computer',
        status: 'awaiting_approval',
        startedAt: replyTs,
        completedAt: null,
      },
    ];
    createdTask = {
      id: taskId,
      threadId: thread.id,
      messageId: assistantMsgId,
      title: `Hire ${botName} (${spec.roleName})`,
      goalText: clean,
      executionMode: 'proposal',
      status: 'awaiting_approval',
      hasSideEffectRisk: false,
      summaryText: `Ready to hire ${botName} as ${spec.roleName} once you approve.`,
      proposalKind: 'hire_bot',
      proposalPayload: payload as unknown as Record<string, unknown>,
      proposalStatus: 'pending',
      steps,
      createdAt: now,
      updatedAt: replyTs,
      completedAt: null,
    };
    assistantContent = `I prepared a proposal to hire **${botName}** as your **${spec.roleName}**. Review the Proposal Card below and choose **Approve & Hire** to add ${botName} to your team, or **Decline** to keep your team unchanged.`;
    mode = 'proposal';
    msgStatus = 'awaiting_approval';
  } else if (shouldProposeSchedule(lower)) {
    const targetBot = minions[0] ?? null;
    if (!targetBot) {
      assistantContent =
        'You do not have a bot hired yet to run a recurring schedule. Ask me to hire a specialist bot first (for example: "Hire a Sales bot") and then I can set up the schedule for you.';
      mode = 'direct';
      msgStatus = 'completed';
    } else {
      const schedTime = parseScheduleTimeHint(lower);
      const { kind: schedKind, days: schedDays, label: cadenceLabel } = parseScheduleKindHint(lower);
      const schedName = lower.includes('sales') || lower.includes('pipeline')
        ? 'Pipeline Digest'
        : lower.includes('cash') || lower.includes('finance')
          ? 'Finance Brief'
          : 'M Muse Daily Brief';
      const taskId = makeId('mtask');
      const payload: CreateScheduleProposalPayload = {
        name: schedName,
        minionId: targetBot.id,
        minionName: targetBot.name,
        prompt: clean,
        scheduleKind: schedKind,
        scheduleTime: schedTime,
        scheduleDays: schedDays,
        cadenceLabel,
      };
      const steps: MuseTaskStep[] = [
        {
          id: makeId('mstep'),
          taskId,
          stepOrder: 1,
          kind: 'context',
          title: `Selected ${targetBot.name} to run this schedule`,
          detail: `${cadenceLabel} at ${schedTime}`,
          minionId: targetBot.id,
          minionName: targetBot.name,
          computerName: 'This computer',
          status: 'completed',
          startedAt: now,
          completedAt: replyTs,
        },
        {
          id: makeId('mstep'),
          taskId,
          stepOrder: 2,
          kind: 'proposal',
          title: `Waiting for your approval to save '${schedName}'`,
          detail: 'No schedule starts running until you approve below.',
          minionId: targetBot.id,
          minionName: targetBot.name,
          computerName: 'This computer',
          status: 'awaiting_approval',
          startedAt: replyTs,
          completedAt: null,
        },
      ];
      createdTask = {
        id: taskId,
        threadId: thread.id,
        messageId: assistantMsgId,
        title: `Create schedule: ${schedName}`,
        goalText: clean,
        executionMode: 'proposal',
        status: 'awaiting_approval',
        hasSideEffectRisk: false,
        summaryText: `${cadenceLabel} at ${schedTime} run by ${targetBot.name}.`,
        proposalKind: 'create_schedule',
        proposalPayload: payload as unknown as Record<string, unknown>,
        proposalStatus: 'pending',
        steps,
        createdAt: now,
        updatedAt: replyTs,
        completedAt: null,
      };
      assistantContent = `I drafted a new schedule **${schedName}** (${cadenceLabel} at ${schedTime}, assigned to **${targetBot.name}**). Review the Proposal Card below and click **Approve & Schedule** to activate it.`;
      mode = 'proposal';
      msgStatus = 'awaiting_approval';
    }
  } else if (shouldOrchestrateTeam(lower, minions)) {
    const specialists = selectSpecialists(lower, minions);
    const taskId = makeId('mtask');
    const hasRisk =
      lower.includes('send email') ||
      lower.includes('pay ') ||
      lower.includes('invoice') ||
      lower.includes('wire') ||
      lower.includes('delete ');
    const namesJoined = specialists.map((m) => m.name).join(', ');
    const steps: MuseTaskStep[] = [
      {
        id: makeId('mstep'),
        taskId,
        stepOrder: 1,
        kind: 'context',
        title: 'Gathered live workspace context',
        detail:
          contextBullets.length === 0
            ? 'Checked team, CRM, Library, and schedules.'
            : contextBullets.join(' '),
        minionId: null,
        minionName: '',
        computerName: 'This computer',
        status: 'completed',
        startedAt: now,
        completedAt: replyTs,
      },
    ];
    const specialistLines: string[] = [];
    let order = 2;
    for (const m of specialists) {
      const compLabel =
        m.assignedComputerId && m.assignedComputerId !== 'local'
          ? computers.nameById.get(m.assignedComputerId) ?? 'Paired computer'
          : 'This computer';
      steps.push({
        id: makeId('mstep'),
        taskId,
        stepOrder: order,
        kind: 'delegate',
        title: `Delegated to ${m.name}`,
        detail: `Consulted ${m.name} (${m.roleId}) on ${compLabel} using current CRM, Calendar, and permitted Library scope.`,
        minionId: m.id,
        minionName: m.name,
        computerName: compLabel,
        status: 'completed',
        startedAt: replyTs,
        completedAt: replyTs,
      });
      order += 1;
      citations.push({
        kind: 'bot',
        id: m.id,
        label: m.name,
        detail: compLabel,
      });
      specialistLines.push(
        `- **${m.name}** (${compLabel}): reviewed workspace priorities and prepared next actions.`,
      );
    }
    steps.push({
      id: makeId('mstep'),
      taskId,
      stepOrder: order,
      kind: 'synthesize',
      title: 'Synthesized unified executive answer',
      detail: 'Combined specialist updates into one clear summary.',
      minionId: null,
      minionName: '',
      computerName: 'This computer',
      status: 'completed',
      startedAt: replyTs,
      completedAt: replyTs,
    });
    createdTask = {
      id: taskId,
      threadId: thread.id,
      messageId: assistantMsgId,
      title: `Coordinated ${namesJoined}`,
      goalText: clean,
      executionMode: 'orchestrated',
      status: 'completed',
      hasSideEffectRisk: hasRisk,
      summaryText: `Combined updates from ${namesJoined}.`,
      proposalKind: null,
      proposalPayload: {},
      proposalStatus: null,
      steps,
      createdAt: now,
      updatedAt: replyTs,
      completedAt: replyTs,
    };
    assistantContent = `I coordinated **${namesJoined}** on your request:\n\n${specialistLines.join('\n')}`;
    if (contextBullets.length > 0) {
      assistantContent += `\n\n**Live workspace context:**\n${contextBullets
        .map((b) => `- ${b}`)
        .join('\n')}`;
    }
    if (hasRisk) {
      assistantContent +=
        '\n\nNo external email or payment was sent automatically — any external action pauses for your Approval Card first.';
    }
    mode = 'orchestrated';
    msgStatus = 'completed';
  } else {
    assistantContent = `Here is your live M-world snapshot:\n\n- **Team:** ${minions.length} active ${
      minions.length === 1 ? 'bot' : 'bots'
    }.\n`;
    if (contextBullets.length === 0) {
      assistantContent +=
        '- **Workspace:** Your CRM pipeline, Library, and Schedules are clean and ready. Ask me to hire a specialist bot, create a recurring schedule, or coordinate a task anytime.';
    } else {
      assistantContent += contextBullets.map((b) => `- ${b}`).join('\n');
    }
    mode = 'direct';
    msgStatus = 'completed';
  }

  const assistantMessage: MuseMessage = {
    id: assistantMsgId,
    threadId: thread.id,
    role: 'assistant',
    content: assistantContent,
    taskId: createdTask?.id ?? null,
    mode,
    status: msgStatus,
    providerId: null,
    modelId: null,
    citations,
    createdAt: replyTs,
    completedAt: replyTs,
  };

  if (createdTask) {
    state.tasks = [createdTask, ...state.tasks];
  }
  const existingMsgs = state.messagesByThread[thread.id] ?? [];
  state.messagesByThread[thread.id] = [...existingMsgs, userMessage, assistantMessage];

  const preview = assistantContent.replace(/\s+/g, ' ').slice(0, 120);
  const updatedThread: MuseThread = {
    ...thread,
    lastMessagePreview: preview,
    lastMessageAt: replyTs,
    updatedAt: replyTs,
  };
  state.threads = state.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t));
  writeMuseState(state);

  return {
    thread: updatedThread,
    userMessage,
    assistantMessage,
    task: createdTask,
  };
}

export async function browserStopMuseTask(taskId: string): Promise<MuseTask> {
  const state = readMuseState();
  const idx = state.tasks.findIndex((t) => t.id === taskId);
  if (idx === -1) throw new Error('Task was not found.');
  const existing = state.tasks[idx]!;
  const now = Date.now();
  const nextStatus =
    existing.hasSideEffectRisk && existing.status === 'running' ? 'needs_review' : 'stopped';
  const nextSummary =
    nextStatus === 'needs_review'
      ? 'Stopped while a side-effecting action was in flight — verify outcome before retrying so nothing is repeated.'
      : 'Stopped by owner.';
  const updated: MuseTask = {
    ...existing,
    status: nextStatus,
    summaryText: nextSummary,
    proposalStatus: existing.proposalStatus === 'pending' ? 'declined' : existing.proposalStatus,
    steps: existing.steps.map((s) =>
      ['pending', 'running', 'awaiting_approval'].includes(s.status)
        ? { ...s, status: 'stopped', completedAt: now }
        : s,
    ),
    updatedAt: now,
    completedAt: now,
  };
  state.tasks[idx] = updated;
  writeMuseState(state);
  return updated;
}

export async function browserResolveMuseProposal(
  taskId: string,
  decision: 'approve' | 'decline',
): Promise<ResolveMuseProposalResult> {
  const state = readMuseState();
  const idx = state.tasks.findIndex((t) => t.id === taskId);
  if (idx === -1) throw new Error('Proposal task was not found.');
  const existing = state.tasks[idx]!;
  if (existing.proposalStatus !== 'pending') {
    throw new Error('This proposal has already been resolved.');
  }
  const now = Date.now();

  if (decision === 'decline') {
    const updated: MuseTask = {
      ...existing,
      status: 'stopped',
      proposalStatus: 'declined',
      summaryText: 'Declined by owner — no changes were made.',
      steps: existing.steps.map((s) =>
        s.status === 'awaiting_approval'
          ? { ...s, title: 'Declined by owner', detail: 'No workspace changes were made.', status: 'declined', completedAt: now }
          : s,
      ),
      updatedAt: now,
      completedAt: now,
    };
    state.tasks[idx] = updated;
    writeMuseState(state);
    return {
      task: updated,
      createdMinion: null,
      createdAutomationId: null,
      note: 'Declined — no changes were made.',
    };
  }

  let createdMinion: Minion | null = null;
  let createdAutomationId: string | null = null;
  let note = '';

  if (existing.proposalKind === 'hire_bot') {
    const payload = existing.proposalPayload as unknown as HireBotProposalPayload;
    createdMinion = await createMinion({
      name: payload.name,
      roleId: payload.roleId,
      characterId: (payload.characterId as MinionCharacterId) || 'mochi',
      paletteId: (payload.paletteId as MinionPaletteId) || 'mint',
      instructions: payload.instructions,
    });
    note = `Hired ${createdMinion.name} (${payload.roleName}) and added them to your team.`;
  } else if (existing.proposalKind === 'create_schedule') {
    const payload = existing.proposalPayload as unknown as CreateScheduleProposalPayload;
    const input: SaveAutomationInput = {
      id: null,
      minionId: payload.minionId,
      name: payload.name,
      prompt: payload.prompt,
      scheduleKind: payload.scheduleKind,
      scheduleTime: payload.scheduleTime,
      scheduleDays: payload.scheduleDays ?? [],
      intervalHours: 4,
      enabled: true,
    };
    const saved = await saveAutomation(input);
    createdAutomationId = saved.id;
    note = `Created schedule '${saved.name}' for ${payload.minionName || 'your bot'}.`;
  } else {
    throw new Error('Unsupported proposal type.');
  }

  const updated: MuseTask = {
    ...existing,
    status: 'completed',
    proposalStatus: 'approved',
    summaryText: note,
    steps: existing.steps.map((s) =>
      s.status === 'awaiting_approval'
        ? { ...s, title: 'Approved by owner', status: 'completed', detail: note, completedAt: now }
        : s,
    ),
    updatedAt: now,
    completedAt: now,
  };
  state.tasks[idx] = updated;
  writeMuseState(state);

  return {
    task: updated,
    createdMinion,
    createdAutomationId,
    note,
  };
}
