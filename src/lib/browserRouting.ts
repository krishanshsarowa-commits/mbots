// Browser preview parity for B.08 Automatic model selection & safe fallback.
// Desktop routing, FallbackFence, and cooldowns live in Rust (`src-tauri/src/routing.rs`).
import type {
  AutoCostPreference,
  AutoSelectionPreview,
  AutoTaskTier,
  AutoTurnKind,
  BrowserRuntime,
  CliProviderId,
  FallbackState,
  Minion,
  ModelSelectionMode,
  ProviderAccountStatus,
} from './api';
import {
  browserDetectProviderAccounts,
  browserResolveAccountForMinion,
  LOCAL_COMPUTER_ID,
  systemAccountId,
  type BrowserResolvedAccount,
} from './browserProviders';
import {
  browserListCollapsedQuotaLimits,
  browserListOpenBudgetAlertScopes,
} from './browserUsage';
import { getBrowserSettingSync, getSetting } from './tauri';
import type { CollapsedQuotaLimit } from './usageApi';

const EXHAUSTED_USED_PERCENT = 98.0;
const NEAR_LIMIT_USED_PERCENT = 90.0;
const LOW_HEADROOM_USED_PERCENT = 75.0;
const COOLDOWN_TTL_MS = 120_000;

interface SimulatedFailureConfig {
  mode: 'clean_before_action' | 'after_external_action';
  actionLabel: string;
}

const cooldownsByKey = new Map<string, number>();
const simulatedFailuresByAccountId = new Map<string, SimulatedFailureConfig>();
let simulatedExternalActionCount = 0;
let lastResetEpoch = 0;

function syncResetEpoch(): void {
  const cur = (globalThis as { __mbotsBrowserResetEpoch?: number }).__mbotsBrowserResetEpoch ?? 0;
  if (cur !== lastResetEpoch) {
    lastResetEpoch = cur;
    cooldownsByKey.clear();
    simulatedFailuresByAccountId.clear();
    simulatedExternalActionCount = 0;
  }
}

export function browserSetSimulatedTurnFailure(
  accountId: string,
  mode: 'clean_before_action' | 'after_external_action' | null,
  actionLabel = 'Send Email via Gmail',
): void {
  syncResetEpoch();
  if (!mode) {
    simulatedFailuresByAccountId.delete(accountId);
  } else {
    simulatedFailuresByAccountId.set(accountId, { mode, actionLabel });
  }
}

export function browserGetSimulatedTurnFailure(
  accountId: string | null | undefined,
): SimulatedFailureConfig | null {
  syncResetEpoch();
  if (!accountId) return null;
  return simulatedFailuresByAccountId.get(accountId) ?? null;
}

export function browserRecordSimulatedExternalActionDispatch(): number {
  syncResetEpoch();
  simulatedExternalActionCount += 1;
  return simulatedExternalActionCount;
}

export function browserGetSimulatedExternalActionCount(): number {
  syncResetEpoch();
  return simulatedExternalActionCount;
}

export function browserRecordCleanFailure(accountId: string | null | undefined, modelId?: string | null): void {
  syncResetEpoch();
  if (!accountId) return;
  const now = Date.now();
  const cleanModel = modelId?.trim() || '';
  cooldownsByKey.set(`${accountId}\0${cleanModel}`, now);
  if (cleanModel) {
    cooldownsByKey.set(`${accountId}\0`, now);
  }
}

export function browserRecordProviderSuccess(accountId: string | null | undefined, modelId?: string | null): void {
  syncResetEpoch();
  if (!accountId) return;
  const cleanModel = modelId?.trim() || '';
  cooldownsByKey.delete(`${accountId}\0${cleanModel}`);
  cooldownsByKey.delete(`${accountId}\0`);
}

function isInCooldown(accountId: string, modelId: string | null): boolean {
  syncResetEpoch();
  const now = Date.now();
  const cleanModel = modelId?.trim() || '';
  const ts =
    cooldownsByKey.get(`${accountId}\0${cleanModel}`) ?? cooldownsByKey.get(`${accountId}\0`);
  return ts !== undefined && now - ts < COOLDOWN_TTL_MS;
}

export function normalizeAutoCostPreference(raw: string | null | undefined): AutoCostPreference {
  const clean = raw?.trim().toLowerCase();
  if (clean === 'save_cost') return 'save_cost';
  if (clean === 'best_quality') return 'best_quality';
  return 'balanced';
}

export function costPreferenceLabel(pref: AutoCostPreference): string {
  switch (pref) {
    case 'save_cost':
      return 'Save cost';
    case 'best_quality':
      return 'Best quality';
    default:
      return 'Balanced';
  }
}

function taskTierLabel(tier: AutoTaskTier): string {
  switch (tier) {
    case 'quick':
      return 'quick task';
    case 'deep':
      return 'deep analysis task';
    case 'tool_action':
      return 'action task';
    default:
      return 'standard task';
  }
}

export function classifyTaskTier(
  roleId: string,
  turnKind: AutoTurnKind,
  prompt: string,
  hasWorkflow: boolean,
  hasConnectedApps: boolean,
): AutoTaskTier {
  if (hasWorkflow) return 'tool_action';
  if (turnKind === 'briefing_digest') return 'deep';
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();

  const actionCues = [
    'send email',
    'send an email',
    'create invoice',
    'pay ',
    'refund',
    'charge ',
    'book ',
    'schedule ',
    'post to',
    'open browser',
    'fill out',
    'submit ',
    'update crm',
  ];
  if (hasConnectedApps && actionCues.some((k) => lower.includes(k))) {
    return 'tool_action';
  }

  const deepCues = [
    'analyz',
    'analys',
    'forecast',
    'strategy',
    'strategic',
    'architect',
    'audit',
    'reconcil',
    'debug',
    'refactor',
    'compare',
    'synthesize',
    'synthesise',
    'budget',
    'cash flow',
    'quarterly',
    'proposal',
    'contract',
    'deep dive',
    'multi-step',
  ];
  if (
    trimmed.length >= 600 ||
    deepCues.some((k) => lower.includes(k)) ||
    (['ceo', 'cfo', 'analyst'].includes(roleId) &&
      (turnKind === 'delegation' || turnKind === 'schedule') &&
      trimmed.length >= 120)
  ) {
    return 'deep';
  }

  if (trimmed.length > 0 && trimmed.length <= 140 && (turnKind === 'chat' || turnKind === 'channel')) {
    return 'quick';
  }
  return 'standard';
}

type ModelTier = 'economy' | 'standard' | 'frontier';

function classifyModelTier(modelId: string | null): ModelTier {
  const raw = modelId?.trim();
  if (!raw) return 'standard';
  const lower = raw.toLowerCase();
  const bare = lower.split('/').pop() ?? lower;
  const base = bare.split('#')[0] ?? bare;
  if (
    base.includes('mini') ||
    base.includes('haiku') ||
    base.includes('flash') ||
    base.includes('nano') ||
    base.includes('lite') ||
    base.includes('big-pickle')
  ) {
    return 'economy';
  }
  if (
    base.includes('opus') ||
    base.startsWith('o3') ||
    base.includes('pro') ||
    (base.includes('5.4') && !base.includes('mini'))
  ) {
    return 'frontier';
  }
  return 'standard';
}

function blendedCostPerMillion(modelId: string | null): number | null {
  const raw = modelId?.trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('free') || raw.includes('big-pickle') || raw.includes('gpt-5-nano')) return 0;
  if (raw.includes('mini') || raw.includes('haiku') || raw.includes('flash')) return 0.9;
  if (raw.includes('opus') || raw.includes('o3')) return 30.0;
  if (raw.includes('sonnet') || raw.includes('gpt-5')) return 6.0;
  return null;
}

function providerTieRank(providerId: CliProviderId): number {
  switch (providerId) {
    case 'codex':
      return 4;
    case 'claude':
      return 3;
    case 'opencode':
      return 2;
    case 'antigravity':
      return 1;
  }
}

type QuotaHealth =
  | { kind: 'healthy'; remainingPct: number }
  | { kind: 'low'; remainingPct: number }
  | { kind: 'near_limit'; remainingPct: number }
  | { kind: 'exhausted'; windowLabel: string }
  | { kind: 'unknown' };

function evaluateAccountQuota(
  accountId: string,
  collapsed: readonly CollapsedQuotaLimit[],
): QuotaHealth {
  let worst: { used: number; windowLabel: string } | null = null;
  for (const win of collapsed) {
    const applies = win.members.some(
      (m) => m.computerId === LOCAL_COMPUTER_ID && m.accountId === accountId,
    );
    if (!applies || win.status !== 'available' || win.usedPercent === null) continue;
    const clamped = Math.max(0, Math.min(100, win.usedPercent));
    if (!worst || clamped > worst.used) {
      worst = { used: clamped, windowLabel: win.windowLabel };
    }
  }
  if (!worst) return { kind: 'unknown' };
  const remainingPct = Math.max(0, Math.min(100, 100 - worst.used));
  if (worst.used >= EXHAUSTED_USED_PERCENT) {
    return { kind: 'exhausted', windowLabel: worst.windowLabel };
  }
  if (worst.used >= NEAR_LIMIT_USED_PERCENT) {
    return { kind: 'near_limit', remainingPct };
  }
  if (worst.used >= LOW_HEADROOM_USED_PERCENT) {
    return { kind: 'low', remainingPct };
  }
  return { kind: 'healthy', remainingPct };
}

function formatQuotaNote(quota: QuotaHealth): string {
  switch (quota.kind) {
    case 'healthy':
    case 'low':
      return `${Math.round(quota.remainingPct)}% limit left`;
    case 'near_limit':
      return `${Math.round(quota.remainingPct)}% limit left (low)`;
    case 'exhausted':
      return `${quota.windowLabel} limit reached`;
    case 'unknown':
      return 'limit unknown';
  }
}

interface ScoredCandidate {
  account: ProviderAccountStatus;
  modelId: string | null;
  quota: QuotaHealth;
  hasScopedWarning: boolean;
  score: number;
}

const BROWSER_LIBRARY_KEY = 'mbots-v2-library-preview-v1';

export function providerSupportsKnowledgeIsolation(providerId: CliProviderId): boolean {
  return providerId === 'claude' || providerId === 'opencode';
}

function browserWorkspaceRequiresIsolationSync(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const raw = window.localStorage.getItem(BROWSER_LIBRARY_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as {
      items?: Array<{ knowledgeScope?: string; requiresIsolation?: boolean }>;
    };
    return Boolean(
      parsed.items?.some(
        (it) => it.knowledgeScope === 'selected' || Boolean(it.requiresIsolation),
      ),
    );
  } catch {
    return false;
  }
}

function formatAutoReason(
  chosen: ScoredCandidate,
  taskTier: AutoTaskTier,
  costPref: AutoCostPreference,
  skippedExhausted: ReadonlyArray<{ accountName: string; windowLabel: string }>,
  avoidedWarningName: string | null,
  knowledgeIsolated = false,
): string {
  const modelPart = chosen.modelId ? ` · ${chosen.modelId}` : '';
  const quotaNote = formatQuotaNote(chosen.quota);
  const isoNote = knowledgeIsolated ? ', isolated knowledge mode' : '';
  let reason = `Auto chose ${chosen.account.name}${modelPart} — ${taskTierLabel(taskTier)}, ${costPreferenceLabel(costPref)} cost, ${quotaNote}${isoNote}`;
  if (skippedExhausted.length > 0) {
    const first = skippedExhausted[0]!;
    reason += ` (skipped ${first.accountName}: ${first.windowLabel} limit reached)`;
  } else if (avoidedWarningName) {
    reason += ` (avoided ${avoidedWarningName}: active spend warning)`;
  }
  reason += '.';
  return reason.slice(0, 240);
}

async function rankAutoCandidates(
  runtime: BrowserRuntime,
  minionId: string | null,
  taskTier: AutoTaskTier,
  costPref: AutoCostPreference,
  requireKnowledgeIsolation = false,
): Promise<{
  scored: ScoredCandidate[];
  skippedExhausted: Array<{ accountName: string; windowLabel: string }>;
  skippedExcludedCount: number;
  skippedUnisolatedCount: number;
}> {
  const accounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  const collapsed = await browserListCollapsedQuotaLimits(runtime, Date.now());
  const openAlerts = browserListOpenBudgetAlertScopes(runtime);
  const defaultAccountId = getBrowserSettingSync('default_provider_account_id')?.trim() || null;

  const scored: ScoredCandidate[] = [];
  const skippedExhausted: Array<{ accountName: string; windowLabel: string }> = [];
  let skippedExcludedCount = 0;
  let skippedUnisolatedCount = 0;

  for (const acct of accounts) {
    if (!acct.enabled) continue;
    if (acct.autoEligible === false) {
      skippedExcludedCount += 1;
      continue;
    }
    if (requireKnowledgeIsolation && !providerSupportsKnowledgeIsolation(acct.providerId)) {
      skippedUnisolatedCount += 1;
      continue;
    }
    if (!acct.ready) continue;

    const quota = evaluateAccountQuota(acct.id, collapsed);
    if (quota.kind === 'exhausted') {
      skippedExhausted.push({ accountName: acct.name, windowLabel: quota.windowLabel });
      continue;
    }

    const seenModels = new Set<string>();
    const models: Array<string | null> = [];
    const pushModel = (m: string | null | undefined) => {
      const clean = m?.trim();
      if (clean && !seenModels.has(clean)) {
        seenModels.add(clean);
        models.push(clean);
      }
    };
    pushModel(acct.defaultModel);
    if (acct.profileKind === 'system') {
      pushModel(getBrowserSettingSync(`default_model:${acct.providerId}`));
    }
    for (const m of acct.models) pushModel(m);
    if (models.length === 0) models.push(null);

    const hasScopedWarning = openAlerts.some(
      (a) =>
        (a.scopeKind === 'account' && a.scopeId === acct.id) ||
        (a.scopeKind === 'provider' && a.scopeId === acct.providerId),
    );
    const hasAnyWarning =
      hasScopedWarning ||
      openAlerts.some(
        (a) =>
          a.scopeKind === 'workspace' ||
          (a.scopeKind === 'bot' && minionId !== null && a.scopeId === minionId),
      );
    const isDefault = defaultAccountId === acct.id;

    for (const modelId of models) {
      let score = 0;
      if (quota.kind === 'healthy') score += 30;
      else if (quota.kind === 'low') score += 6;
      else if (quota.kind === 'near_limit') score -= 45;

      const modelTier = classifyModelTier(modelId);
      const blended = blendedCostPerMillion(modelId);

      if (costPref === 'save_cost') {
        score += modelTier === 'economy' ? 32 : modelTier === 'standard' ? 10 : -22;
        if (blended !== null) {
          if (blended <= 1.2) score += 12;
          else if (blended <= 5.0) score += 4;
          else if (blended >= 15.0) score -= 14;
        }
        if (hasScopedWarning) score -= 28;
        else if (hasAnyWarning && modelTier === 'frontier') score -= 10;
      } else if (costPref === 'balanced') {
        if (taskTier === 'quick') {
          score += modelTier === 'economy' ? 26 : modelTier === 'standard' ? 14 : -8;
        } else if (taskTier === 'deep') {
          score += modelTier === 'frontier' ? 28 : modelTier === 'standard' ? 20 : -6;
        } else {
          score += modelTier === 'standard' ? 26 : modelTier === 'frontier' ? 14 : 12;
        }
        if (hasScopedWarning) score -= 16;
      } else {
        // best_quality
        if (taskTier === 'deep' || taskTier === 'tool_action') {
          score += modelTier === 'frontier' ? 34 : modelTier === 'standard' ? 20 : -16;
        } else {
          score += modelTier === 'frontier' ? 26 : modelTier === 'standard' ? 22 : 2;
        }
        if (hasScopedWarning) score -= 6;
      }

      if (isInCooldown(acct.id, modelId)) score -= 60;
      if (isDefault) score += 2;
      if (acct.defaultModel && acct.defaultModel === modelId) score += 1;

      scored.push({
        account: acct,
        modelId,
        quota,
        hasScopedWarning,
        score,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const pr = providerTieRank(b.account.providerId) - providerTieRank(a.account.providerId);
    if (pr !== 0) return pr;
    if (a.account.id !== b.account.id) return a.account.id < b.account.id ? -1 : 1;
    const am = a.modelId ?? '';
    const bm = b.modelId ?? '';
    return am < bm ? -1 : am > bm ? 1 : 0;
  });

  return { scored, skippedExhausted, skippedExcludedCount, skippedUnisolatedCount };
}

export async function browserPreviewAutoModelSelection(
  runtime: BrowserRuntime,
  opts?: {
    minionId?: string | null;
    roleId?: string | null;
    turnKind?: AutoTurnKind | null;
  },
): Promise<AutoSelectionPreview> {
  const db = runtime.readBrowserDb();
  const minion = opts?.minionId ? db.minions.find((m) => m.id === opts.minionId) : undefined;
  const roleId = opts?.roleId?.trim() || minion?.roleId || 'general';
  const turnKind: AutoTurnKind = opts?.turnKind ?? 'chat';
  const taskTier = classifyTaskTier(roleId, turnKind, '', false, false);
  const costPreference = normalizeAutoCostPreference(await getSetting('auto_cost_preference'));
  const requireKnowledgeIsolation = browserWorkspaceRequiresIsolationSync();

  const { scored, skippedExhausted, skippedExcludedCount, skippedUnisolatedCount } =
    await rankAutoCandidates(
      runtime,
      opts?.minionId ?? null,
      taskTier,
      costPreference,
      requireKnowledgeIsolation,
    );

  const uniqueAccounts = new Set(scored.map((c) => c.account.id));
  const winner = scored[0];
  if (winner) {
    const avoidedWarning = !winner.hasScopedWarning
      ? (scored.find((c) => c.hasScopedWarning && c.account.id !== winner.account.id)?.account
          .name ?? null)
      : null;
    return {
      available: true,
      costPreference,
      taskTier,
      accountId: winner.account.id,
      accountName: winner.account.name,
      providerId: winner.account.providerId,
      modelId: winner.modelId,
      selectionReason: formatAutoReason(
        winner,
        taskTier,
        costPreference,
        skippedExhausted,
        avoidedWarning,
        requireKnowledgeIsolation,
      ),
      eligibleCount: uniqueAccounts.size,
      skippedExhaustedCount: skippedExhausted.length,
      skippedExcludedCount,
      knowledgeIsolationRequired: requireKnowledgeIsolation,
      skippedUnisolatedCount,
    };
  }

  let selectionReason: string;
  if (requireKnowledgeIsolation && skippedUnisolatedCount > 0) {
    selectionReason =
      'Protected Library knowledge is active. Only Claude Code and OpenCode support verified isolated mode — connect or enable one in AI Providers.';
  } else if (skippedExhausted.length > 0) {
    selectionReason = `All Auto-eligible accounts reached their known usage limits (${skippedExhausted.map((s) => `${s.accountName}: ${s.windowLabel}`).join(', ')}).`;
  } else if (skippedExcludedCount > 0) {
    selectionReason =
      'No ready account is allowed for Auto. Enable Allow in Auto on an account in AI Providers.';
  } else {
    selectionReason =
      'Connect and sign in to at least one AI account in AI Providers to use Auto.';
  }
  return {
    available: false,
    costPreference,
    taskTier,
    accountId: null,
    accountName: null,
    providerId: null,
    modelId: null,
    selectionReason,
    eligibleCount: 0,
    skippedExhaustedCount: skippedExhausted.length,
    skippedExcludedCount,
    knowledgeIsolationRequired: requireKnowledgeIsolation,
    skippedUnisolatedCount,
  };
}

export interface BrowserPlannedCandidate {
  resolved: BrowserResolvedAccount;
  selectionMode: ModelSelectionMode;
  selectionReason: string | null;
  fallbackTag: 'used_backup' | 'used_auto_fallback' | null;
}

export interface BrowserRoutingPlan {
  mode: ModelSelectionMode;
  knowledgeIsolated: boolean;
  primary: BrowserPlannedCandidate;
  fallback: BrowserPlannedCandidate | null;
}

async function resolveExplicitBackup(
  _runtime: BrowserRuntime,
  minion: Minion,
  primary: BrowserResolvedAccount,
  allAccounts: ProviderAccountStatus[],
): Promise<BrowserResolvedAccount | null> {
  const savedGlobalBackupAcctId = (await getSetting('backup_provider_account_id'))?.trim() || null;
  const savedGlobalBackupProv = (await getSetting('backup_provider'))?.trim() || null;
  const backupCandidateId =
    minion.backupProviderAccountId?.trim() ||
    (minion.backupProviderId ? systemAccountId(minion.backupProviderId) : null) ||
    savedGlobalBackupAcctId ||
    (savedGlobalBackupProv &&
    ['codex', 'claude', 'opencode', 'antigravity'].includes(savedGlobalBackupProv)
      ? systemAccountId(savedGlobalBackupProv as CliProviderId)
      : null);
  if (!backupCandidateId) return null;
  const acct = allAccounts.find((a) => a.id === backupCandidateId && a.enabled && a.ready);
  if (!acct) return null;
  const hasMinionBackup = Boolean(minion.backupProviderAccountId || minion.backupProviderId);
  const backupModel = hasMinionBackup
    ? minion.backupModelId?.trim() || acct.defaultModel || null
    : (await getSetting(`backup_model_account:${acct.id}`))?.trim() ||
      (acct.profileKind === 'system'
        ? (await getSetting(`backup_model:${acct.providerId}`))?.trim()
        : null) ||
      acct.defaultModel ||
      null;
  if (acct.id === primary.accountId && (backupModel ?? null) === (primary.modelId ?? null)) {
    return null;
  }
  return {
    accountId: acct.id,
    accountName: acct.name,
    providerId: acct.providerId,
    modelId: backupModel,
    status: acct,
  };
}

export async function browserPlanMinionTurn(
  runtime: BrowserRuntime,
  minion: Minion,
  opts: {
    turnKind: AutoTurnKind;
    prompt: string;
    hasWorkflow?: boolean;
    hasConnectedApps?: boolean;
    detectedDefault?: string | null;
  },
): Promise<BrowserRoutingPlan> {
  const allAccounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  const selectionMode: ModelSelectionMode =
    minion.modelSelectionMode === 'auto' ? 'auto' : 'fixed';
  const requireKnowledgeIsolation = browserWorkspaceRequiresIsolationSync();

  if (selectionMode === 'fixed') {
    const primaryResolved = await browserResolveAccountForMinion(
      runtime,
      minion,
      opts.detectedDefault ?? null,
    );
    if (
      requireKnowledgeIsolation &&
      !providerSupportsKnowledgeIsolation(primaryResolved.providerId)
    ) {
      const provLabel = primaryResolved.status?.providerName ?? primaryResolved.providerId;
      const errMsg = `Protected knowledge blocked on ${provLabel} — ${provLabel} CLI can read local files outside Library permissions. Switch ${minion.name} to Claude Code or OpenCode (verified isolated mode) in the model picker or AI Providers.`;
      void import('./browserLibrary').then(({ browserRecordBlockedProviderEvent }) => {
        browserRecordBlockedProviderEvent(runtime, minion.id, primaryResolved.providerId, errMsg);
      });
      throw new Error(errMsg);
    }
    const rawBackup = await resolveExplicitBackup(runtime, minion, primaryResolved, allAccounts);
    const backup =
      rawBackup &&
      (!requireKnowledgeIsolation || providerSupportsKnowledgeIsolation(rawBackup.providerId))
        ? rawBackup
        : null;
    return {
      mode: 'fixed',
      knowledgeIsolated: requireKnowledgeIsolation,
      primary: {
        resolved: primaryResolved,
        selectionMode: 'fixed',
        selectionReason: null,
        fallbackTag: null,
      },
      fallback: backup
        ? {
            resolved: backup,
            selectionMode: 'fixed',
            selectionReason: null,
            fallbackTag: 'used_backup',
          }
        : null,
    };
  }

  const taskTier = classifyTaskTier(
    minion.roleId,
    opts.turnKind,
    opts.prompt,
    Boolean(opts.hasWorkflow),
    Boolean(opts.hasConnectedApps),
  );
  const costPref = normalizeAutoCostPreference(await getSetting('auto_cost_preference'));
  const { scored, skippedExhausted, skippedExcludedCount, skippedUnisolatedCount } =
    await rankAutoCandidates(
      runtime,
      minion.id,
      taskTier,
      costPref,
      requireKnowledgeIsolation,
    );
  const winner = scored[0];
  if (!winner) {
    if (requireKnowledgeIsolation && skippedUnisolatedCount > 0) {
      const errMsg =
        'Protected knowledge requires a verified isolated provider (Claude Code or OpenCode). Codex and Antigravity are blocked while restricted Library files are active. Connect or enable Claude Code or OpenCode in AI Providers.';
      void import('./browserLibrary').then(({ browserRecordBlockedProviderEvent }) => {
        browserRecordBlockedProviderEvent(runtime, minion.id, null, errMsg);
      });
      throw new Error(errMsg);
    }
    if (skippedExhausted.length > 0) {
      throw new Error(
        `All Auto-eligible AI accounts have reached their known usage limits (${skippedExhausted.map((s) => `${s.accountName} (${s.windowLabel})`).join(', ')}). Wait for reset or pick a fixed account.`,
      );
    }
    if (skippedExcludedCount > 0) {
      throw new Error(
        'No Auto-eligible AI account is ready. Allow at least one ready account for Auto in AI Providers, or pick a fixed account.',
      );
    }
    throw new Error('Open AI Providers to connect an AI tool before using Auto.');
  }

  const avoidedWarning = !winner.hasScopedWarning
    ? (scored.find((c) => c.hasScopedWarning && c.account.id !== winner.account.id)?.account.name ??
      null)
    : null;
  const primaryReason = formatAutoReason(
    winner,
    taskTier,
    costPref,
    skippedExhausted,
    avoidedWarning,
    requireKnowledgeIsolation,
  );
  const primaryResolved: BrowserResolvedAccount = {
    accountId: winner.account.id,
    accountName: winner.account.name,
    providerId: winner.account.providerId,
    modelId: winner.modelId,
    status: winner.account,
  };

  const collapsed = await browserListCollapsedQuotaLimits(runtime, Date.now());
  let explicitBackup = await resolveExplicitBackup(runtime, minion, primaryResolved, allAccounts);
  if (
    explicitBackup &&
    requireKnowledgeIsolation &&
    !providerSupportsKnowledgeIsolation(explicitBackup.providerId)
  ) {
    explicitBackup = null;
  }
  if (explicitBackup && evaluateAccountQuota(explicitBackup.accountId, collapsed).kind === 'exhausted') {
    explicitBackup = null;
  }

  let fallback: BrowserPlannedCandidate | null = null;
  if (explicitBackup) {
    fallback = {
      resolved: explicitBackup,
      selectionMode: 'auto',
      selectionReason: primaryReason,
      fallbackTag: 'used_backup',
    };
  } else {
    const nextCand =
      scored.find((c) => c.account.id !== winner.account.id) ??
      scored.find((c) => c.account.id === winner.account.id && c.modelId !== winner.modelId);
    if (nextCand) {
      fallback = {
        resolved: {
          accountId: nextCand.account.id,
          accountName: nextCand.account.name,
          providerId: nextCand.account.providerId,
          modelId: nextCand.modelId,
          status: nextCand.account,
        },
        selectionMode: 'auto',
        selectionReason: formatAutoReason(
          nextCand,
          taskTier,
          costPref,
          skippedExhausted,
          null,
          requireKnowledgeIsolation,
        ),
        fallbackTag: 'used_auto_fallback',
      };
    }
  }

  return {
    mode: 'auto',
    knowledgeIsolated: requireKnowledgeIsolation,
    primary: {
      resolved: primaryResolved,
      selectionMode: 'auto',
      selectionReason: primaryReason,
      fallbackTag: null,
    },
    fallback,
  };
}

export function formatCleanFallbackReason(
  primary: BrowserResolvedAccount,
  fallback: BrowserPlannedCandidate,
): string {
  const label = fallback.fallbackTag === 'used_auto_fallback' ? 'Auto fallback' : 'backup';
  const modelPart = fallback.resolved.modelId ? ` (${fallback.resolved.modelId})` : '';
  return `Primary ${primary.accountName} was unavailable before any action — switched to ${label} ${fallback.resolved.accountName}${modelPart}.`;
}

export function formatBlockedAfterActionReason(actionLabel: string): string {
  const clean = actionLabel.trim() || 'an external action';
  return `This run stopped after starting "${clean}". M Bots did not retry automatically to avoid running it twice. Check your app and retry manually if needed.`;
}

export function fallbackStateLabel(state: FallbackState | null | undefined): string | null {
  switch (state) {
    case 'used_backup':
      return 'Used backup';
    case 'used_auto_fallback':
      return 'Auto fallback';
    case 'blocked_after_action':
      return 'Stopped — no automatic retry';
    default:
      return null;
  }
}
