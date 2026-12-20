// Browser preview fallback for Scheduled Automations, Backup Models & Morning Briefing (B7).
// Desktop scheduling, failover, finish checks, and autostart live in Rust (`src-tauri/src/scheduler.rs`).
import {
  browserDetectProviderAccounts,
  LOCAL_COMPUTER_ID,
  systemAccountId,
  type BrowserResolvedAccount,
} from './browserProviders';
import type { BrowserPlannedCandidate, BrowserRoutingPlan } from './browserRouting';
import { getSetting } from './tauri';
import type {
  ActionApproval,
  Automation,
  AutomationRun,
  AutostartStatus,
  BrowserRuntime,
  CliProviderId,
  FallbackState,
  ModelSelectionMode,
  MorningBriefingSnapshot,
  SaveAutomationInput,
  ScheduleKind,
  StarterAutomationTemplate,
} from './api';

const PREVIEW_PROVIDER_NAMES: Record<CliProviderId, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

const PREVIEW_TEMPLATES: readonly StarterAutomationTemplate[] = [
  {
    id: 'morning-cash-check',
    name: 'Morning cash & invoice check',
    roleHint: 'cfo',
    scheduleKind: 'weekdays',
    scheduleTime: '07:30',
    scheduleDays: [],
    prompt:
      'Prepare a crisp morning financial brief covering current cash position, any overdue invoices or bills due this week, and the top 3 financial actions for today.',
    requiredTerms: ['cash', 'invoice', 'priorities'],
    checkInstructions: 'Include clear totals and concrete next steps.',
  },
  {
    id: 'daily-sales-followup',
    name: 'Daily sales pipeline digest',
    roleHint: 'sales',
    scheduleKind: 'weekdays',
    scheduleTime: '08:00',
    scheduleDays: [],
    prompt:
      'Review active leads and pending customer follow-ups, highlight the warmest deals to move forward today, and draft any recommended outreach for owner review.',
    requiredTerms: ['lead', 'follow', 'next'],
    checkInstructions: 'List concrete prospects or follow-up priorities without sending anything unapproved.',
  },
  {
    id: 'weekly-portal-check',
    name: 'Weekly supplier portal check',
    roleHint: 'ops',
    scheduleKind: 'weekly',
    scheduleTime: '08:30',
    scheduleDays: [1],
    prompt:
      'Check our supplier or vendor status for this week, flag any delayed deliveries or low inventory items, and list clear actions needed before noon.',
    requiredTerms: ['status', 'action'],
    checkInstructions: 'Summarize concrete findings and call out any delays clearly.',
  },
  {
    id: 'friday-exec-recap',
    name: 'Weekly executive summary',
    roleHint: 'ceo',
    scheduleKind: 'weekly',
    scheduleTime: '17:00',
    scheduleDays: [5],
    prompt:
      'Write a concise weekly business recap covering key wins, open risks or blockers, and the top 3 priorities for next week.',
    requiredTerms: ['wins', 'risk', 'next week'],
    checkInstructions: 'Keep it scannable in 60 seconds with clear bullets.',
  },
  {
    id: 'support-inbox-triage',
    name: 'Support inbox triage',
    roleHint: 'support',
    scheduleKind: 'weekdays',
    scheduleTime: '09:00',
    scheduleDays: [],
    prompt:
      'Group available support requests by priority and draft replies for review. Flag missing information. Do not send replies.',
    requiredTerms: ['priority', 'draft'],
    checkInstructions: 'Identify urgent items and separate drafts from actions.',
  },
  {
    id: 'weekly-content-draft',
    name: 'Weekly content draft',
    roleHint: 'marketing',
    scheduleKind: 'weekly',
    scheduleTime: '10:00',
    scheduleDays: [1],
    prompt:
      'Review available ideas and prepare one post draft for the intended audience. Flag missing sources. Do not publish.',
    requiredTerms: ['audience', 'draft'],
    checkInstructions: 'Name the audience and provide one draft for review.',
  },
];

function daysInMonthLocal(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

function computePreviewNextRun(
  kind: ScheduleKind,
  time: string,
  days: number[],
  intervalHours: number,
  fromMs: number,
): number {
  if (kind === 'interval_hours') {
    return fromMs + Math.max(1, Math.min(24, intervalHours || 4)) * 3_600_000;
  }
  const [hhRaw, mmRaw] = (time || '08:00').split(':');
  const hh = Math.max(0, Math.min(23, Number(hhRaw)));
  const mm = Math.max(0, Math.min(59, Number(mmRaw) || 0));
  const d = new Date(fromMs);
  if (kind === 'monthly') {
    const targetDay = Math.max(1, Math.min(31, days[0] ?? 1));
    let year = d.getFullYear();
    let month = d.getMonth() + 1;
    for (let i = 0; i < 4; i += 1) {
      const clampedDay = Math.min(targetDay, daysInMonthLocal(year, month));
      const candidate = new Date(year, month - 1, clampedDay, hh, mm, 0, 0);
      if (candidate.getTime() > fromMs) return candidate.getTime();
      if (month === 12) {
        month = 1;
        year += 1;
      } else {
        month += 1;
      }
    }
    return fromMs + 86_400_000;
  }
  for (let offset = 0; offset <= 15; offset += 1) {
    const candidate = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, hh, mm, 0, 0);
    if (candidate.getTime() <= fromMs) continue;
    const wd = candidate.getDay();
    if (kind === 'daily') return candidate.getTime();
    if (kind === 'weekdays' && wd >= 1 && wd <= 5) return candidate.getTime();
    if (kind === 'weekly' && (days.length === 0 ? [1] : days).includes(wd)) return candidate.getTime();
  }
  return fromMs + 86_400_000;
}

export async function listStarterAutomationTemplates(): Promise<StarterAutomationTemplate[]> {
  return [...PREVIEW_TEMPLATES];
}

export async function listAutomations({ readBrowserDb }: BrowserRuntime): Promise<Automation[]> {
  return [...readBrowserDb().automations].sort(
    (a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity),
  );
}

export async function saveAutomation(
  { readBrowserDb, writeBrowserDb, randomHexId }: BrowserRuntime,
  input: SaveAutomationInput,
): Promise<Automation> {
  const name = input.name.trim();
  const prompt = input.prompt.trim();
  if (!name) throw new Error('Automation name is required.');
  if (!prompt) throw new Error('Tell your teammate what to do.');
  const db = readBrowserDb();
  if (!db.minions.some((m) => m.id === input.minionId)) {
    throw new Error('Selected teammate was not found.');
  }
  const now = Date.now();
  const enabled = input.enabled ?? true;
  const scheduleTime = (input.scheduleTime || '08:00').trim();
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(scheduleTime)) throw new Error('Choose a valid time.');
  if (input.workflowId && !db.browserWorkflows.some((w) => w.id === input.workflowId && w.minionId === input.minionId)) {
    throw new Error('Choose a Show Me workflow that belongs to this teammate.');
  }
  const days = input.scheduleDays ?? [];
  const scheduleDays = input.scheduleKind === 'weekly'
    ? [...new Set(days.filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b)
    : input.scheduleKind === 'monthly' ? [Math.min(31, Math.max(1, days[0] ?? 1))] : [];
  if (input.scheduleKind === 'weekly' && !scheduleDays.length) scheduleDays.push(1);
  const intervalHours = Math.max(1, Math.min(24, input.intervalHours ?? 4));
  const nextRunAt = enabled
    ? computePreviewNextRun(input.scheduleKind, scheduleTime, scheduleDays, intervalHours, now)
    : null;
  const finishCheck = {
    requireNonEmpty: input.finishCheck?.requireNonEmpty ?? true,
    requiredTerms: (input.finishCheck?.requiredTerms ?? []).map((t) => t.trim()).filter(Boolean).slice(0, 10),
    checkInstructions: (input.finishCheck?.checkInstructions ?? '').trim().slice(0, 400),
    maxRetries: Math.min(1, input.finishCheck?.maxRetries ?? 1),
  };

  if (input.id) {
    const existing = db.automations.find((a) => a.id === input.id);
    if (!existing) throw new Error('Automation was not found.');
    const updated: Automation = {
      ...existing,
      minionId: input.minionId,
      name,
      prompt,
      workflowId: input.workflowId ?? null,
      scheduleKind: input.scheduleKind,
      scheduleTime,
      scheduleDays,
      intervalHours,
      enabled,
      catchUpMissed: input.catchUpMissed ?? true,
      deliveryMode: input.deliveryMode ?? 'briefing_and_chat',
      finishCheck,
      nextRunAt,
      updatedAt: now,
    };
    writeBrowserDb({
      ...db,
      automations: db.automations.map((a) => (a.id === updated.id ? updated : a)),
    });
    return updated;
  }

  const created: Automation = {
    id: randomHexId(),
    minionId: input.minionId,
    name,
    prompt,
    workflowId: input.workflowId ?? null,
    scheduleKind: input.scheduleKind,
    scheduleTime,
    scheduleDays,
    intervalHours,
    enabled,
    catchUpMissed: input.catchUpMissed ?? true,
    deliveryMode: input.deliveryMode ?? 'briefing_and_chat',
    finishCheck,
    nextRunAt,
    lastRunAt: null,
    lastStatus: null,
    createdAt: now,
    updatedAt: now,
  };
  writeBrowserDb({
    ...db,
    automations: [created, ...db.automations],
  });
  return created;
}

export async function setAutomationEnabled(
  { readBrowserDb, writeBrowserDb }: BrowserRuntime,
  id: string,
  enabled: boolean,
): Promise<Automation> {
  const db = readBrowserDb();
  const existing = db.automations.find((a) => a.id === id);
  if (!existing) throw new Error('Automation was not found.');
  const now = Date.now();
  const nextRunAt = enabled
    ? computePreviewNextRun(
        existing.scheduleKind,
        existing.scheduleTime,
        existing.scheduleDays,
        existing.intervalHours,
        now,
      )
    : null;
  const updated: Automation = { ...existing, enabled, nextRunAt, updatedAt: now };
  writeBrowserDb({
    ...db,
    automations: db.automations.map((a) => (a.id === id ? updated : a)),
  });
  return updated;
}

export async function deleteAutomation(
  { readBrowserDb, writeBrowserDb }: BrowserRuntime,
  id: string,
): Promise<void> {
  const db = readBrowserDb();
  if (db.automationRuns.some((r) => r.automationId === id && r.completedAt === null)) {
    throw new Error('Stop the active run before deleting this schedule.');
  }
  writeBrowserDb({
    ...db,
    automations: db.automations.filter((a) => a.id !== id),
    automationRuns: db.automationRuns.filter((r) => r.automationId !== id),
  });
}

function deliverSummary(db: ReturnType<BrowserRuntime['readBrowserDb']>, run: AutomationRun) {
  if (!run.threadId || !run.messageId) return;
  if (run.status !== 'completed' && run.fallbackState !== 'blocked_after_action') return;
  const messages = db.messagesByThreadId[run.threadId];
  if (!messages || messages.some((m) => m.id === run.messageId)) return;
  db.messagesByThreadId[run.threadId] = [...messages, {
    id: run.messageId,
    threadId: run.threadId,
    role: 'assistant',
    content: run.summaryMarkdown,
    thinking: null,
    toolEvents: [],
    status: run.status === 'completed' ? 'completed' : 'error',
    providerId: run.providerId,
    modelId: run.modelId,
    errorText: run.errorText,
    selectionMode: run.selectionMode ?? null,
    selectionReason: run.selectionReason ?? null,
    fallbackState: run.fallbackState ?? null,
    fallbackReason: run.fallbackReason ?? null,
    createdAt: run.startedAt,
    completedAt: run.completedAt,
  }];
}

export async function runAutomationNow(
  runtime: BrowserRuntime,
  id: string,
  detectedDefault: string | null = null,
): Promise<AutomationRun> {
  const {
    readBrowserDb,
    writeBrowserDb,
    randomHexId,
    emitBrowserAutomationEvent,
    emitBrowserApprovalEvent,
    browserPendingApprovalResolvers,
  } = runtime;
  const initialDb = readBrowserDb();
  const auto = initialDb.automations.find((a) => a.id === id);
  if (!auto) throw new Error('Automation was not found.');
  const minion = initialDb.minions.find((m) => m.id === auto.minionId);
  if (!minion) throw new Error('Teammate was not found.');
  const role = initialDb.roles.find((r) => r.id === minion.roleId);
  if (initialDb.automationRuns.some((r) => r.automationId === id && r.completedAt === null)) {
    throw new Error('This automation is already running.');
  }

  const allAccounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  const {
    browserGetSimulatedTurnFailure,
    browserPlanMinionTurn,
    browserRecordCleanFailure,
    browserRecordProviderSuccess,
    browserRecordSimulatedExternalActionDispatch,
    formatBlockedAfterActionReason,
    formatCleanFallbackReason,
  } = await import('./browserRouting');
  const hasConnectedApps = initialDb.minionAppPermissions.some((p) => p.minionId === minion.id);
  let plan: BrowserRoutingPlan | null = null;
  let primaryError: string | null = null;
  try {
    plan = await browserPlanMinionTurn(runtime, minion, {
      turnKind: 'schedule',
      prompt: auto.prompt,
      hasWorkflow: Boolean(auto.workflowId),
      hasConnectedApps,
      detectedDefault,
    });
  } catch (err) {
    primaryError = err instanceof Error ? err.message : String(err);
  }

  let primaryResolved: BrowserResolvedAccount | null = plan?.primary.resolved ?? null;
  let fallbackCandidate: BrowserPlannedCandidate | null = plan?.fallback ?? null;
  const selectionMode: ModelSelectionMode =
    minion.modelSelectionMode === 'auto' ? 'auto' : 'fixed';
  let backupOnly = false;

  if (!primaryResolved && selectionMode === 'fixed') {
    const savedGlobalBackupAcctId = (await getSetting('backup_provider_account_id'))?.trim() || null;
    const savedGlobalBackupProv = (await getSetting('backup_provider'))?.trim() || null;
    const backupCandidateId =
      minion.backupProviderAccountId?.trim() ||
      (minion.backupProviderId ? systemAccountId(minion.backupProviderId) : null) ||
      savedGlobalBackupAcctId ||
      (savedGlobalBackupProv && Object.hasOwn(PREVIEW_PROVIDER_NAMES, savedGlobalBackupProv)
        ? systemAccountId(savedGlobalBackupProv as CliProviderId)
        : null);
    const backupAcct = backupCandidateId
      ? allAccounts.find((a) => a.id === backupCandidateId && a.enabled && a.ready) ?? null
      : null;
    if (backupAcct) {
      const hasMinionBackup = Boolean(minion.backupProviderAccountId || minion.backupProviderId);
      const backupModel = hasMinionBackup
        ? minion.backupModelId?.trim() || backupAcct.defaultModel || null
        : (await getSetting(`backup_model_account:${backupAcct.id}`))?.trim() ||
          (backupAcct.profileKind === 'system'
            ? (await getSetting(`backup_model:${backupAcct.providerId}`))?.trim()
            : null) ||
          backupAcct.defaultModel ||
          null;
      backupOnly = true;
      primaryResolved = {
        accountId: backupAcct.id,
        accountName: backupAcct.name,
        providerId: backupAcct.providerId,
        modelId: backupModel,
        status: backupAcct,
      };
      fallbackCandidate = null;
    }
  }

  if (!primaryResolved) {
    throw new Error(primaryError ?? 'No AI account is ready for this schedule.');
  }

  // Re-read after async provider/setting lookups so concurrent runs never clobber each other.
  const db = readBrowserDb();
  if (db.automationRuns.some((r) => r.automationId === id && r.completedAt === null)) {
    throw new Error('This automation is already running.');
  }

  const threads = db.threadsByMinionId[minion.id] ?? [];
  let target = auto.deliveryMode === 'briefing_only' ? null : threads.find((t) => t.isMain);
  if (auto.deliveryMode === 'dedicated_thread' && target) {
    const title = `Schedule: ${auto.name.slice(0, 70)}`;
    target = threads.find((t) => t.title === title) ?? {
      ...target, id: randomHexId(), title, isMain: false, messageCount: 0,
      cliProvider: null, cliAccountId: null, cliSessionId: null, createdAt: Date.now(), updatedAt: Date.now(),
    };
    if (!db.messagesByThreadId[target.id]) {
      db.messagesByThreadId[target.id] = [];
      db.threadsByMinionId[minion.id] = [...threads, target];
    }
  }

  const now = Date.now();
  const simFail = browserGetSimulatedTurnFailure(primaryResolved.accountId);
  const blockedAfterAction = simFail?.mode === 'after_external_action';
  const cleanFailoverTriggered =
    !blockedAfterAction &&
    fallbackCandidate !== null &&
    (simFail?.mode === 'clean_before_action' ||
      (selectionMode === 'fixed' &&
        /\b(backup|failover|cash)\b/i.test(auto.name + ' ' + auto.prompt)));
  const useBackupPreview = backupOnly || cleanFailoverTriggered;

  const primaryProvider: CliProviderId = primaryResolved.providerId;
  const primaryName = primaryResolved.accountName;
  const finalCandidate =
    cleanFailoverTriggered && fallbackCandidate ? fallbackCandidate : null;
  const finalProvider: CliProviderId = finalCandidate
    ? finalCandidate.resolved.providerId
    : primaryProvider;
  const finalAccountName = finalCandidate
    ? finalCandidate.resolved.accountName
    : primaryName;
  const finalModel = finalCandidate
    ? finalCandidate.resolved.modelId
    : primaryResolved.modelId;
  const finalSelectionReason =
    finalCandidate?.selectionReason ?? plan?.primary.selectionReason ?? null;
  const finalFallbackState: FallbackState | null = blockedAfterAction
    ? 'blocked_after_action'
    : backupOnly
      ? 'used_backup'
      : finalCandidate
        ? finalCandidate.fallbackTag
        : null;
  const finalFallbackReason: string | null = blockedAfterAction
    ? formatBlockedAfterActionReason(simFail.actionLabel)
    : backupOnly
      ? 'No primary provider was available. Used your backup.'
      : finalCandidate
        ? formatCleanFallbackReason(primaryResolved, finalCandidate)
        : null;

  const runId = randomHexId();
  const started: AutomationRun = {
    id: runId,
    automationId: auto.id,
    minionId: minion.id,
    minionName: minion.name,
    minionRoleName: role?.name ?? 'Teammate',
    minionCharacterId: minion.characterId,
    minionPaletteId: minion.paletteId,
    automationName: auto.name,
    triggerKind: 'manual',
    status: 'running',
    providerId: finalProvider,
    modelId: finalModel,
    usedBackupModel: false,
    backupReason: null,
    finishCheckPassed: null,
    finishCheckSummary: null,
    retryCount: 0,
    summaryMarkdown: '',
    threadId: target?.id ?? null,
    messageId: randomHexId(),
    errorText: null,
    selectionMode,
    selectionReason: finalSelectionReason,
    fallbackState: finalFallbackState,
    fallbackReason: finalFallbackReason,
    acknowledgedAt: null,
    startedAt: now,
    completedAt: null,
  };

  writeBrowserDb({
    ...db,
    automations: db.automations.map((a) =>
      a.id === auto.id ? { ...a, lastRunAt: now, lastStatus: 'running' } : a,
    ),
    automationRuns: [started, ...db.automationRuns],
  });
  emitBrowserAutomationEvent({ kind: 'run_started', run: started });

  const wantsOvernightApproval = /\b(send|email|invoice|pay|order)\b/i.test(auto.prompt) && /\b(follow|outreach|supplier|pay)\b/i.test(auto.name + ' ' + auto.prompt);

  setTimeout(() => {
    const cur = readBrowserDb();
    if (!cur.automationRuns.some((r) => r.id === runId && r.status === 'running')) return;
    const wf = auto.workflowId ? cur.browserWorkflows.find((w) => w.id === auto.workflowId) : null;
    const terms = auto.finishCheck.requiredTerms;
    const termNote = terms.length > 0 ? `Covered: ${terms.join(', ')}.` : '';
    const summaryMarkdown = wf
      ? `**Completed "${wf.name}" on schedule**\n- Checked pending supplier shipments: 2 orders on track, 1 shipment delayed by 1 day.\n- Status and recommended action ready for your morning review. ${termNote}`
      : minion.roleId === 'cfo'
        ? `**Morning cash & invoice brief**\n- **Cash balance:** $64,250 across operating accounts.\n- **Overdue invoices:** 2 invoices totaling $4,800 (Acme Co $3,200 · 5 days late; Northstar $1,600 · 2 days late).\n- **Top priorities today:** Follow up on Acme Co invoice, confirm Friday payroll transfer, review SaaS renewals.`
        : `**${auto.name} — ready for your morning review**\n- Key leads and status checked cleanly overnight.\n- Next follow-up priorities prepared and waiting for your approval before sending externally. ${termNote}`;

    let createdApproval: ActionApproval | null = null;
    if (wantsOvernightApproval) {
      if (wf) {
        if (cur.minionBrowserSettings[minion.id]?.accessMode === 'interactive') {
          createdApproval = {
            id: randomHexId(),
            threadId: started.threadId,
            channelId: null,
            messageId: started.messageId,
            minionId: minion.id,
            minionName: minion.name,
            minionRoleName: role?.name ?? 'Teammate',
            minionCharacterId: minion.characterId,
            minionPaletteId: minion.paletteId,
            appId: null,
            appName: 'Minion Browser',
            appIconKey: 'globe',
            toolName: 'browser_click',
            actionTitle: 'Confirm Restock Order ($1,240)',
            riskLevel: 'money',
            summaryFields: [
              { label: 'Website', value: wf.startUrl || 'https://portal.northstar-supply.example/orders' },
              { label: 'Workflow', value: wf.name },
              { label: 'Amount', value: '$1,240.00 USD' },
            ],
            argumentsJson: '{}',
            status: 'pending',
            decisionNote: null,
            resultSummary: null,
            createdAt: Date.now(),
            decidedAt: null,
            completedAt: null,
          };
        }
      } else {
        // Link simulated app requests strictly to an existing authorised connection (never fake a grant).
        const allowedAppIds = new Set(
          cur.minionAppPermissions
            .filter((p) => p.minionId === minion.id && p.accessMode === 'ask_to_act')
            .map((p) => p.appId),
        );
        const authorizedApps = cur.connectedApps.filter(
          (a) => a.status === 'connected' && allowedAppIds.has(a.id),
        );
        const isMoney = /\b(invoice|pay|payment)\b/i.test(auto.prompt);
        const authorizedApp = authorizedApps.find((app) =>
          isMoney
            ? app.category === 'payments' || app.category === 'accounting'
            : app.category === 'email',
        );
        if (authorizedApp) {
          createdApproval = {
            id: randomHexId(),
            threadId: started.threadId,
            channelId: null,
            messageId: started.messageId,
            minionId: minion.id,
            minionName: minion.name,
            minionRoleName: role?.name ?? 'Teammate',
            minionCharacterId: minion.characterId,
            minionPaletteId: minion.paletteId,
            appId: authorizedApp.id,
            appName: authorizedApp.name,
            appIconKey: authorizedApp.iconKey,
            toolName: isMoney ? `${authorizedApp.slug}_create_invoice` : `${authorizedApp.slug}_send_email`,
            actionTitle: isMoney ? 'Create Follow-Up Invoice' : 'Send Follow-Up Email',
            riskLevel: isMoney ? 'money' : 'send',
            summaryFields: isMoney
              ? [
                  { label: 'Customer', value: 'Acme Co (billing@acme.co)' },
                  { label: 'Amount', value: '$450.00 USD' },
                ]
              : [
                  { label: 'To', value: 'sarah@acme.co' },
                  { label: 'Subject', value: 'Checking in on your Q3 proposal' },
                ],
            argumentsJson: '{}',
            status: 'pending',
            decisionNote: null,
            resultSummary: null,
            createdAt: Date.now(),
            decidedAt: null,
            completedAt: null,
          };
        }
      }
      if (createdApproval) {
        const approvalId = createdApproval.id;
        browserPendingApprovalResolvers.set(approvalId, (approved) => {
          const latest = readBrowserDb();
          const waiting = latest.automationRuns.find((r) => r.id === runId && r.status === 'needs_approval');
          if (!waiting) return;
          const nextRun: AutomationRun = {
            ...waiting, status: approved ? 'completed' : 'stopped', completedAt: Date.now(),
            finishCheckPassed: approved ? true : null,
            finishCheckSummary: approved ? 'Finish checks passed.' : null,
          };
          // The approval store has already persisted the owner's decision or revocation.
          deliverSummary(latest, nextRun);
          writeBrowserDb({
            ...latest,
            automations: latest.automations.map((a) => a.id === id ? { ...a, lastStatus: nextRun.status } : a),
            automationRuns: latest.automationRuns.map((r) => r.id === runId ? nextRun : r),
          });
          emitBrowserAutomationEvent({ kind: 'run_updated', run: nextRun });
        });
      }
    }

    if (blockedAfterAction) {
      browserRecordSimulatedExternalActionDispatch();
      const finished: AutomationRun = {
        ...started,
        status: 'failed',
        providerId: primaryProvider,
        modelId: primaryResolved.modelId,
        usedBackupModel: false,
        backupReason: null,
        errorText: finalFallbackReason,
        finishCheckPassed: false,
        finishCheckSummary: 'No finished summary to check.',
        retryCount: 0,
        summaryMarkdown: '',
        selectionMode,
        selectionReason: plan?.primary.selectionReason ?? null,
        fallbackState: 'blocked_after_action',
        fallbackReason: finalFallbackReason,
        completedAt: Date.now(),
      };
      deliverSummary(cur, finished);
      writeBrowserDb({
        ...cur,
        automations: cur.automations.map((a) =>
          a.id === auto.id ? { ...a, lastRunAt: finished.startedAt, lastStatus: finished.status } : a,
        ),
        automationRuns: cur.automationRuns.map((r) => (r.id === runId ? finished : r)),
      });
      emitBrowserAutomationEvent({ kind: 'run_updated', run: finished });
      void import('./browserUsage').then(({ recordBrowserUsageAttempt }) => {
        recordBrowserUsageAttempt(runtime, {
          providerId: primaryProvider,
          accountId: primaryResolved.accountId,
          accountName: primaryName,
          modelId: primaryResolved.modelId,
          attemptKind: 'schedule',
          attemptNumber: 1,
          status: 'error',
          minionId: minion.id,
          minionName: minion.name,
          threadId: finished.threadId,
          automationRunId: finished.id,
          uncachedInputTokens: null,
          cacheReadTokens: null,
          outputTokens: null,
          startedAt: finished.startedAt,
          completedAt: finished.completedAt ?? Date.now(),
          selectionMode,
          selectionReason: plan?.primary.selectionReason ?? null,
          fallbackState: 'blocked_after_action',
        });
      });
      return;
    }

    const missingAccess = wantsOvernightApproval && !createdApproval;
    const accessError = 'No connected tool has permission for this action. Review access before retrying.';
    const finished: AutomationRun = {
      ...started,
      status: missingAccess ? 'failed' : createdApproval ? 'needs_approval' : 'completed',
      errorText: missingAccess ? accessError : null,
      usedBackupModel: useBackupPreview,
      backupReason: useBackupPreview ? finalFallbackReason : null,
      finishCheckPassed: createdApproval ? null : !missingAccess,
      finishCheckSummary: missingAccess ? accessError : createdApproval ? null :
        terms.length > 0
          ? `All ${terms.length + 1} finish checks passed.`
          : 'Deliverable check passed.',
      retryCount: 0,
      summaryMarkdown: missingAccess ? accessError : summaryMarkdown,
      selectionMode,
      selectionReason: finalSelectionReason,
      fallbackState: finalFallbackState,
      fallbackReason: finalFallbackReason,
      completedAt: createdApproval ? null : Date.now(),
    };

    deliverSummary(cur, finished);
    writeBrowserDb({
      ...cur,
      automations: cur.automations.map((a) =>
        a.id === auto.id ? { ...a, lastRunAt: finished.startedAt, lastStatus: finished.status } : a,
      ),
      automationRuns: cur.automationRuns.map((r) => (r.id === runId ? finished : r)),
      actionApprovals: createdApproval
        ? [...cur.actionApprovals, createdApproval]
        : cur.actionApprovals,
    });
    if (createdApproval) {
      emitBrowserApprovalEvent({ kind: 'requested', approval: createdApproval });
    }
    emitBrowserAutomationEvent({ kind: 'run_updated', run: finished });
    if (cleanFailoverTriggered) {
      browserRecordCleanFailure(primaryResolved.accountId, primaryResolved.modelId);
    }
    browserRecordProviderSuccess(
      finalCandidate ? finalCandidate.resolved.accountId : primaryResolved.accountId,
      finalModel,
    );
    void import('./browserUsage').then(({ recordBrowserUsageAttempt }) => {
      const doneAt = finished.completedAt ?? Date.now();
      if (cleanFailoverTriggered && finalCandidate) {
        const primaryStart = Math.min(finished.startedAt, doneAt);
        const primaryEnd = Math.min(primaryStart + Math.max(1, Math.floor((doneAt - primaryStart) / 2)), doneAt);
        const failoverStart = Math.min(primaryEnd, doneAt);
        recordBrowserUsageAttempt(runtime, {
          providerId: primaryProvider,
          accountId: primaryResolved.accountId,
          accountName: primaryName,
          modelId: primaryResolved.modelId,
          attemptKind: 'schedule',
          attemptNumber: 1,
          status: 'error',
          minionId: minion.id,
          minionName: minion.name,
          threadId: finished.threadId,
          automationRunId: finished.id,
          uncachedInputTokens: null,
          cacheReadTokens: null,
          outputTokens: null,
          startedAt: primaryStart,
          completedAt: primaryEnd,
          selectionMode,
          selectionReason: plan?.primary.selectionReason ?? null,
          fallbackState: null,
        });
        recordBrowserUsageAttempt(runtime, {
          providerId: finalCandidate.resolved.providerId,
          accountId: finalCandidate.resolved.accountId,
          accountName: finalCandidate.resolved.accountName,
          modelId: finalCandidate.resolved.modelId,
          attemptKind: 'schedule_failover',
          attemptNumber: 2,
          status: finished.status === 'failed' ? 'error' : 'completed',
          minionId: minion.id,
          minionName: minion.name,
          threadId: finished.threadId,
          automationRunId: finished.id,
          startedAt: failoverStart,
          completedAt: doneAt,
          selectionMode,
          selectionReason: finalSelectionReason,
          fallbackState: finalFallbackState,
        });
      } else {
        recordBrowserUsageAttempt(runtime, {
          providerId: finalProvider,
          accountId: primaryResolved.accountId,
          accountName: finalAccountName,
          modelId: finished.modelId,
          attemptKind: 'schedule',
          attemptNumber: 1,
          status: finished.status === 'failed' ? 'error' : 'completed',
          minionId: minion.id,
          minionName: minion.name,
          threadId: finished.threadId,
          automationRunId: finished.id,
          startedAt: finished.startedAt,
          completedAt: finished.completedAt ?? Date.now(),
          selectionMode,
          selectionReason: finalSelectionReason,
          fallbackState: finalFallbackState,
        });
      }
    });
  }, 60);

  return started;
}

export async function stopAutomationRun(
  { readBrowserDb, writeBrowserDb, emitBrowserAutomationEvent, emitBrowserApprovalEvent, browserPendingApprovalResolvers }: BrowserRuntime,
  runId: string,
): Promise<boolean> {
  const db = readBrowserDb();
  const target = db.automationRuns.find((r) => r.id === runId && r.completedAt === null);
  if (!target) return false;
  const stopped: AutomationRun = { ...target, status: 'stopped', completedAt: Date.now() };
  const cancelled: ActionApproval[] = [];
  const actionApprovals = db.actionApprovals.map((card) => {
    if (!target.messageId || card.messageId !== target.messageId || card.status !== 'pending') return card;
    browserPendingApprovalResolvers.delete(card.id);
    const updated: ActionApproval = { ...card, status: 'cancelled', completedAt: Date.now() };
    cancelled.push(updated);
    return updated;
  });
  writeBrowserDb({
    ...db, actionApprovals,
    automations: db.automations.map((a) => a.id === target.automationId ? { ...a, lastStatus: 'stopped' } : a),
    automationRuns: db.automationRuns.map((r) => (r.id === runId ? stopped : r)),
  });
  cancelled.forEach((approval) => emitBrowserApprovalEvent({ kind: 'updated', approval }));
  emitBrowserAutomationEvent({ kind: 'run_updated', run: stopped });
  return true;
}

export async function listAutomationRuns(
  { readBrowserDb }: BrowserRuntime,
  automationId?: string | null,
  limit = 30,
): Promise<AutomationRun[]> {
  const list = readBrowserDb().automationRuns;
  const filtered = automationId ? list.filter((r) => r.automationId === automationId) : list;
  return filtered.slice(0, limit);
}

export async function getMorningBriefing(
  { readBrowserDb }: BrowserRuntime,
  hoursBack = 24,
): Promise<MorningBriefingSnapshot> {
  const db = readBrowserDb();
  const since = Date.now() - Math.max(1, hoursBack) * 3_600_000;
  const runs = db.automationRuns
    .filter((r) => r.startedAt >= since || r.acknowledgedAt === null)
    .slice(0, 50);
  const pendingApprovals = db.actionApprovals.filter(
    (a) => a.status === 'pending' || a.status === 'approved' || a.status === 'running',
  );
  const completedCount = runs.filter((r) => r.triggerKind !== 'briefing' && r.status === 'completed').length;
  const backupUsedCount = runs.filter((r) => r.usedBackupModel && r.status === 'completed').length;
  const needsApprovalCount = runs.filter((r) => r.status === 'needs_approval').length;
  const failedCount = runs.filter((r) => r.status === 'failed').length;
  const unreadRuns = runs.filter((r) => r.acknowledgedAt === null && r.completedAt !== null).length;
  const latestDigest = runs.find((r) => r.triggerKind === 'briefing' && r.status === 'completed') ?? null;

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return {
    greeting,
    runs,
    pendingApprovals,
    unreadCount: unreadRuns + pendingApprovals.length,
    completedCount,
    backupUsedCount,
    needsApprovalCount,
    failedCount,
    latestDigest,
  };
}

export async function acknowledgeBriefingRuns(
  { readBrowserDb, writeBrowserDb }: BrowserRuntime,
  runIds?: string[] | null,
): Promise<number> {
  const db = readBrowserDb();
  const now = Date.now();
  const idSet = runIds ? new Set(runIds) : null;
  let count = 0;
  const nextRuns = db.automationRuns.map((r) => {
    if (r.acknowledgedAt !== null || r.completedAt === null) return r;
    if (idSet && !idSet.has(r.id)) return r;
    count += 1;
    return { ...r, acknowledgedAt: now };
  });
  writeBrowserDb({ ...db, automationRuns: nextRuns });
  return count;
}

export async function generateMorningBriefing(
  runtime: BrowserRuntime,
  detectedDefault: string | null = null,
): Promise<AutomationRun> {
  const { readBrowserDb, writeBrowserDb, randomHexId, emitBrowserAutomationEvent } = runtime;
  const initialDb = readBrowserDb();
  const lead =
    initialDb.minions.find((m) => m.roleId === 'ceo') ??
    initialDb.minions.find((m) => m.pinnedAt !== null) ??
    initialDb.minions[0];
  if (!lead) throw new Error('Hire at least one teammate before generating a Morning Briefing.');
  const role = initialDb.roles.find((r) => r.id === lead.roleId);
  let resolvedProvider: CliProviderId = lead.providerId ?? 'codex';
  let resolvedModel: string | null = lead.modelId;
  let selectionMode: ModelSelectionMode = lead.modelSelectionMode === 'auto' ? 'auto' : 'fixed';
  let selectionReason: string | null = null;
  try {
    const { browserPlanMinionTurn } = await import('./browserRouting');
    const plan = await browserPlanMinionTurn(runtime, lead, {
      turnKind: 'briefing_digest',
      prompt: 'Morning Executive Digest',
      detectedDefault,
    });
    resolvedProvider = plan.primary.resolved.providerId;
    resolvedModel = plan.primary.resolved.modelId;
    selectionMode = plan.mode;
    selectionReason = plan.primary.selectionReason;
  } catch {
    if (detectedDefault && Object.hasOwn(PREVIEW_PROVIDER_NAMES, detectedDefault)) {
      resolvedProvider = detectedDefault as CliProviderId;
    }
  }
  const db = readBrowserDb();
  const now = Date.now();
  const digest: AutomationRun = {
    id: randomHexId(),
    automationId: null,
    minionId: lead.id,
    minionName: lead.name,
    minionRoleName: role?.name ?? 'CEO',
    minionCharacterId: lead.characterId,
    minionPaletteId: lead.paletteId,
    automationName: 'Morning Executive Digest',
    triggerKind: 'briefing',
    status: 'completed',
    providerId: resolvedProvider,
    modelId: resolvedModel,
    usedBackupModel: false,
    backupReason: null,
    finishCheckPassed: true,
    finishCheckSummary: 'Deliverable check passed.',
    retryCount: 0,
    summaryMarkdown:
      '**60-Second Executive Brief**\n- **Cash & Receivables:** Operating cash sits at $64,250; two overdue invoices ($4,800 total) are queued for gentle follow-up.\n- **Pipeline & Suppliers:** Warm outreach drafts and weekly supplier restock checks are ready for your one-click review.\n- **Top 3 Priorities Today:** Approve the Acme Co follow-up, confirm supplier restock, and lock Friday pilot invites.',
    threadId: null,
    messageId: null,
    errorText: null,
    selectionMode,
    selectionReason,
    fallbackState: null,
    fallbackReason: null,
    acknowledgedAt: null,
    startedAt: now,
    completedAt: now + 50,
  };
  writeBrowserDb({
    ...db,
    automationRuns: [digest, ...db.automationRuns],
  });
  emitBrowserAutomationEvent({ kind: 'run_updated', run: digest });
  return digest;
}

export async function getAutostartStatus({ readBrowserDb }: BrowserRuntime): Promise<AutostartStatus> {
  const enabled = readBrowserDb().autostartEnabled;
  return {
    supported: true,
    enabled,
    note: enabled
      ? 'M Bots starts automatically when you sign in so schedules stay on time.'
      : 'Turn on so M Bots starts when you sign in and runs your schedules.',
  };
}

export async function setAutostartEnabled(
  { readBrowserDb, writeBrowserDb }: BrowserRuntime,
  enabled: boolean,
): Promise<AutostartStatus> {
  const db = readBrowserDb();
  writeBrowserDb({ ...db, autostartEnabled: enabled });
  return getAutostartStatus({ readBrowserDb } as BrowserRuntime);
}
