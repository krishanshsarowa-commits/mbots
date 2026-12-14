// Browser-only usage ledger & opt-in outside history simulation for preview, walkthroughs and Vitest.
import type { BrowserRuntime, CliProviderId } from './api';
import { browserDetectProviderAccounts, LOCAL_COMPUTER_ID } from './browserProviders';
import type {
  AttemptKind,
  HistoryImportResult,
  ProviderHistoryAccess,
  ProviderQuotaSnapshot,
  RemoveImportedResult,
  UsageBucketTotals,
  UsageCoverage,
  UsageOverview,
  UsageRecord,
  UsageSource,
} from './usageApi';

export const BROWSER_PRICING_VERSION = '2026-12-v1';

interface StoredHistoryConsent {
  enabled: boolean;
  consentGrantedAt: number | null;
  lastImportAt: number | null;
  lastImportStatus: 'ok' | 'unsupported' | 'error' | null;
  lastImportNote: string | null;
  lastAddedCount: number;
  lastSkippedDuplicateCount: number;
  lastSkippedOverlapCount: number;
  updatedAt: number;
}

interface BrowserUsageState {
  records: UsageRecord[];
  consentByAccountId: Record<string, StoredHistoryConsent>;
  quotaByAccountId: Record<string, ProviderQuotaSnapshot[]>;
}

interface DbWithUsage {
  usageState?: BrowserUsageState;
}

function getUsageState(runtime: BrowserRuntime): BrowserUsageState {
  const db = runtime.readBrowserDb() as unknown as DbWithUsage;
  if (!db.usageState) {
    return {
      records: [],
      consentByAccountId: {},
      quotaByAccountId: {},
    };
  }
  return {
    records: Array.isArray(db.usageState.records) ? [...db.usageState.records] : [],
    consentByAccountId: { ...(db.usageState.consentByAccountId ?? {}) },
    quotaByAccountId: { ...(db.usageState.quotaByAccountId ?? {}) },
  };
}

function saveUsageState(runtime: BrowserRuntime, state: BrowserUsageState): void {
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDb({
    ...db,
    usageState: state,
  } as typeof db);
}

function estimateBrowserCost(
  providerId: CliProviderId,
  modelId: string | null,
  uncachedInput: number | null,
  cacheRead: number | null,
  cacheWrite: number | null,
  output: number | null,
  reasoning: number | null,
): { estimatedCostUsd: number | null; estimatedCacheSavingsUsd: number | null; pricingVersion: string | null } {
  if (!modelId) return { estimatedCostUsd: null, estimatedCacheSavingsUsd: null, pricingVersion: null };
  const lower = modelId.toLowerCase();
  if (lower.includes('free') || lower.includes('big-pickle')) {
    return { estimatedCostUsd: null, estimatedCacheSavingsUsd: null, pricingVersion: null };
  }
  let rates: { input: number; cacheRead: number; cacheWrite: number; output: number } | null = null;
  if (lower.includes('gpt-5') && lower.includes('mini')) {
    rates = { input: 0.25, cacheRead: 0.025, cacheWrite: 0.25, output: 2.0 };
  } else if (lower.includes('gpt-5')) {
    rates = { input: 1.25, cacheRead: 0.125, cacheWrite: 1.25, output: 10.0 };
  } else if (lower.includes('sonnet')) {
    rates = { input: 3.0, cacheRead: 0.3, cacheWrite: 3.75, output: 15.0 };
  } else if (lower.includes('opus')) {
    rates = { input: 15.0, cacheRead: 1.5, cacheWrite: 18.75, output: 75.0 };
  } else if (lower.includes('haiku')) {
    rates = { input: 0.8, cacheRead: 0.08, cacheWrite: 1.0, output: 4.0 };
  } else if (lower.includes('gemini')) {
    rates = { input: 1.25, cacheRead: 0.3125, cacheWrite: 1.25, output: 10.0 };
  }
  if (!rates || (uncachedInput === null && cacheRead === null && output === null)) {
    return { estimatedCostUsd: null, estimatedCacheSavingsUsd: null, pricingVersion: null };
  }
  const uIn = Math.max(0, uncachedInput ?? 0);
  const cRead = Math.max(0, cacheRead ?? 0);
  const cWrite = Math.max(0, cacheWrite ?? 0);
  const extraReasoning = providerId === 'opencode' ? Math.max(0, reasoning ?? 0) : 0;
  const out = Math.max(0, output ?? 0) + extraReasoning;
  const cost =
    (uIn * rates.input + cRead * rates.cacheRead + cWrite * rates.cacheWrite + out * rates.output) /
    1_000_000;
  const savings =
    cRead > 0 && rates.input > rates.cacheRead
      ? (cRead * (rates.input - rates.cacheRead)) / 1_000_000
      : null;
  const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
  return {
    estimatedCostUsd: round6(cost),
    estimatedCacheSavingsUsd: savings !== null ? round6(savings) : null,
    pricingVersion: BROWSER_PRICING_VERSION,
  };
}

export interface BrowserUsageAttemptInput {
  providerId: CliProviderId;
  accountId: string | null;
  accountName: string;
  modelId: string | null;
  attemptKind: AttemptKind;
  attemptNumber?: number;
  status: 'completed' | 'stopped' | 'error';
  minionId?: string | null;
  minionName?: string | null;
  threadId?: string | null;
  channelId?: string | null;
  automationRunId?: string | null;
  externalSessionId?: string | null;
  uncachedInputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
  reportedCostUsd?: number | null;
  startedAt?: number;
  completedAt?: number | null;
}

export function recordBrowserUsageAttempt(
  runtime: BrowserRuntime,
  input: BrowserUsageAttemptInput,
): UsageRecord {
  const state = getUsageState(runtime);
  const now = Date.now();
  const startedAt = input.startedAt ?? now;
  const completedAt = input.completedAt ?? now;
  const isUnknown = input.status !== 'completed' && input.uncachedInputTokens === undefined;
  const defaultModel =
    input.modelId ??
    (input.providerId === 'codex'
      ? 'gpt-5'
      : input.providerId === 'claude'
        ? 'claude-sonnet-4'
        : input.providerId === 'opencode'
          ? 'opencode/deepseek-v4.1-flash-free'
          : null);
  const uncachedInputTokens = isUnknown
    ? null
    : input.uncachedInputTokens !== undefined
      ? input.uncachedInputTokens
      : input.providerId === 'antigravity'
        ? null
        : 420;
  const cacheReadTokens = isUnknown
    ? null
    : input.cacheReadTokens !== undefined
      ? input.cacheReadTokens
      : input.providerId === 'antigravity'
        ? null
        : 1650;
  const cacheWriteTokens = isUnknown
    ? null
    : input.cacheWriteTokens !== undefined
      ? input.cacheWriteTokens
      : input.providerId === 'claude'
        ? 180
        : 0;
  const outputTokens = isUnknown
    ? null
    : input.outputTokens !== undefined
      ? input.outputTokens
      : input.providerId === 'antigravity'
        ? null
        : 195;
  const reasoningTokens = isUnknown
    ? null
    : input.reasoningTokens !== undefined
      ? input.reasoningTokens
      : input.providerId === 'opencode'
        ? 32
        : 0;
  const reportedCostUsd =
    input.reportedCostUsd !== undefined
      ? input.reportedCostUsd
      : input.providerId === 'opencode' && !isUnknown
        ? 0
        : input.providerId === 'claude' && !isUnknown
          ? 0.0052
          : null;
  const coverage: UsageCoverage =
    uncachedInputTokens !== null && outputTokens !== null
      ? 'measured'
      : uncachedInputTokens !== null ||
          cacheReadTokens !== null ||
          outputTokens !== null ||
          reportedCostUsd !== null
        ? 'partial'
        : 'unknown';

  const { estimatedCostUsd, estimatedCacheSavingsUsd, pricingVersion } = estimateBrowserCost(
    input.providerId,
    defaultModel,
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens,
  );

  const rec: UsageRecord = {
    id: `use-${runtime.randomHexId()}`,
    source: 'mbots',
    dedupKey: null,
    computerId: LOCAL_COMPUTER_ID,
    providerId: input.providerId,
    accountId: input.accountId,
    accountNameSnapshot: input.accountName,
    modelId: defaultModel,
    attemptKind: input.attemptKind,
    attemptNumber: Math.max(1, input.attemptNumber ?? 1),
    status: input.status,
    minionId: input.minionId ?? null,
    minionNameSnapshot: input.minionName ?? null,
    threadId: input.threadId ?? null,
    channelId: input.channelId ?? null,
    automationRunId: input.automationRunId ?? null,
    externalSessionId: input.externalSessionId ?? `${input.providerId}-mbots-${runtime.randomHexId()}`,
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens,
    usageCoverage: coverage,
    estimatedCostUsd,
    estimatedCacheSavingsUsd,
    reportedCostUsd,
    pricingVersion,
    startedAt,
    completedAt,
    durationMs: Math.max(0, completedAt - startedAt),
    createdAt: now,
  };

  state.records = [rec, ...state.records].slice(0, 500);
  saveUsageState(runtime, state);
  return rec;
}

function summarizeBucket(records: UsageRecord[]): UsageBucketTotals {
  const sessions = new Set<string>();
  let retryCount = 0;
  let failoverCount = 0;
  let measuredCount = 0;
  let partialCount = 0;
  let unknownCount = 0;
  let uncachedInputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let estSum = 0;
  let estCount = 0;
  let savSum = 0;
  let savCount = 0;
  let repSum = 0;
  let repCount = 0;

  for (const r of records) {
    sessions.add(r.externalSessionId || r.threadId || r.channelId || r.automationRunId || r.id);
    if (r.attemptNumber > 1 || r.attemptKind === 'schedule_retry') retryCount += 1;
    if (r.attemptKind === 'schedule_failover') failoverCount += 1;
    if (r.usageCoverage === 'measured') measuredCount += 1;
    else if (r.usageCoverage === 'partial') partialCount += 1;
    else unknownCount += 1;
    uncachedInputTokens += r.uncachedInputTokens ?? 0;
    cacheReadTokens += r.cacheReadTokens ?? 0;
    cacheWriteTokens += r.cacheWriteTokens ?? 0;
    outputTokens += r.outputTokens ?? 0;
    reasoningTokens += r.reasoningTokens ?? 0;
    if (r.estimatedCostUsd !== null) {
      estSum += r.estimatedCostUsd;
      estCount += 1;
    }
    if (r.estimatedCacheSavingsUsd !== null) {
      savSum += r.estimatedCacheSavingsUsd;
      savCount += 1;
    }
    if (r.reportedCostUsd !== null) {
      repSum += r.reportedCostUsd;
      repCount += 1;
    }
  }
  const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
  return {
    recordCount: records.length,
    sessionCount: sessions.size,
    retryCount,
    failoverCount,
    measuredCount,
    partialCount,
    unknownCount,
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens,
    estimatedCostUsd: estCount > 0 ? round6(estSum) : null,
    estimatedCacheSavingsUsd: savCount > 0 ? round6(savSum) : null,
    reportedCostUsd: repCount > 0 ? round6(repSum) : null,
    estimatedCostCount: estCount,
    reportedCostCount: repCount,
  };
}

async function buildAccessRows(
  runtime: BrowserRuntime,
  computerId: string,
  state: BrowserUsageState,
): Promise<ProviderHistoryAccess[]> {
  const accounts = await browserDetectProviderAccounts(runtime, computerId);
  return accounts.map((acct) => {
    const c = state.consentByAccountId[acct.id];
    const importedRecordCount = state.records.filter(
      (r) => r.source === 'imported' && r.accountId === acct.id,
    ).length;
    const mbotsRecordCount = state.records.filter(
      (r) => r.source === 'mbots' && r.accountId === acct.id,
    ).length;
    return {
      computerId: acct.computerId,
      accountId: acct.id,
      providerId: acct.providerId,
      accountName: acct.name,
      profileKind: acct.profileKind,
      accountEnabled: acct.enabled,
      enabled: c?.enabled ?? false,
      consentGrantedAt: c?.consentGrantedAt ?? null,
      lastImportAt: c?.lastImportAt ?? null,
      lastImportStatus: c?.lastImportStatus ?? null,
      lastImportNote: c?.lastImportNote ?? null,
      lastAddedCount: c?.lastAddedCount ?? 0,
      lastSkippedDuplicateCount: c?.lastSkippedDuplicateCount ?? 0,
      lastSkippedOverlapCount: c?.lastSkippedOverlapCount ?? 0,
      importedRecordCount,
      mbotsRecordCount,
      updatedAt: c?.updatedAt ?? Date.now(),
    };
  });
}

export async function browserGetUsageOverview(
  runtime: BrowserRuntime,
  computerId = LOCAL_COMPUTER_ID,
  sourceFilter: UsageSource | null = null,
  accountId: string | null = null,
  limit = 150,
): Promise<UsageOverview> {
  const state = getUsageState(runtime);
  const accessRows = await buildAccessRows(runtime, computerId, state);
  const activeAccountIds = new Set(accessRows.map((a) => a.accountId));
  const scoped = state.records.filter((r) => !accountId || r.accountId === accountId);
  const mbots = scoped.filter((r) => r.source === 'mbots');
  const imported = scoped.filter((r) => r.source === 'imported');
  const filtered = sourceFilter ? scoped.filter((r) => r.source === sourceFilter) : scoped;
  const quotaSnapshots: ProviderQuotaSnapshot[] = [];
  for (const [aid, list] of Object.entries(state.quotaByAccountId)) {
    if (activeAccountIds.has(aid)) quotaSnapshots.push(...list);
  }
  return {
    computerId,
    pricingVersion: BROWSER_PRICING_VERSION,
    mbotsTotals: summarizeBucket(mbots),
    importedTotals: summarizeBucket(imported),
    combinedTotals: summarizeBucket(scoped),
    historyAccess: accessRows,
    quotaSnapshots: quotaSnapshots.sort((a, b) => b.capturedAt - a.capturedAt),
    records: filtered.slice(0, Math.max(1, Math.min(500, limit))),
  };
}

export async function browserSetProviderHistoryAccess(
  runtime: BrowserRuntime,
  accountId: string,
  enabled: boolean,
): Promise<ProviderHistoryAccess> {
  const state = getUsageState(runtime);
  const prev = state.consentByAccountId[accountId];
  const now = Date.now();
  state.consentByAccountId[accountId] = {
    enabled,
    consentGrantedAt: enabled ? (prev?.consentGrantedAt ?? now) : null,
    lastImportAt: prev?.lastImportAt ?? null,
    lastImportStatus: prev?.lastImportStatus ?? null,
    lastImportNote: prev?.lastImportNote ?? null,
    lastAddedCount: prev?.lastAddedCount ?? 0,
    lastSkippedDuplicateCount: prev?.lastSkippedDuplicateCount ?? 0,
    lastSkippedOverlapCount: prev?.lastSkippedOverlapCount ?? 0,
    updatedAt: now,
  };
  saveUsageState(runtime, state);
  const rows = await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state);
  const found = rows.find((r) => r.accountId === accountId);
  if (!found) throw new Error('AI provider account was not found.');
  return found;
}

export async function browserImportProviderHistory(
  runtime: BrowserRuntime,
  accountId: string,
): Promise<HistoryImportResult> {
  const state = getUsageState(runtime);
  const rows = await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state);
  const account = rows.find((r) => r.accountId === accountId);
  if (!account) throw new Error('AI provider account was not found.');
  if (!account.enabled) {
    throw new Error('Turn on outside history access for this account before importing.');
  }

  const now = Date.now();
  if (account.providerId === 'antigravity') {
    const note =
      'Antigravity does not expose a local per-turn token history store. M Bots still records its own Antigravity turns locally and can refresh quota when signed in.';
    state.consentByAccountId[accountId] = {
      ...(state.consentByAccountId[accountId] ?? { enabled: true, consentGrantedAt: now }),
      enabled: true,
      lastImportAt: now,
      lastImportStatus: 'unsupported',
      lastImportNote: note,
      lastAddedCount: 0,
      lastSkippedDuplicateCount: 0,
      lastSkippedOverlapCount: 0,
      updatedAt: now,
    };
    saveUsageState(runtime, state);
    const updated = (await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state)).find(
      (r) => r.accountId === accountId,
    )!;
    return {
      accountId,
      providerId: account.providerId,
      supported: false,
      status: 'unsupported',
      note,
      addedCount: 0,
      skippedDuplicateCount: 0,
      skippedOverlapCount: 0,
      scannedFiles: 0,
      access: updated,
    };
  }

  // Collect M Bots external session IDs on this account to prove real overlap exclusion.
  const mbotsSessions = new Set(
    state.records
      .filter((r) => r.source === 'mbots' && r.accountId === accountId && r.externalSessionId)
      .map((r) => r.externalSessionId!),
  );
  const existingDedupKeys = new Set(
    state.records
      .filter((r) => r.source === 'imported' && r.dedupKey)
      .map((r) => r.dedupKey!),
  );

  // Simulated outside CLI history includes overlapping M Bots sessions (if any exist) plus 2 genuine outside sessions.
  const overlapCandidates = Array.from(mbotsSessions).slice(0, 2);
  const modelForProvider =
    account.providerId === 'codex'
      ? 'gpt-5'
      : account.providerId === 'claude'
        ? 'claude-sonnet-4'
        : 'opencode/deepseek-v4.1-flash-free';

  const outsideFixtures = [
    {
      sessionId: `${account.providerId}-outside-session-1`,
      seq: 1,
      uncachedInput: 1850,
      cacheRead: 6400,
      cacheWrite: account.providerId === 'claude' ? 320 : 0,
      output: 310,
      reasoning: account.providerId === 'opencode' ? 45 : 0,
      reportedCostUsd: account.providerId === 'opencode' ? 0 : account.providerId === 'claude' ? 0.0128 : null,
      offsetMs: 42 * 60_000,
    },
    {
      sessionId: `${account.providerId}-outside-session-2`,
      seq: 2,
      uncachedInput: 920,
      cacheRead: 3100,
      cacheWrite: 0,
      output: 145,
      reasoning: account.providerId === 'opencode' ? 18 : 0,
      reportedCostUsd: account.providerId === 'opencode' ? 0 : account.providerId === 'claude' ? 0.0059 : null,
      offsetMs: 18 * 60_000,
    },
  ];

  let added = 0;
  let skippedDuplicate = 0;
  const skippedOverlap = overlapCandidates.length;

  for (const item of outsideFixtures) {
    const dedupKey = `${account.providerId}:${accountId}:${item.sessionId}:${item.seq}`;
    if (existingDedupKeys.has(dedupKey)) {
      skippedDuplicate += 1;
      continue;
    }
    const { estimatedCostUsd, estimatedCacheSavingsUsd, pricingVersion } = estimateBrowserCost(
      account.providerId,
      modelForProvider,
      item.uncachedInput,
      item.cacheRead,
      item.cacheWrite,
      item.output,
      item.reasoning,
    );
    const ts = now - item.offsetMs;
    state.records.unshift({
      id: `use-${runtime.randomHexId()}`,
      source: 'imported',
      dedupKey,
      computerId: LOCAL_COMPUTER_ID,
      providerId: account.providerId,
      accountId,
      accountNameSnapshot: account.accountName,
      modelId: modelForProvider,
      attemptKind: 'outside_cli',
      attemptNumber: 1,
      status: 'completed',
      minionId: null,
      minionNameSnapshot: null,
      threadId: null,
      channelId: null,
      automationRunId: null,
      externalSessionId: item.sessionId,
      uncachedInputTokens: item.uncachedInput,
      cacheReadTokens: item.cacheRead,
      cacheWriteTokens: item.cacheWrite,
      outputTokens: item.output,
      reasoningTokens: item.reasoning,
      usageCoverage: 'measured',
      estimatedCostUsd,
      estimatedCacheSavingsUsd,
      reportedCostUsd: item.reportedCostUsd,
      pricingVersion,
      startedAt: ts,
      completedAt: ts + 1400,
      durationMs: 1400,
      createdAt: now,
    });
    existingDedupKeys.add(dedupKey);
    added += 1;
  }

  if (account.providerId === 'codex') {
    state.quotaByAccountId[accountId] = [
      {
        id: `qta-${runtime.randomHexId()}`,
        computerId: LOCAL_COMPUTER_ID,
        accountId,
        providerId: 'codex',
        vendorAccountFingerprint: 'sha256:preview-codex-acct',
        planLabel: 'Plus',
        windowLabel: '5-hour window',
        usedPercent: 34,
        resetsAt: now + 2 * 3600_000,
        status: 'available',
        note: null,
        capturedAt: now,
      },
      {
        id: `qta-${runtime.randomHexId()}`,
        computerId: LOCAL_COMPUTER_ID,
        accountId,
        providerId: 'codex',
        vendorAccountFingerprint: 'sha256:preview-codex-acct',
        planLabel: 'Plus',
        windowLabel: '7-day window',
        usedPercent: 18,
        resetsAt: now + 5 * 86400_000,
        status: 'available',
        note: null,
        capturedAt: now,
      },
    ];
  }

  const note = `Imported ${added} · skipped ${skippedOverlap} already in M Bots · skipped ${skippedDuplicate} duplicate${skippedDuplicate === 1 ? '' : 's'}.`;
  state.consentByAccountId[accountId] = {
    ...(state.consentByAccountId[accountId] ?? { enabled: true, consentGrantedAt: now }),
    enabled: true,
    lastImportAt: now,
    lastImportStatus: 'ok',
    lastImportNote: note,
    lastAddedCount: added,
    lastSkippedDuplicateCount: skippedDuplicate,
    lastSkippedOverlapCount: skippedOverlap,
    updatedAt: now,
  };
  saveUsageState(runtime, state);
  const updated = (await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state)).find(
    (r) => r.accountId === accountId,
  )!;
  return {
    accountId,
    providerId: account.providerId,
    supported: true,
    status: 'ok',
    note,
    addedCount: added,
    skippedDuplicateCount: skippedDuplicate,
    skippedOverlapCount: skippedOverlap,
    scannedFiles: outsideFixtures.length + overlapCandidates.length,
    access: updated,
  };
}

export async function browserRemoveImportedProviderHistory(
  runtime: BrowserRuntime,
  accountId: string,
): Promise<RemoveImportedResult> {
  const state = getUsageState(runtime);
  const before = state.records.length;
  state.records = state.records.filter(
    (r) => !(r.source === 'imported' && r.accountId === accountId),
  );
  const removedCount = before - state.records.length;
  const prev = state.consentByAccountId[accountId];
  const now = Date.now();
  if (prev) {
    state.consentByAccountId[accountId] = {
      ...prev,
      lastImportAt: null,
      lastImportStatus: null,
      lastImportNote: null,
      lastAddedCount: 0,
      lastSkippedDuplicateCount: 0,
      lastSkippedOverlapCount: 0,
      updatedAt: now,
    };
  }
  saveUsageState(runtime, state);
  const updated = (await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state)).find(
    (r) => r.accountId === accountId,
  );
  if (!updated) throw new Error('AI provider account was not found.');
  return { accountId, removedCount, access: updated };
}

export async function browserRefreshProviderQuota(
  runtime: BrowserRuntime,
  accountId: string,
): Promise<ProviderQuotaSnapshot[]> {
  const state = getUsageState(runtime);
  const accounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) throw new Error('AI provider account was not found.');
  const now = Date.now();

  let snaps: ProviderQuotaSnapshot[];
  if (acct.providerId === 'codex') {
    const consent = state.consentByAccountId[accountId]?.enabled ?? false;
    snaps = consent
      ? [
          {
            id: `qta-${runtime.randomHexId()}`,
            computerId: LOCAL_COMPUTER_ID,
            accountId,
            providerId: 'codex',
            vendorAccountFingerprint: 'sha256:preview-codex-acct',
            planLabel: 'Plus',
            windowLabel: '5-hour window',
            usedPercent: 34,
            resetsAt: now + 2 * 3600_000,
            status: 'available',
            note: null,
            capturedAt: now,
          },
        ]
      : [
          {
            id: `qta-${runtime.randomHexId()}`,
            computerId: LOCAL_COMPUTER_ID,
            accountId,
            providerId: 'codex',
            vendorAccountFingerprint: null,
            planLabel: null,
            windowLabel: 'Subscription limits',
            usedPercent: null,
            resetsAt: null,
            status: 'unknown',
            note: 'Enable outside history or run a Codex turn to capture window limits.',
            capturedAt: now,
          },
        ];
  } else if (acct.providerId === 'antigravity') {
    snaps = acct.ready
      ? [
          {
            id: `qta-${runtime.randomHexId()}`,
            computerId: LOCAL_COMPUTER_ID,
            accountId,
            providerId: 'antigravity',
            vendorAccountFingerprint: 'sha256:preview-agy-acct',
            planLabel: 'Standard',
            windowLabel: 'Account quota',
            usedPercent: 22,
            resetsAt: now + 86400_000,
            status: 'available',
            note: null,
            capturedAt: now,
          },
        ]
      : [
          {
            id: `qta-${runtime.randomHexId()}`,
            computerId: LOCAL_COMPUTER_ID,
            accountId,
            providerId: 'antigravity',
            vendorAccountFingerprint: null,
            planLabel: null,
            windowLabel: 'Account quota',
            usedPercent: null,
            resetsAt: null,
            status: 'unknown',
            note: 'Sign in to Antigravity to check remaining account quota.',
            capturedAt: now,
          },
        ];
  } else {
    snaps = [
      {
        id: `qta-${runtime.randomHexId()}`,
        computerId: LOCAL_COMPUTER_ID,
        accountId,
        providerId: acct.providerId,
        vendorAccountFingerprint: null,
        planLabel: null,
        windowLabel: 'Subscription limits',
        usedPercent: null,
        resetsAt: null,
        status: 'unknown',
        note: `${acct.providerName} does not report remaining quota limits locally.`,
        capturedAt: now,
      },
    ];
  }

  state.quotaByAccountId[accountId] = snaps;
  saveUsageState(runtime, state);
  return snaps;
}
