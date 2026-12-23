// Strictly lazy browser preview fallback for M Muse (MU.01 Core + MU.02 Dynamic Spaces & Proactive Heartbeats).
// Mirrors `src-tauri/src/muse.rs` & `src-tauri/src/muse_spaces.rs` while reading real M Bots browser DB,
// CRM, Library, Schedules, Pending Approvals, Usage Budgets, and Paired Computers.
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
  DispatchMessengerApprovalInput,
  DispatchMessengerApprovalResult,
  HireBotProposalPayload,
  InboundMessengerOutcome,
  MessengerPairingCodeView,
  MuseCitation,
  MuseHeartbeat,
  MuseHeartbeatRun,
  MuseMessage,
  MuseMessengerApprovalView,
  MuseMessengerLogEntry,
  MuseMessengerPlatform,
  MuseMessengersOverview,
  MuseMessengerView,
  MuseOverview,
  MuseSpaceMetric,
  MuseSpaceView,
  MuseSpaceWidgetItem,
  MuseSpaceWidgetView,
  MuseTask,
  MuseTaskStep,
  MuseThread,
  MuseVoiceCapabilities,
  MuseVoiceCloudProvider,
  MuseVoiceConfigView,
  ResolveMuseProposalResult,
  RunMuseHeartbeatResult,
  SaveMuseHeartbeatInput,
  SendMuseMessageResult,
  UiMode,
  UpdateMuseMessengerConfigInput,
  UpdateMuseVoiceConfigInput,
} from './museApi';

export const BROWSER_MUSE_STORAGE_KEY = 'mbots-v2-muse-preview-v1';
const CRM_STORAGE_KEY = 'mbots-v2-crm-preview-v1';
const LIBRARY_STORAGE_KEY = 'mbots-v2-library-preview-v1';
const COMPUTERS_STORAGE_KEY = 'mbots-v2-computers-preview-v1';

interface StoredChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

interface StoredMuseWidget {
  id: string;
  spaceId: string;
  widgetOrder: number;
  widgetKind: MuseSpaceWidgetView['widgetKind'];
  title: string;
  limit?: number;
  checklistItems?: StoredChecklistItem[];
}

interface StoredMuseSpace {
  id: string;
  title: string;
  description: string;
  iconKey: string;
  templateKind: string;
  pinned: boolean;
  sortOrder: number;
  widgets: StoredMuseWidget[];
  createdAt: number;
  updatedAt: number;
}

interface StoredMuseState {
  threads: MuseThread[];
  messagesByThread: Record<string, MuseMessage[]>;
  tasks: MuseTask[];
  spaces: StoredMuseSpace[];
  heartbeats: MuseHeartbeat[];
  heartbeatRuns: MuseHeartbeatRun[];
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
    if (!raw) {
      return {
        threads: [],
        messagesByThread: {},
        tasks: [],
        spaces: [],
        heartbeats: [],
        heartbeatRuns: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredMuseState>;
    return {
      threads: Array.isArray(parsed.threads) ? parsed.threads : [],
      messagesByThread:
        parsed.messagesByThread && typeof parsed.messagesByThread === 'object'
          ? parsed.messagesByThread
          : {},
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      spaces: Array.isArray(parsed.spaces) ? parsed.spaces : [],
      heartbeats: Array.isArray(parsed.heartbeats) ? parsed.heartbeats : [],
      heartbeatRuns: Array.isArray(parsed.heartbeatRuns) ? parsed.heartbeatRuns : [],
    };
  } catch {
    return {
      threads: [],
      messagesByThread: {},
      tasks: [],
      spaces: [],
      heartbeats: [],
      heartbeatRuns: [],
    };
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
    window.localStorage.removeItem(BROWSER_MUSE_MESSENGERS_KEY);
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
  recent: Array<{ id: string; title: string; filename: string; category: string }>;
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
        category?: string;
        archived?: boolean;
        updatedAt?: number;
      }>;
    };
    const active = (parsed.items ?? [])
      .filter((item) => !item.archived)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    return {
      totalCount: active.length,
      recent: active.slice(0, 6).map((item) => ({
        id: item.id,
        title: item.title || item.filename || 'Saved file',
        filename: item.filename || 'document',
        category: item.category || 'file',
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

function hydrateStoredSpace(stored: StoredMuseSpace): MuseSpaceView {
  const db = browserRuntime.readBrowserDb();
  const crm = readCrmSnapshot();
  const lib = readLibrarySnapshot();
  const computers = readPairedComputersMap();
  const pendingApprovals = (db.actionApprovals ?? []).filter((a) => a.status === 'pending');
  const activeAutos = (db.automations ?? []).filter((a) => a.enabled);
  const roleById = new Map((db.roles ?? []).map((r) => [r.id, r.name]));
  const minionById = new Map(db.minions.map((m) => [m.id, m.name]));

  let badgeCount = 0;
  const widgets: MuseSpaceWidgetView[] = [...stored.widgets]
    .sort((a, b) => a.widgetOrder - b.widgetOrder)
    .map((w) => {
      const limit = Math.max(1, Math.min(12, w.limit ?? 5));
      const metrics: MuseSpaceMetric[] = [];
      const items: MuseSpaceWidgetItem[] = [];
      let emptyText = 'Everything looks clear right now.';

      if (w.widgetKind === 'kpi_strip') {
        metrics.push(
          {
            label: 'Open pipeline',
            value:
              crm.openDeals.length > 0
                ? `${crm.openDeals.length} · ${formatCurrencyMinor(crm.openDealsValueMinor)}`
                : '0 deals',
            tone: 'neutral',
          },
          {
            label: 'Waiting on you',
            value: `${pendingApprovals.length} pending`,
            tone: pendingApprovals.length > 0 ? 'attention' : 'neutral',
          },
          {
            label: 'Schedules',
            value: `${activeAutos.length} active`,
            tone: 'neutral',
          },
          {
            label: 'Team',
            value: `${db.minions.length} ${db.minions.length === 1 ? 'bot' : 'bots'}`,
            tone: 'neutral',
          },
        );
      } else if (w.widgetKind === 'crm_deals') {
        emptyText = 'No open deals tracked in CRM yet.';
        for (const d of crm.openDeals.slice(0, limit)) {
          badgeCount += 1;
          items.push({
            id: d.id,
            title: d.title,
            subtitle: `Stage: ${d.stageName}`,
            badge: formatCurrencyMinor(d.amountMinor),
            done: null,
            targetKind: 'crm',
            targetId: d.id,
          });
        }
      } else if (w.widgetKind === 'pending_approvals') {
        emptyText = 'No external actions waiting for approval.';
        for (const a of pendingApprovals.slice(0, limit)) {
          badgeCount += 1;
          items.push({
            id: a.id,
            title: a.actionTitle,
            subtitle: `${a.minionName} via ${a.appName}`,
            badge:
              a.riskLevel === 'money'
                ? 'Money'
                : a.riskLevel === 'send'
                  ? 'External'
                  : 'Update',
            done: null,
            targetKind: 'apps',
            targetId: a.id,
          });
        }
      } else if (w.widgetKind === 'upcoming_schedules') {
        emptyText = 'No active schedules running yet.';
        for (const auto of activeAutos.slice(0, limit)) {
          items.push({
            id: auto.id,
            title: auto.name,
            subtitle: `Run by ${minionById.get(auto.minionId) ?? 'Bot'} · ${auto.scheduleKind}`,
            badge: auto.scheduleTime,
            done: null,
            targetKind: 'automations',
            targetId: auto.id,
          });
        }
      } else if (w.widgetKind === 'library_recent') {
        emptyText = 'No files saved in Library yet.';
        for (const item of lib.recent.slice(0, limit)) {
          items.push({
            id: item.id,
            title: item.title,
            subtitle: item.filename,
            badge: item.category,
            done: null,
            targetKind: 'library',
            targetId: item.id,
          });
        }
      } else if (w.widgetKind === 'team_roster') {
        emptyText = 'No bots hired yet.';
        for (const m of db.minions.slice(0, limit)) {
          const compName =
            m.assignedComputerId && m.assignedComputerId !== 'local'
              ? computers.nameById.get(m.assignedComputerId) ?? 'Paired computer'
              : 'This computer';
          items.push({
            id: m.id,
            title: m.name,
            subtitle: roleById.get(m.roleId) ?? m.roleId,
            badge: compName,
            done: null,
            targetKind: 'team',
            targetId: m.id,
          });
        }
      } else if (w.widgetKind === 'checklist') {
        emptyText = 'No checklist steps yet.';
        for (const item of w.checklistItems ?? []) {
          if (!item.done) badgeCount += 1;
          items.push({
            id: item.id,
            title: item.text,
            subtitle: item.done ? 'Completed' : 'Open step',
            badge: item.done ? 'Done' : 'To do',
            done: item.done,
            targetKind: null,
            targetId: null,
          });
        }
      }

      return {
        id: w.id,
        spaceId: w.spaceId,
        widgetOrder: w.widgetOrder,
        widgetKind: w.widgetKind,
        title: w.title,
        metrics,
        items,
        emptyText,
      };
    });

  return {
    id: stored.id,
    title: stored.title,
    description: stored.description,
    iconKey: stored.iconKey,
    templateKind: stored.templateKind,
    pinned: stored.pinned,
    sortOrder: stored.sortOrder,
    badgeCount,
    widgets,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  };
}

function buildStoredSpaceFromPrompt(prompt: string, sortOrder: number, now: number): StoredMuseSpace {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const wantsSales =
    lower.includes('sales') ||
    lower.includes('deal') ||
    lower.includes('pipeline') ||
    lower.includes('revenue') ||
    lower.includes('crm');
  const wantsApprovals =
    lower.includes('approval') ||
    lower.includes('review') ||
    lower.includes('safety') ||
    lower.includes('pending');
  const wantsSchedules =
    lower.includes('schedule') ||
    lower.includes('morning') ||
    lower.includes('ops') ||
    lower.includes('daily') ||
    lower.includes('routine');
  const wantsLibrary =
    lower.includes('library') ||
    lower.includes('file') ||
    lower.includes('document') ||
    lower.includes('pricing') ||
    lower.includes('deck');
  const wantsTeam = lower.includes('team') || lower.includes('bot') || lower.includes('roster');

  let title = clean.slice(0, 42) || 'Executive Command Space';
  let description = 'Custom live workspace tracker built by M Muse.';
  let iconKey = 'sparkles';
  let templateKind = 'custom';

  if (wantsSales && wantsApprovals) {
    title = 'Sales & Approvals Tracker';
    description = 'Live open CRM deals alongside actions waiting for your review.';
    iconKey = 'briefcase';
    templateKind = 'pipeline';
  } else if (wantsSales) {
    title = 'Sales Pipeline Space';
    description = 'Live CRM deal progress, key metrics, and follow-up checklist.';
    iconKey = 'briefcase';
    templateKind = 'pipeline';
  } else if (wantsApprovals) {
    title = 'Owner Approvals Hub';
    description = 'Everything waiting for your sign-off before running.';
    iconKey = 'shield';
    templateKind = 'approvals';
  } else if (wantsLibrary) {
    title = 'Knowledge & Files Space';
    description = 'Recent Library deliverables, specs, and team roster.';
    iconKey = 'folder';
    templateKind = 'library_watch';
  } else if (wantsSchedules) {
    title = 'Daily Operations Space';
    description = 'Live active schedules, team roster, and daily review checklist.';
    iconKey = 'calendar';
    templateKind = 'daily_ops';
  }

  const spaceId = makeId('mspace');
  const widgets: StoredMuseWidget[] = [];
  let order = 1;
  const pushWidget = (
    widgetKind: StoredMuseWidget['widgetKind'],
    wtitle: string,
    extra?: Partial<StoredMuseWidget>,
  ) => {
    widgets.push({
      id: makeId('msw'),
      spaceId,
      widgetOrder: order++,
      widgetKind,
      title: wtitle,
      limit: 5,
      ...extra,
    });
  };

  pushWidget('kpi_strip', 'Live Pulse');
  if (wantsSales || (!wantsApprovals && !wantsSchedules && !wantsLibrary && !wantsTeam)) {
    pushWidget('crm_deals', 'Open Deals');
  }
  if (wantsApprovals || wantsSales || (!wantsSchedules && !wantsLibrary)) {
    pushWidget('pending_approvals', 'Waiting for Your Approval');
  }
  if (wantsSchedules || (!wantsSales && !wantsApprovals && !wantsLibrary)) {
    pushWidget('upcoming_schedules', 'Active Schedules');
  }
  if (wantsLibrary) {
    pushWidget('library_recent', 'Recent Library Files');
  }
  if (wantsTeam || wantsSchedules) {
    pushWidget('team_roster', 'Assigned Bots', { limit: 6 });
  }
  pushWidget('checklist', 'Action Checklist', {
    checklistItems: wantsSales
      ? [
          { id: 'chk-1', text: 'Review top open proposal values', done: false },
          { id: 'chk-2', text: 'Approve or decline outbound customer drafts', done: false },
        ]
      : [
          { id: 'chk-1', text: 'Check pending approvals and schedules', done: false },
          { id: 'chk-2', text: 'Confirm next steps with your bots', done: false },
        ],
  });

  return {
    id: spaceId,
    title,
    description,
    iconKey,
    templateKind,
    pinned: true,
    sortOrder,
    widgets,
    createdAt: now,
    updatedAt: now,
  };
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

function shouldBuildSpace(lower: string): boolean {
  return (
    lower.includes('build a space') ||
    lower.includes('create a space') ||
    lower.includes('new space') ||
    lower.includes('build a tracker') ||
    lower.includes('create a tracker') ||
    lower.includes('pin a space')
  );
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

  const spaces = [...state.spaces]
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        a.sortOrder - b.sortOrder ||
        b.updatedAt - a.updatedAt,
    )
    .map(hydrateStoredSpace);

  const heartbeats = [...state.heartbeats].sort(
    (a, b) => Number(b.enabled) - Number(a.enabled) || b.updatedAt - a.updatedAt,
  );
  const unreadHeartbeatRuns = [...state.heartbeatRuns]
    .filter((r) => r.unread && r.status === 'attention')
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 15);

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
      spacesCount: spaces.length,
      unreadHeartbeatsCount: unreadHeartbeatRuns.length,
    },
    threads: sortedThreads,
    recentTasks: sortedTasks,
    pendingApprovals,
    spaces,
    heartbeats,
    unreadHeartbeatRuns,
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
    for (const item of lib.recent.slice(0, 2)) {
      citations.push({
        kind: 'library',
        id: item.id,
        label: item.title,
        detail: item.filename,
      });
    }
    contextBullets.push(
      `Library files available: ${lib.recent
        .slice(0, 2)
        .map((i) => i.title)
        .join(', ')}.`,
    );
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

  if (shouldBuildSpace(lower)) {
    const nextOrder = state.spaces.reduce((m, s) => Math.max(m, s.sortOrder), 0) + 1;
    const storedSpace = buildStoredSpaceFromPrompt(clean, nextOrder, replyTs);
    state.spaces = [storedSpace, ...state.spaces];
    citations.unshift({
      kind: 'space',
      id: storedSpace.id,
      label: storedSpace.title,
      detail: `${storedSpace.widgets.length} live widgets`,
    });
    assistantContent = `I built and pinned your live Space **${storedSpace.title}** with ${storedSpace.widgets.length} real-time widgets.\n\n- **What it tracks:** ${storedSpace.description}\n- Click **${storedSpace.title}** below or open it from **Spaces** in your left sidebar anytime.`;
    mode = 'direct';
    msgStatus = 'completed';
  } else if (shouldProposeHire(lower)) {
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
        '- **Workspace:** Your CRM pipeline, Library, and Schedules are clean and ready. Ask me to build a live Space, hire a specialist bot, create a recurring schedule, or coordinate a task anytime.';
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
          ? {
              ...s,
              title: 'Declined by owner',
              detail: 'No workspace changes were made.',
              status: 'declined',
              completedAt: now,
            }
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

// ---------------------------------------------------------------------------
// MU.02 Dynamic Spaces & Proactive Heartbeats (Browser Parity)
// ---------------------------------------------------------------------------

export async function browserListMuseSpaces(): Promise<MuseSpaceView[]> {
  const state = readMuseState();
  return [...state.spaces]
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        a.sortOrder - b.sortOrder ||
        b.updatedAt - a.updatedAt,
    )
    .map(hydrateStoredSpace);
}

export async function browserCreateMuseSpaceFromPrompt(prompt: string): Promise<MuseSpaceView> {
  if (!prompt.trim()) throw new Error('Describe what you want this Space to track.');
  const state = readMuseState();
  const now = Date.now();
  const nextOrder = state.spaces.reduce((m, s) => Math.max(m, s.sortOrder), 0) + 1;
  const stored = buildStoredSpaceFromPrompt(prompt, nextOrder, now);
  state.spaces = [stored, ...state.spaces];
  writeMuseState(state);
  return hydrateStoredSpace(stored);
}

export async function browserToggleMuseSpacePin(spaceId: string): Promise<MuseSpaceView> {
  const state = readMuseState();
  const idx = state.spaces.findIndex((s) => s.id === spaceId);
  if (idx === -1) throw new Error('Space not found.');
  const updated: StoredMuseSpace = {
    ...state.spaces[idx]!,
    pinned: !state.spaces[idx]!.pinned,
    updatedAt: Date.now(),
  };
  state.spaces[idx] = updated;
  writeMuseState(state);
  return hydrateStoredSpace(updated);
}

export async function browserDeleteMuseSpace(spaceId: string): Promise<void> {
  const state = readMuseState();
  state.spaces = state.spaces.filter((s) => s.id !== spaceId);
  writeMuseState(state);
}

export async function browserToggleMuseChecklistItem(
  widgetId: string,
  itemId: string,
): Promise<MuseSpaceView> {
  const state = readMuseState();
  const now = Date.now();
  let targetSpace: StoredMuseSpace | null = null;
  state.spaces = state.spaces.map((space) => {
    const hasWidget = space.widgets.some((w) => w.id === widgetId && w.widgetKind === 'checklist');
    if (!hasWidget) return space;
    const nextWidgets = space.widgets.map((w) => {
      if (w.id !== widgetId) return w;
      return {
        ...w,
        checklistItems: (w.checklistItems ?? []).map((item) =>
          item.id === itemId ? { ...item, done: !item.done } : item,
        ),
      };
    });
    const nextSpace: StoredMuseSpace = { ...space, widgets: nextWidgets, updatedAt: now };
    targetSpace = nextSpace;
    return nextSpace;
  });
  if (!targetSpace) throw new Error('Checklist widget not found.');
  writeMuseState(state);
  return hydrateStoredSpace(targetSpace);
}

export async function browserListMuseHeartbeats(): Promise<MuseHeartbeat[]> {
  const state = readMuseState();
  return [...state.heartbeats].sort(
    (a, b) => Number(b.enabled) - Number(a.enabled) || b.updatedAt - a.updatedAt,
  );
}

export async function browserSaveMuseHeartbeat(
  input: SaveMuseHeartbeatInput,
): Promise<MuseHeartbeat> {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Enter a name for this Heartbeat.');
  const state = readMuseState();
  const now = Date.now();
  const intervalMinutes = Math.max(15, Math.min(1440, input.intervalMinutes ?? 60));
  const quietWhenCalm = input.quietWhenCalm ?? true;
  const enabled = input.enabled ?? false;
  const nextRunAt = enabled ? now + intervalMinutes * 60_000 : null;

  if (input.id) {
    const idx = state.heartbeats.findIndex((h) => h.id === input.id);
    if (idx === -1) throw new Error('Heartbeat not found.');
    const updated: MuseHeartbeat = {
      ...state.heartbeats[idx]!,
      name: cleanName.slice(0, 80),
      kind: input.kind,
      description: (input.description ?? '').trim().slice(0, 240),
      intervalMinutes,
      quietWhenCalm,
      enabled,
      nextRunAt,
      updatedAt: now,
    };
    state.heartbeats[idx] = updated;
    writeMuseState(state);
    return updated;
  }

  const created: MuseHeartbeat = {
    id: makeId('mhb'),
    name: cleanName.slice(0, 80),
    kind: input.kind,
    description: (input.description ?? '').trim().slice(0, 240),
    intervalMinutes,
    quietWhenCalm,
    enabled,
    lastRunAt: null,
    lastStatus: 'idle',
    lastSummary: '',
    nextRunAt,
    createdAt: now,
    updatedAt: now,
  };
  state.heartbeats = [created, ...state.heartbeats];
  writeMuseState(state);
  return created;
}

export async function browserSetMuseHeartbeatEnabled(
  heartbeatId: string,
  enabled: boolean,
): Promise<MuseHeartbeat> {
  const state = readMuseState();
  const idx = state.heartbeats.findIndex((h) => h.id === heartbeatId);
  if (idx === -1) throw new Error('Heartbeat not found.');
  const now = Date.now();
  const cur = state.heartbeats[idx]!;
  const updated: MuseHeartbeat = {
    ...cur,
    enabled,
    nextRunAt: enabled ? now + cur.intervalMinutes * 60_000 : null,
    updatedAt: now,
  };
  state.heartbeats[idx] = updated;
  writeMuseState(state);
  return updated;
}

export async function browserDeleteMuseHeartbeat(heartbeatId: string): Promise<void> {
  const state = readMuseState();
  state.heartbeats = state.heartbeats.filter((h) => h.id !== heartbeatId);
  state.heartbeatRuns = state.heartbeatRuns.filter((r) => r.heartbeatId !== heartbeatId);
  writeMuseState(state);
}

export async function browserRunMuseHeartbeatNow(
  heartbeatId: string,
): Promise<RunMuseHeartbeatResult> {
  const state = readMuseState();
  const idx = state.heartbeats.findIndex((h) => h.id === heartbeatId);
  if (idx === -1) throw new Error('Heartbeat not found.');
  const hb = state.heartbeats[idx]!;
  const db = browserRuntime.readBrowserDb();
  const crm = readCrmSnapshot();
  const now = Date.now();

  const pendingApps = (db.actionApprovals ?? []).filter((a) => a.status === 'pending').length;
  const pendingProposals = state.tasks.filter(
    (t) => t.status === 'awaiting_approval' && t.proposalStatus === 'pending',
  ).length;
  const activeAutos = (db.automations ?? []).filter((a) => a.enabled).length;
  const openBudgetAlerts = (db.usageState?.budgetAlerts ?? []).filter(
    (a) => !a.acknowledgedAt,
  ).length;
  const failedRuns = (db.automationRuns ?? []).filter(
    (r) => r.status === 'failed' || r.status === 'missed',
  ).length;

  let needsAttention = false;
  let headline = 'Workspace is calm.';
  let detail = 'Nothing requires your attention right now.';
  let actionPrompt = '';
  let targetKind: string | null = null;

  if (hb.kind === 'approval_nudge') {
    const total = pendingApps + pendingProposals;
    if (total > 0) {
      needsAttention = true;
      headline = `${total} ${total === 1 ? 'item is' : 'items are'} waiting for your review`;
      detail = `${pendingApps} external app ${pendingApps === 1 ? 'action' : 'actions'} and ${pendingProposals} M Muse ${pendingProposals === 1 ? 'proposal' : 'proposals'}.`;
      actionPrompt = 'Summarize everything waiting for my approval right now.';
      targetKind = 'apps';
    } else {
      headline = 'All approvals are clear.';
      detail = 'No pending external actions or proposals.';
    }
  } else if (hb.kind === 'stale_deals') {
    if (crm.openDeals.length > 0) {
      needsAttention = true;
      headline = `${crm.openDeals.length} open ${crm.openDeals.length === 1 ? 'deal' : 'deals'} (${formatCurrencyMinor(crm.openDealsValueMinor)}) in pipeline`;
      detail = `${crm.upcomingFollowupsCount} active ${crm.upcomingFollowupsCount === 1 ? 'follow-up' : 'follow-ups'} tracked in CRM — review next moves with your team.`;
      actionPrompt = "Coordinate my team to review open deals and prepare today's follow-up plan.";
      targetKind = 'crm';
    } else {
      headline = 'Pipeline is quiet.';
      detail = 'No open CRM deals require attention right now.';
    }
  } else if (hb.kind === 'budget_watch') {
    if (openBudgetAlerts > 0) {
      needsAttention = true;
      headline = `${openBudgetAlerts} usage budget ${openBudgetAlerts === 1 ? 'alert needs' : 'alerts need'} attention`;
      detail = 'One or more monthly or daily usage thresholds crossed your limit.';
      actionPrompt = 'Give me a live summary of my business across CRM, schedules, and files.';
      targetKind = 'usage';
    } else {
      headline = 'Usage budgets are within limits.';
      detail = 'No active budget alerts.';
    }
  } else if (hb.kind === 'schedule_digest') {
    if (failedRuns > 0) {
      needsAttention = true;
      headline = `${failedRuns} scheduled ${failedRuns === 1 ? 'run needs' : 'runs need'} a look`;
      detail = `${activeAutos} active schedules configured.`;
      actionPrompt = 'Give me a live summary of my business across CRM, schedules, and files.';
      targetKind = 'automations';
    } else {
      headline = `${activeAutos} schedules running smoothly.`;
      detail = 'No missed or failed schedule runs.';
    }
  } else if (pendingApps > 0 || crm.openDeals.length > 0) {
    needsAttention = true;
    headline = `Morning pulse: ${crm.openDeals.length} open ${crm.openDeals.length === 1 ? 'deal' : 'deals'}, ${pendingApps} pending ${pendingApps === 1 ? 'approval' : 'approvals'}`;
    detail = `${activeAutos} active schedules tracked across your workspace.`;
    actionPrompt = 'Give me a live summary of my business across CRM, schedules, and files.';
    targetKind = 'briefing';
  }

  const nextRunAt = hb.enabled ? now + hb.intervalMinutes * 60_000 : null;

  if (!needsAttention && hb.quietWhenCalm) {
    const updated: MuseHeartbeat = {
      ...hb,
      lastRunAt: now,
      lastStatus: 'calm',
      lastSummary: headline,
      nextRunAt,
      updatedAt: now,
    };
    state.heartbeats[idx] = updated;
    writeMuseState(state);
    return { heartbeat: updated, run: null, stayedQuiet: true };
  }

  const status = needsAttention ? 'attention' : 'calm';
  const run: MuseHeartbeatRun = {
    id: makeId('mhbr'),
    heartbeatId: hb.id,
    heartbeatName: hb.name,
    status,
    headline,
    detail,
    actionPrompt,
    targetKind,
    unread: needsAttention,
    createdAt: now,
    acknowledgedAt: null,
  };
  const updated: MuseHeartbeat = {
    ...hb,
    lastRunAt: now,
    lastStatus: status,
    lastSummary: headline,
    nextRunAt,
    updatedAt: now,
  };
  state.heartbeats[idx] = updated;
  state.heartbeatRuns = [run, ...state.heartbeatRuns].slice(0, 50);
  writeMuseState(state);
  return { heartbeat: updated, run, stayedQuiet: false };
}

export async function browserAcknowledgeMuseHeartbeatRun(runId: string): Promise<void> {
  const state = readMuseState();
  const now = Date.now();
  state.heartbeatRuns = state.heartbeatRuns.map((r) =>
    r.id === runId
      ? {
          ...r,
          unread: false,
          status: r.status === 'attention' ? 'dismissed' : r.status,
          acknowledgedAt: now,
        }
      : r,
  );
  writeMuseState(state);
}

export async function browserGetMuseHeartbeatRuns(limit = 25): Promise<MuseHeartbeatRun[]> {
  const state = readMuseState();
  return [...state.heartbeatRuns]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, Math.max(1, Math.min(50, limit)));
}

// ---------------------------------------------------------------------------
// MU.03 Voice Config & Masked Secret Preview Storage (Browser Parity)
// ---------------------------------------------------------------------------

const VOICE_CONFIG_STORAGE_KEY = 'mbots-v2-muse-voice-config-v1';
const VOICE_SECRET_HINT_KEY = 'mbots-v2-muse-voice-hints-v1';

interface StoredVoicePrefs {
  engineMode: 'browser_native' | 'local_offline' | 'cloud_realtime';
  cloudProvider: MuseVoiceCloudProvider;
  autoSpeakReplies: boolean;
  handsFreeLoop: boolean;
  bargeInEnabled: boolean;
  speechRate: number;
  language: string;
  voiceName: string;
  whisperBinaryPath: string;
  piperBinaryPath: string;
}

interface StoredVoiceHints {
  openaiKeyHint: string | null;
  geminiKeyHint: string | null;
}

const DEFAULT_VOICE_PREFS: StoredVoicePrefs = {
  engineMode: 'browser_native',
  cloudProvider: 'openai_realtime',
  autoSpeakReplies: true,
  handsFreeLoop: true,
  bargeInEnabled: true,
  speechRate: 1.0,
  language: 'en-US',
  voiceName: '',
  whisperBinaryPath: '',
  piperBinaryPath: '',
};

function readVoicePrefs(): StoredVoicePrefs {
  try {
    const raw = window.localStorage.getItem(VOICE_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_PREFS };
    return { ...DEFAULT_VOICE_PREFS, ...(JSON.parse(raw) as Partial<StoredVoicePrefs>) };
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

function readVoiceHints(): StoredVoiceHints {
  try {
    const raw = window.localStorage.getItem(VOICE_SECRET_HINT_KEY);
    if (!raw) return { openaiKeyHint: null, geminiKeyHint: null };
    const parsed = JSON.parse(raw) as Partial<StoredVoiceHints>;
    return {
      openaiKeyHint: typeof parsed.openaiKeyHint === 'string' ? parsed.openaiKeyHint : null,
      geminiKeyHint: typeof parsed.geminiKeyHint === 'string' ? parsed.geminiKeyHint : null,
    };
  } catch {
    return { openaiKeyHint: null, geminiKeyHint: null };
  }
}

function maskVoiceHint(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 6) return '••••••';
  return `${clean.slice(0, 3)}…${clean.slice(-4)}`;
}

function buildVoiceView(prefs: StoredVoicePrefs, hints: StoredVoiceHints): MuseVoiceConfigView {
  return {
    ...prefs,
    whisperDetected: Boolean(prefs.whisperBinaryPath.trim()),
    piperDetected: Boolean(prefs.piperBinaryPath.trim()),
    hasOpenaiKey: Boolean(hints.openaiKeyHint),
    openaiKeyHint: hints.openaiKeyHint,
    hasGeminiKey: Boolean(hints.geminiKeyHint),
    geminiKeyHint: hints.geminiKeyHint,
  };
}

export async function browserGetMuseVoiceConfig(): Promise<MuseVoiceConfigView> {
  return buildVoiceView(readVoicePrefs(), readVoiceHints());
}

export async function browserUpdateMuseVoiceConfig(
  input: UpdateMuseVoiceConfigInput,
): Promise<MuseVoiceConfigView> {
  const prev = readVoicePrefs();
  const next: StoredVoicePrefs = {
    engineMode: input.engineMode ?? prev.engineMode,
    cloudProvider: input.cloudProvider ?? prev.cloudProvider,
    autoSpeakReplies: input.autoSpeakReplies ?? prev.autoSpeakReplies,
    handsFreeLoop: input.handsFreeLoop ?? prev.handsFreeLoop,
    bargeInEnabled: input.bargeInEnabled ?? prev.bargeInEnabled,
    speechRate:
      input.speechRate !== undefined
        ? Math.round(Math.max(0.75, Math.min(1.5, input.speechRate)) * 100) / 100
        : prev.speechRate,
    language: input.language?.trim() || prev.language,
    voiceName: input.voiceName !== undefined ? input.voiceName.trim() : prev.voiceName,
    whisperBinaryPath:
      input.whisperBinaryPath !== undefined
        ? input.whisperBinaryPath.trim()
        : prev.whisperBinaryPath,
    piperBinaryPath:
      input.piperBinaryPath !== undefined ? input.piperBinaryPath.trim() : prev.piperBinaryPath,
  };
  try {
    window.localStorage.setItem(VOICE_CONFIG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in browser fallback.
  }
  notifyListeners();
  return buildVoiceView(next, readVoiceHints());
}

export async function browserSetMuseVoiceApiKey(
  provider: MuseVoiceCloudProvider,
  apiKey: string | null,
): Promise<MuseVoiceConfigView> {
  const hints = readVoiceHints();
  const clean = apiKey?.trim() ?? '';
  if (clean && clean.length < 8) {
    throw new Error('Enter a valid provider key.');
  }
  // Never store raw secret in browser preview localStorage; store masked hint only.
  const nextHint = clean ? maskVoiceHint(clean) : null;
  if (provider === 'gemini_live') {
    hints.geminiKeyHint = nextHint;
  } else {
    hints.openaiKeyHint = nextHint;
  }
  try {
    window.localStorage.setItem(VOICE_SECRET_HINT_KEY, JSON.stringify(hints));
  } catch {
    // Ignore storage quota errors.
  }
  notifyListeners();
  return buildVoiceView(readVoicePrefs(), hints);
}

export async function browserProbeMuseVoiceCapabilities(): Promise<MuseVoiceCapabilities> {
  const cfg = await browserGetMuseVoiceConfig();
  const cloudReady =
    cfg.cloudProvider === 'gemini_live' ? cfg.hasGeminiKey : cfg.hasOpenaiKey;
  return {
    builtInAvailable: true,
    whisperDetected: cfg.whisperDetected,
    piperDetected: cfg.piperDetected,
    cloudReady,
    summary:
      cfg.engineMode === 'cloud_realtime' && cloudReady
        ? 'Encrypted provider key is saved in your OS vault for realtime voice.'
        : 'Built-in OS voice is ready immediately with zero extra setup.',
  };
}

// ---------------------------------------------------------------------------
// MU.04 Local-First Telegram & WhatsApp Connectors (Browser Parity)
// ---------------------------------------------------------------------------

export const BROWSER_MUSE_MESSENGERS_KEY = 'mbots-v2-muse-messengers-v1';
const MESSENGER_PAIRING_TTL_MS = 10 * 60 * 1000;
const MESSENGER_APPROVAL_TTL_MS = 10 * 60 * 1000;

interface StoredMessengerConfig {
  platform: MuseMessengerPlatform;
  enabled: boolean;
  transportMode: 'long_polling' | 'cloud_api' | 'local_qr_bridge';
  botLabel: string;
  phoneNumberId: string;
  qrBridgeUrl: string;
  secretHint: string | null;
  allowlistedSenderId: string;
  allowlistedDisplayName: string;
  pairingCodeHash: string | null;
  pairingCodeHint: string;
  pairingExpiresAt: number | null;
  lastStatus: string;
  lastError: string | null;
  lastSeenAt: number | null;
  updatedAt: number;
}

interface StoredMessengerApproval extends MuseMessengerApprovalView {
  codeHash: string | null;
}

interface StoredMessengerSession {
  platform: MuseMessengerPlatform;
  senderId: string;
  senderName: string;
  museThreadId: string;
  pairedAt: number;
  revokedAt: number | null;
}

interface StoredMessengersState {
  telegram: StoredMessengerConfig;
  whatsapp: StoredMessengerConfig;
  sessions: StoredMessengerSession[];
  approvals: StoredMessengerApproval[];
  log: MuseMessengerLogEntry[];
}

function defaultMessengerConfig(platform: MuseMessengerPlatform): StoredMessengerConfig {
  return {
    platform,
    enabled: false,
    transportMode: platform === 'telegram' ? 'long_polling' : 'cloud_api',
    botLabel: '',
    phoneNumberId: '',
    qrBridgeUrl: '',
    secretHint: null,
    allowlistedSenderId: '',
    allowlistedDisplayName: '',
    pairingCodeHash: null,
    pairingCodeHint: '',
    pairingExpiresAt: null,
    lastStatus: 'off',
    lastError: null,
    lastSeenAt: null,
    updatedAt: 0,
  };
}

function hashBrowserCode(domain: string, code: string): string {
  const input = `${domain}:${code.trim().toUpperCase()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function randomDigits(count: number): string {
  const buf = new Uint8Array(count);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < count; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < count; i += 1) {
    out += String(buf[i]! % 10);
  }
  return out;
}

function validateBrowserLoopbackUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid local bridge address (for example http://127.0.0.1:48170).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Local QR bridge must use http://127.0.0.1 or http://localhost.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
    throw new Error('For security, the local QR bridge must stay on localhost (127.0.0.1).');
  }
  return trimmed.slice(0, 256);
}

function isBrowserHighRiskApproval(riskLevel: string, summary: string): boolean {
  const rl = riskLevel.trim().toLowerCase();
  if (rl === 'money' || rl === 'payment' || rl === 'destructive') return true;
  const lower = summary.toLowerCase();
  return (
    lower.includes('pay ') ||
    lower.includes('payment') ||
    lower.includes('wire ') ||
    lower.includes('transfer funds') ||
    lower.includes('refund ') ||
    lower.includes('charge ') ||
    lower.includes('delete all') ||
    lower.includes('delete ') ||
    lower.includes('wipe ') ||
    lower.includes('drop ') ||
    lower.includes('remove account') ||
    lower.includes('invoice payment')
  );
}

function readMessengersState(): StoredMessengersState {
  const empty: StoredMessengersState = {
    telegram: defaultMessengerConfig('telegram'),
    whatsapp: defaultMessengerConfig('whatsapp'),
    sessions: [],
    approvals: [],
    log: [],
  };
  try {
    const raw = window.localStorage.getItem(BROWSER_MUSE_MESSENGERS_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<StoredMessengersState>;
    return {
      telegram: { ...empty.telegram, ...(parsed.telegram ?? {}), platform: 'telegram' },
      whatsapp: { ...empty.whatsapp, ...(parsed.whatsapp ?? {}), platform: 'whatsapp' },
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
      log: Array.isArray(parsed.log) ? parsed.log : [],
    };
  } catch {
    return empty;
  }
}

function writeMessengersState(state: StoredMessengersState): void {
  try {
    window.localStorage.setItem(BROWSER_MUSE_MESSENGERS_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in browser preview.
  }
  notifyListeners();
}

function pushMessengerLog(
  state: StoredMessengersState,
  platform: MuseMessengerPlatform,
  direction: 'inbound' | 'outbound' | 'system',
  senderId: string,
  outcome: string,
  detail: string,
): void {
  state.log = [
    {
      id: makeId('mmlog'),
      platform,
      direction,
      senderId: senderId.slice(0, 120),
      outcome,
      detail: detail.slice(0, 500),
      createdAt: Date.now(),
    },
    ...state.log,
  ].slice(0, 80);
}

function toMessengerView(cfg: StoredMessengerConfig): MuseMessengerView {
  const now = Date.now();
  const pairingActive = Boolean(
    cfg.pairingCodeHash && cfg.pairingExpiresAt && cfg.pairingExpiresAt > now,
  );
  return {
    platform: cfg.platform,
    enabled: cfg.enabled,
    transportMode: cfg.transportMode,
    botLabel: cfg.botLabel,
    phoneNumberId: cfg.phoneNumberId,
    qrBridgeUrl: cfg.qrBridgeUrl,
    hasSecret: Boolean(cfg.secretHint),
    secretHint: cfg.secretHint,
    allowlistedSenderId: cfg.allowlistedSenderId,
    allowlistedDisplayName: cfg.allowlistedDisplayName,
    paired: Boolean(cfg.allowlistedSenderId.trim()),
    pairingActive,
    pairingCodeHint: pairingActive ? cfg.pairingCodeHint : '',
    pairingExpiresAt: pairingActive ? cfg.pairingExpiresAt : null,
    lastStatus: cfg.lastStatus,
    lastError: cfg.lastError,
    lastSeenAt: cfg.lastSeenAt,
    updatedAt: cfg.updatedAt,
  };
}

function stripApprovalHash(a: StoredMessengerApproval): MuseMessengerApprovalView {
  return {
    id: a.id,
    platform: a.platform,
    targetKind: a.targetKind,
    targetId: a.targetId,
    riskTier: a.riskTier,
    codeHint: a.codeHint,
    summary: a.summary,
    status: a.status,
    expiresAt: a.expiresAt,
    createdAt: a.createdAt,
    resolvedAt: a.resolvedAt,
  };
}

export async function browserGetMuseMessengersOverview(): Promise<MuseMessengersOverview> {
  const state = readMessengersState();
  return {
    telegram: toMessengerView(state.telegram),
    whatsapp: toMessengerView(state.whatsapp),
    pendingApprovals: state.approvals
      .filter((a) => a.status === 'pending' || a.status === 'blocked_desktop_only')
      .slice(0, 20)
      .map(stripApprovalHash),
    recentLog: state.log.slice(0, 40),
  };
}

export async function browserUpdateMuseMessengerConfig(
  input: UpdateMuseMessengerConfigInput,
): Promise<MuseMessengerView> {
  const state = readMessengersState();
  const cfg = input.platform === 'whatsapp' ? state.whatsapp : state.telegram;
  const now = Date.now();

  if (input.transportMode) {
    if (input.platform === 'telegram') {
      cfg.transportMode = 'long_polling';
    } else if (
      input.transportMode === 'cloud_api' ||
      input.transportMode === 'local_qr_bridge'
    ) {
      cfg.transportMode = input.transportMode;
    } else {
      throw new Error('Choose Official Cloud or Local QR Bridge for WhatsApp.');
    }
  }
  if (input.botLabel !== undefined) cfg.botLabel = input.botLabel.trim().slice(0, 80);
  if (input.phoneNumberId !== undefined) {
    cfg.phoneNumberId = input.phoneNumberId.trim().slice(0, 64);
  }
  if (input.qrBridgeUrl !== undefined) {
    cfg.qrBridgeUrl = validateBrowserLoopbackUrl(input.qrBridgeUrl);
  }
  if (input.enabled !== undefined) {
    cfg.enabled = input.enabled;
  }

  cfg.lastStatus = !cfg.enabled
    ? 'off'
    : cfg.allowlistedSenderId.trim()
      ? 'connected'
      : cfg.secretHint || (cfg.platform === 'whatsapp' && cfg.transportMode === 'local_qr_bridge' && cfg.qrBridgeUrl)
        ? 'awaiting_pairing'
        : 'setup_needed';
  cfg.lastError = null;
  cfg.updatedAt = now;

  const transportLabel =
    cfg.transportMode === 'local_qr_bridge'
      ? 'Local QR Bridge'
      : cfg.transportMode === 'cloud_api'
        ? 'Official Cloud'
        : 'Long-polling';
  pushMessengerLog(
    state,
    input.platform,
    'system',
    '',
    'config_updated',
    cfg.enabled
      ? `Enabled (${transportLabel})`
      : 'Disabled — zero background polling or sockets',
  );
  writeMessengersState(state);
  return toMessengerView(cfg);
}

export async function browserSetMuseMessengerSecret(
  platform: MuseMessengerPlatform,
  secret: string | null,
): Promise<MuseMessengerView> {
  const state = readMessengersState();
  const cfg = platform === 'whatsapp' ? state.whatsapp : state.telegram;
  const clean = secret?.trim() ?? '';
  if (clean && clean.length < 10) {
    throw new Error('Enter a valid bot or access token.');
  }
  // Never persist raw token in browser localStorage; store masked hint only.
  cfg.secretHint = clean ? maskVoiceHint(clean) : null;
  cfg.updatedAt = Date.now();
  if (cfg.enabled) {
    cfg.lastStatus = cfg.allowlistedSenderId.trim()
      ? 'connected'
      : cfg.secretHint
        ? 'awaiting_pairing'
        : 'setup_needed';
  }
  pushMessengerLog(
    state,
    platform,
    'system',
    '',
    clean ? 'secret_saved' : 'secret_cleared',
    clean ? 'Saved encrypted token in OS vault.' : 'Cleared saved token from OS vault.',
  );
  writeMessengersState(state);
  return toMessengerView(cfg);
}

export async function browserCreateMessengerPairingCode(
  platform: MuseMessengerPlatform,
): Promise<MessengerPairingCodeView> {
  const state = readMessengersState();
  const cfg = platform === 'whatsapp' ? state.whatsapp : state.telegram;
  const now = Date.now();
  const code = randomDigits(6);
  const expiresAt = now + MESSENGER_PAIRING_TTL_MS;
  cfg.pairingCodeHash = hashBrowserCode('mbots-muse-pair-v1', code);
  cfg.pairingCodeHint = `•••${code.slice(-3)}`;
  cfg.pairingExpiresAt = expiresAt;
  cfg.updatedAt = now;

  pushMessengerLog(
    state,
    platform,
    'system',
    '',
    'pairing_code_created',
    `Generated single-use 6-digit pairing code (hint ${cfg.pairingCodeHint}, valid 10 min).`,
  );
  writeMessengersState(state);

  const label = platform === 'telegram' ? 'Telegram bot' : 'WhatsApp chat';
  return {
    platform,
    pairingCode: code,
    expiresAt,
    instruction: `Send "/pair ${code}" from your own ${label} within 10 minutes. Only your account will be allowlisted.`,
  };
}

export async function browserRevokeMessengerSender(
  platform: MuseMessengerPlatform,
): Promise<MuseMessengerView> {
  const state = readMessengersState();
  const cfg = platform === 'whatsapp' ? state.whatsapp : state.telegram;
  const now = Date.now();
  const prevSender = cfg.allowlistedSenderId;
  cfg.allowlistedSenderId = '';
  cfg.allowlistedDisplayName = '';
  cfg.pairingCodeHash = null;
  cfg.pairingCodeHint = '';
  cfg.pairingExpiresAt = null;
  cfg.lastStatus = cfg.enabled ? 'awaiting_pairing' : 'off';
  cfg.updatedAt = now;

  state.sessions = state.sessions.map((s) =>
    s.platform === platform && !s.revokedAt ? { ...s, revokedAt: now } : s,
  );
  state.approvals = state.approvals.map((a) =>
    a.platform === platform && a.status === 'pending'
      ? { ...a, status: 'expired', resolvedAt: now }
      : a,
  );
  pushMessengerLog(
    state,
    platform,
    'system',
    prevSender,
    'revoked',
    'Revoked paired account and cleared active sessions immediately.',
  );
  writeMessengersState(state);
  return toMessengerView(cfg);
}

export async function browserDispatchMessengerApprovalChallenge(
  input: DispatchMessengerApprovalInput,
): Promise<DispatchMessengerApprovalResult> {
  const state = readMessengersState();
  const now = Date.now();
  const expiresAt = now + MESSENGER_APPROVAL_TTL_MS;
  const summary = input.summary.trim().slice(0, 280);
  const highRisk = isBrowserHighRiskApproval(input.riskLevel, summary);
  const id = makeId('mappr');

  let oneTimeCode: string | null = null;
  let codeHash: string | null = null;
  let codeHint = '';
  let status: StoredMessengerApproval['status'] = 'pending';
  let riskTier: 'routine' | 'high_risk' = 'routine';
  let messageSent: string;

  if (highRisk) {
    riskTier = 'high_risk';
    status = 'blocked_desktop_only';
    messageSent = `High-risk action blocked in ${
      input.platform === 'telegram' ? 'Telegram' : 'WhatsApp'
    }: "${summary}". Confirm directly inside M Bots Desktop or paired M Bots Mobile app.`;
    pushMessengerLog(
      state,
      input.platform,
      'outbound',
      '',
      'blocked_desktop_only',
      `Locked high-risk action to Desktop/Mobile only: ${summary}`,
    );
  } else {
    oneTimeCode = randomDigits(4);
    codeHash = hashBrowserCode('mbots-muse-appr-v1', oneTimeCode);
    codeHint = `••${oneTimeCode.slice(-2)}`;
    messageSent = `Approval requested: ${summary}. Reply APPROVE ${oneTimeCode} to confirm or DECLINE ${oneTimeCode} to cancel (expires in 10 min).`;
    pushMessengerLog(
      state,
      input.platform,
      'outbound',
      '',
      'approval_dispatched',
      `Sent routine approval challenge (hint ${codeHint}): ${summary}`,
    );
  }

  const record: StoredMessengerApproval = {
    id,
    platform: input.platform,
    targetKind: input.targetKind,
    targetId: input.targetId,
    riskTier,
    codeHash,
    codeHint,
    summary,
    status,
    expiresAt,
    createdAt: now,
    resolvedAt: null,
  };
  state.approvals = [record, ...state.approvals].slice(0, 50);
  writeMessengersState(state);

  return {
    approval: stripApprovalHash(record),
    oneTimeCode,
    messageSent,
  };
}

function parseBrowserPairCommand(text: string): string | null {
  const lower = text.trim().toLowerCase();
  const rest = lower.startsWith('/pair ')
    ? lower.slice(6)
    : lower.startsWith('pair ')
      ? lower.slice(5)
      : null;
  if (!rest) return null;
  const digits = rest.replace(/\D/g, '');
  return digits.length === 6 ? digits : null;
}

function parseBrowserApprovalCommand(text: string): { decision: 'approve' | 'decline'; token: string } | null {
  const lower = text.trim().toLowerCase();
  for (const [prefix, decision] of [
    ['approve ', 'approve'],
    ['/approve ', 'approve'],
    ['decline ', 'decline'],
    ['/decline ', 'decline'],
  ] as const) {
    if (lower.startsWith(prefix)) {
      const token = lower.slice(prefix.length).trim();
      if (token) return { decision, token };
    }
  }
  return null;
}

export async function browserSimulateMessengerInbound(
  platform: MuseMessengerPlatform,
  senderIdRaw: string,
  senderNameRaw: string,
  textRaw: string,
): Promise<InboundMessengerOutcome> {
  const senderId = senderIdRaw.trim();
  const senderName = senderNameRaw.trim();
  const text = textRaw.trim();
  if (!senderId || !text) {
    throw new Error('Sender and message text are required.');
  }

  const state = readMessengersState();
  const cfg = platform === 'whatsapp' ? state.whatsapp : state.telegram;
  const now = Date.now();

  if (!cfg.enabled) {
    pushMessengerLog(
      state,
      platform,
      'inbound',
      senderId,
      'denied_unpaired',
      'Ignored message because connector is turned off.',
    );
    writeMessengersState(state);
    return {
      allowed: false,
      outcome: 'denied_unpaired',
      replyText: 'Connector is turned off on M Bots Desktop.',
      threadId: null,
      proposalCode: null,
    };
  }

  const pairCode = parseBrowserPairCommand(text);
  if (pairCode) {
    const candidateHash = hashBrowserCode('mbots-muse-pair-v1', pairCode);
    const validPair = Boolean(
      cfg.pairingCodeHash &&
        cfg.pairingCodeHash === candidateHash &&
        cfg.pairingExpiresAt &&
        cfg.pairingExpiresAt > now,
    );
    if (validPair) {
      const displayName = senderName || senderId;
      const thread = await browserCreateMuseThread(
        `${platform === 'telegram' ? 'Telegram' : 'WhatsApp'} (${displayName})`,
      );
      cfg.allowlistedSenderId = senderId;
      cfg.allowlistedDisplayName = displayName;
      cfg.pairingCodeHash = null;
      cfg.pairingCodeHint = '';
      cfg.pairingExpiresAt = null;
      cfg.lastStatus = 'connected';
      cfg.lastSeenAt = now;
      cfg.updatedAt = now;
      state.sessions = [
        {
          platform,
          senderId,
          senderName: displayName,
          museThreadId: thread.id,
          pairedAt: now,
          revokedAt: null,
        },
        ...state.sessions,
      ];
      pushMessengerLog(
        state,
        platform,
        'inbound',
        senderId,
        'paired',
        `Paired owner account (${displayName}) to strict allowlist.`,
      );
      writeMessengersState(state);
      return {
        allowed: true,
        outcome: 'paired',
        replyText:
          'Paired with M Muse on your computer. Only your account can message M Muse here, and high-risk actions always require Desktop or Mobile confirmation.',
        threadId: thread.id,
        proposalCode: null,
      };
    }

    pushMessengerLog(
      state,
      platform,
      'inbound',
      senderId,
      'denied_unpaired',
      'Rejected invalid or expired 6-digit pairing code.',
    );
    writeMessengersState(state);
    return {
      allowed: false,
      outcome: 'denied_unpaired',
      replyText:
        'That pairing code is invalid or expired. Generate a fresh code on M Bots Desktop.',
      threadId: null,
      proposalCode: null,
    };
  }

  // Strict single-owner allowlist check
  if (!cfg.allowlistedSenderId.trim() || cfg.allowlistedSenderId.trim() !== senderId) {
    pushMessengerLog(
      state,
      platform,
      'inbound',
      senderId,
      'denied_unpaired',
      'Blocked message from non-allowlisted sender.',
    );
    writeMessengersState(state);
    return {
      allowed: false,
      outcome: 'denied_unpaired',
      replyText:
        'Access denied — this M Muse connector only accepts messages from the paired owner account.',
      threadId: null,
      proposalCode: null,
    };
  }

  // Tiered approval commands
  const apprCmd = parseBrowserApprovalCommand(text);
  if (apprCmd) {
    const candidateHash = hashBrowserCode('mbots-muse-appr-v1', apprCmd.token);
    const routineIdx = state.approvals.findIndex(
      (a) =>
        a.platform === platform &&
        a.status === 'pending' &&
        a.riskTier === 'routine' &&
        (a.codeHash === candidateHash || a.id === apprCmd.token),
    );
    if (routineIdx !== -1) {
      const target = state.approvals[routineIdx]!;
      if (target.expiresAt <= now) {
        target.status = 'expired';
        target.resolvedAt = now;
        pushMessengerLog(
          state,
          platform,
          'inbound',
          senderId,
          'declined',
          'Approval code expired before confirmation.',
        );
        writeMessengersState(state);
        return {
          allowed: true,
          outcome: 'declined',
          replyText: 'That approval code expired. Request a new approval if still needed.',
          threadId: null,
          proposalCode: null,
        };
      }

      let outcomeNote: string;
      if (target.targetKind === 'muse_proposal') {
        const res = await browserResolveMuseProposal(target.targetId, apprCmd.decision);
        outcomeNote = res.note;
      } else {
        outcomeNote =
          apprCmd.decision === 'approve'
            ? `Approved routine action: ${target.summary}`
            : `Declined action: ${target.summary}`;
      }

      const nextStatus = apprCmd.decision === 'approve' ? 'approved' : 'declined';
      target.status = nextStatus;
      target.resolvedAt = now;
      pushMessengerLog(
        state,
        platform,
        'inbound',
        senderId,
        nextStatus,
        `Resolved routine approval in ${platform}: ${outcomeNote}`,
      );
      writeMessengersState(state);
      return {
        allowed: true,
        outcome: nextStatus,
        replyText: outcomeNote,
        threadId: null,
        proposalCode: null,
      };
    }

    const highRiskMatch = state.approvals.find(
      (a) =>
        a.platform === platform &&
        a.status === 'blocked_desktop_only' &&
        (a.id === apprCmd.token || a.targetId === apprCmd.token || apprCmd.decision === 'approve'),
    );
    if (highRiskMatch) {
      pushMessengerLog(
        state,
        platform,
        'inbound',
        senderId,
        'denied_high_risk',
        `Blocked chat approval attempt for high-risk action: ${highRiskMatch.summary}`,
      );
      writeMessengersState(state);
      return {
        allowed: false,
        outcome: 'denied_high_risk',
        replyText: `Blocked for your safety: "${highRiskMatch.summary}" involves a payment or destructive action and can only be confirmed inside M Bots Desktop or paired M Bots Mobile app.`,
        threadId: null,
        proposalCode: null,
      };
    }

    pushMessengerLog(
      state,
      platform,
      'inbound',
      senderId,
      'declined',
      'Approval code did not match any active request.',
    );
    writeMessengersState(state);
    return {
      allowed: true,
      outcome: 'declined',
      replyText: 'No active approval matched that code.',
      threadId: null,
      proposalCode: null,
    };
  }

  // Route allowlisted owner message through M Muse core engine
  const activeSession = state.sessions.find(
    (s) => s.platform === platform && s.senderId === senderId && !s.revokedAt,
  );
  const sent = await browserSendMuseMessage(activeSession?.museThreadId ?? null, text);
  let replyText = sent.assistantMessage.content;
  let proposalCode: string | null = null;

  if (sent.task && sent.task.proposalStatus === 'pending') {
    const challenge = await browserDispatchMessengerApprovalChallenge({
      platform,
      targetKind: 'muse_proposal',
      targetId: sent.task.id,
      riskLevel: 'routine',
      summary: sent.task.title,
    });
    proposalCode = challenge.oneTimeCode;
    replyText = `${replyText}\n\n${challenge.messageSent}`;
  }

  // Re-read after potential challenge write so we preserve the challenge record
  const freshState = readMessengersState();
  const freshCfg = platform === 'whatsapp' ? freshState.whatsapp : freshState.telegram;
  freshCfg.lastSeenAt = now;
  freshCfg.lastStatus = 'connected';
  freshCfg.updatedAt = now;
  pushMessengerLog(
    freshState,
    platform,
    'inbound',
    senderId,
    'allowed',
    `Handled M Muse turn (${sent.assistantMessage.mode} mode).`,
  );
  writeMessengersState(freshState);

  return {
    allowed: true,
    outcome: 'allowed',
    replyText,
    threadId: sent.thread.id,
    proposalCode,
  };
}

export async function browserListMuseMessengerLog(limit = 40): Promise<MuseMessengerLogEntry[]> {
  const state = readMessengersState();
  return state.log.slice(0, Math.max(1, Math.min(80, limit)));
}
