// Browser-only usage ledger, dashboard analytics, budgets & opt-in outside history simulation
// for browser preview, Playwright walkthroughs and Vitest parity.
import type { BrowserRuntime, CliProviderId } from './api';
import { browserDetectProviderAccounts, LOCAL_COMPUTER_ID } from './browserProviders';
import {
  BROWSER_USAGE_CHANGED_EVENT,
  MAX_SAFE_BUDGET_UNITS,
  type AttemptKind,
  type BudgetAlert,
  type BudgetInput,
  type BudgetMetric,
  type BudgetPatch,
  type BudgetPeriod,
  type BudgetProgress,
  type BudgetScopeKind,
  type BudgetSourceMode,
  type BudgetStatus,
  type CollapsedQuotaLimit,
  type DashboardFilters,
  type DashboardQuery,
  type HistoryImportResult,
  type KnownMetric,
  type ProviderHistoryAccess,
  type ProviderQuotaSnapshot,
  type QuotaMemberRef,
  type RemoveImportedResult,
  type SourceSplitTotals,
  type UsageAggregateTotals,
  type UsageBreakdownRow,
  type UsageBucketTotals,
  type UsageCoverage,
  type UsageCursor,
  type UsageDashboard,
  type UsageDashboardFacets,
  type UsageDayPoint,
  type UsageFacetList,
  type UsageFacetOption,
  type UsageLedgerRow,
  type UsageOverview,
  type UsageProviderSeries,
  type UsageRecord,
  type UsageSource,
} from './usageApi';

export const BROWSER_PRICING_VERSION = '2026-12-v1';
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const GROUP_PAGE_SIZE = 50;
const FACET_PAGE_SIZE = 50;
const MAX_FILTER_ITEMS = 100;
const VALID_RANGES = new Set(['24h', '7d', '30d', '90d']);
const VALID_GROUP_BY = new Set(['model', 'day', 'bot', 'account', 'computer']);
const VALID_SOURCES = new Set(['mbots', 'imported']);
const VALID_PROVIDERS = new Set(['codex', 'claude', 'opencode', 'antigravity']);
const SUPPORTED_PROVIDER_ORDER: readonly CliProviderId[] = [
  'codex',
  'claude',
  'opencode',
  'antigravity',
];
const VALID_SCOPES = new Set(['workspace', 'provider', 'account', 'bot']);
const VALID_SOURCE_MODES = new Set(['mbots', 'all']);
const VALID_METRICS = new Set(['tokens', 'estimated_usd', 'reported_usd']);
const VALID_PERIODS = new Set(['day', 'month']);
const VALID_FACET_FIELDS = new Set(['provider', 'account', 'model', 'bot', 'computer', 'source']);

function cmpCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface StoredHistoryConsent {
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

export interface StoredUsageBudget {
  id: string;
  scopeKind: BudgetScopeKind;
  scopeId: string;
  sourceMode: BudgetSourceMode;
  metric: BudgetMetric;
  period: BudgetPeriod;
  limitUnits: number;
  warningPercent: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredBudgetAlertMarker {
  id: string;
  budgetId: string;
  periodKey: string;
  triggeredAt: number;
  acknowledgedAt: number | null;
}

export interface BrowserUsageState {
  records: UsageRecord[];
  consentByAccountId: Record<string, StoredHistoryConsent>;
  quotaByAccountId: Record<string, ProviderQuotaSnapshot[]>;
  budgets?: StoredUsageBudget[];
  budgetAlerts?: StoredBudgetAlertMarker[];
}

function getUsageState(runtime: BrowserRuntime): Required<BrowserUsageState> {
  const db = runtime.readBrowserDb();
  const raw = db.usageState;
  if (!raw) {
    return {
      records: [],
      consentByAccountId: {},
      quotaByAccountId: {},
      budgets: [],
      budgetAlerts: [],
    };
  }
  // Deep-clone mutable objects so a failed strict persistence write can never
  // leave mutated budgets, alert markers, consent, or quota snapshots in memory (H2).
  const consentByAccountId: Record<string, StoredHistoryConsent> = {};
  for (const [k, v] of Object.entries(raw.consentByAccountId ?? {})) {
    consentByAccountId[k] = { ...v };
  }
  const quotaByAccountId: Record<string, ProviderQuotaSnapshot[]> = {};
  for (const [k, list] of Object.entries(raw.quotaByAccountId ?? {})) {
    quotaByAccountId[k] = Array.isArray(list) ? list.map((s) => ({ ...s })) : [];
  }
  return {
    records: Array.isArray(raw.records) ? raw.records.map((r) => ({ ...r })) : [],
    consentByAccountId,
    quotaByAccountId,
    budgets: Array.isArray(raw.budgets) ? raw.budgets.map((b) => ({ ...b })) : [],
    budgetAlerts: Array.isArray(raw.budgetAlerts) ? raw.budgetAlerts.map((a) => ({ ...a })) : [],
  };
}

function saveUsageState(runtime: BrowserRuntime, state: Required<BrowserUsageState>): void {
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDbStrict({
    ...db,
    usageState: state,
  });
}

function emitBrowserUsageChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BROWSER_USAGE_CHANGED_EVENT));
  }
}

function providerDisplayLabel(providerId: string): string {
  switch (providerId) {
    case 'codex':
      return 'Codex';
    case 'claude':
      return 'Claude Code';
    case 'opencode':
      return 'OpenCode';
    case 'antigravity':
      return 'Antigravity';
    default:
      return providerId;
  }
}

function readPairedComputerDisplayName(computerId: string): string | null {
  try {
    const raw = window.localStorage.getItem('mbots-v2-computers-preview-v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      pairedComputers?: Array<{ deviceId?: string; displayName?: string }>;
      identity?: { deviceId?: string; displayName?: string };
    };
    const found = parsed.pairedComputers?.find((p) => p.deviceId === computerId);
    if (found?.displayName?.trim()) return found.displayName.trim();
    if (parsed.identity?.deviceId === computerId && parsed.identity.displayName?.trim()) {
      return parsed.identity.displayName.trim();
    }
  } catch {
    // ignore storage error
  }
  return null;
}

function computerDisplayLabel(computerId: string): string {
  if (computerId === LOCAL_COMPUTER_ID) return 'This computer';
  return readPairedComputerDisplayName(computerId) ?? computerId.trim();
}

function providerSortRank(providerId: string): number {
  switch (providerId) {
    case 'codex':
      return 0;
    case 'claude':
      return 1;
    case 'opencode':
      return 2;
    case 'antigravity':
      return 3;
    default:
      return 4;
  }
}

function monthShort(monthZeroBased: number): string {
  const names = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return names[monthZeroBased] ?? '';
}

function formatDayKey(y: number, m0: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatDayLabel(m0: number, d: number): string {
  return `${d} ${monthShort(m0)}`;
}

function localDayStartMs(y: number, m0: number, d: number, useUtc: boolean): number {
  return useUtc ? Date.UTC(y, m0, d, 0, 0, 0, 0) : new Date(y, m0, d, 0, 0, 0, 0).getTime();
}

function dateParts(ts: number, useUtc: boolean): { y: number; m0: number; d: number } {
  const dt = new Date(ts);
  return useUtc
    ? { y: dt.getUTCFullYear(), m0: dt.getUTCMonth(), d: dt.getUTCDate() }
    : { y: dt.getFullYear(), m0: dt.getMonth(), d: dt.getDate() };
}

function addCalendarDays(
  y: number,
  m0: number,
  d: number,
  delta: number,
  useUtc: boolean,
): { y: number; m0: number; d: number } {
  const dt = useUtc ? new Date(Date.UTC(y, m0, d + delta)) : new Date(y, m0, d + delta);
  return useUtc
    ? { y: dt.getUTCFullYear(), m0: dt.getUTCMonth(), d: dt.getUTCDate() }
    : { y: dt.getFullYear(), m0: dt.getMonth(), d: dt.getDate() };
}

function usdToMicros(usd: number | null | undefined): number | null {
  if (usd === null || usd === undefined || !Number.isFinite(usd) || usd < 0) return null;
  const scaled = Math.round(usd * 1_000_000);
  if (scaled > MAX_SAFE_BUDGET_UNITS) {
    throw new Error('Cost value exceeds safe numeric range.');
  }
  return scaled;
}

function rowTotalTokens(r: UsageRecord): number | null {
  const hasAny =
    r.uncachedInputTokens !== null ||
    r.cacheReadTokens !== null ||
    r.cacheWriteTokens !== null ||
    r.outputTokens !== null ||
    (r.providerId === 'opencode' && r.reasoningTokens !== null);
  if (!hasAny) return null;
  const extraReasoning = r.providerId === 'opencode' ? (r.reasoningTokens ?? 0) : 0;
  return (
    (r.uncachedInputTokens ?? 0) +
    (r.cacheReadTokens ?? 0) +
    (r.cacheWriteTokens ?? 0) +
    (r.outputTokens ?? 0) +
    extraReasoning
  );
}

function isValidVendorFingerprint(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('sha256:')) return null;
  const hex = trimmed.slice(7);
  return /^[0-9a-fA-F]{64}$/.test(hex) ? trimmed.toLowerCase() : null;
}

function canonicalWindowLabel(label: string): string {
  return label.trim().split(/\s+/).join(' ').toLowerCase();
}

function estimateBrowserCost(
  providerId: CliProviderId,
  modelId: string | null,
  uncachedInput: number | null,
  cacheRead: number | null,
  cacheWrite: number | null,
  output: number | null,
  reasoning: number | null,
): {
  estimatedCostUsd: number | null;
  estimatedCacheSavingsUsd: number | null;
  pricingVersion: string | null;
} {
  if (!modelId)
    return { estimatedCostUsd: null, estimatedCacheSavingsUsd: null, pricingVersion: null };
  const lower = modelId.trim().toLowerCase();
  if (!lower || lower.includes('free') || lower.includes('big-pickle')) {
    return { estimatedCostUsd: null, estimatedCacheSavingsUsd: null, pricingVersion: null };
  }
  const bare = lower.split('/').pop() ?? lower;
  let rates: { input: number; cacheRead: number; cacheWrite: number; output: number } | null = null;
  if (bare.startsWith('gpt-5.4-mini') || bare.startsWith('gpt-5-mini')) {
    rates = { input: 0.25, cacheRead: 0.025, cacheWrite: 0.25, output: 2.0 };
  } else if (bare.startsWith('gpt-5')) {
    rates = { input: 1.25, cacheRead: 0.125, cacheWrite: 1.25, output: 10.0 };
  } else if (bare.startsWith('gpt-4.1-mini') || bare.startsWith('gpt-4o-mini')) {
    rates = { input: 0.4, cacheRead: 0.1, cacheWrite: 0.4, output: 1.6 };
  } else if (bare.startsWith('gpt-4.1') || bare.startsWith('gpt-4o')) {
    rates = { input: 2.0, cacheRead: 0.5, cacheWrite: 2.0, output: 8.0 };
  } else if (bare.startsWith('o4-mini') || bare.startsWith('o3-mini')) {
    rates = { input: 1.1, cacheRead: 0.275, cacheWrite: 1.1, output: 4.4 };
  } else if (bare.startsWith('o3')) {
    rates = { input: 2.0, cacheRead: 0.5, cacheWrite: 2.0, output: 8.0 };
  } else if (bare === 'opus' || bare.includes('claude-opus') || bare.includes('claude-4-opus')) {
    rates = { input: 15.0, cacheRead: 1.5, cacheWrite: 18.75, output: 75.0 };
  } else if (bare === 'sonnet' || bare.includes('claude-sonnet') || bare.includes('sonnet')) {
    rates = { input: 3.0, cacheRead: 0.3, cacheWrite: 3.75, output: 15.0 };
  } else if (bare === 'haiku' || bare.includes('claude-haiku') || bare.includes('haiku')) {
    rates = { input: 0.8, cacheRead: 0.08, cacheWrite: 1.0, output: 4.0 };
  } else if (bare.includes('gemini-2.5-flash') || bare.includes('gemini-3-flash')) {
    rates = { input: 0.3, cacheRead: 0.075, cacheWrite: 0.3, output: 2.5 };
  } else if (bare.includes('gemini-2.5-pro') || bare.includes('gemini-3-pro')) {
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

function buildMbotsOverlapSet(records: UsageRecord[]): Set<string> {
  const set = new Set<string>();
  for (const r of records) {
    if (r.source === 'mbots' && r.externalSessionId && r.externalSessionId.trim() && r.accountId) {
      set.add(`${r.computerId}\0${r.providerId}\0${r.accountId}\0${r.externalSessionId}`);
    }
  }
  return set;
}

function isExcludedOverlap(r: UsageRecord, mbotsOverlapSet: Set<string>): boolean {
  if (r.source !== 'imported' || !r.externalSessionId || !r.externalSessionId.trim() || !r.accountId) {
    return false;
  }
  return mbotsOverlapSet.has(
    `${r.computerId}\0${r.providerId}\0${r.accountId}\0${r.externalSessionId}`,
  );
}

function sessionIdentity(r: UsageRecord): { key: string; inferred: boolean } {
  let kind: string;
  let val: string;
  let inferred = false;
  if (r.externalSessionId && r.externalSessionId.trim()) {
    kind = 'external';
    val = r.externalSessionId;
  } else if (r.threadId && r.threadId.trim()) {
    kind = 'thread';
    val = r.threadId;
    inferred = true;
  } else if (r.channelId && r.channelId.trim()) {
    kind = 'channel';
    val = r.channelId;
    inferred = true;
  } else if (r.automationRunId && r.automationRunId.trim()) {
    kind = 'automation';
    val = r.automationRunId;
    inferred = true;
  } else {
    kind = 'record';
    val = r.id;
    inferred = true;
  }
  return {
    key: JSON.stringify([r.source, r.computerId, r.providerId, r.accountId ?? '', kind, val]),
    inferred,
  };
}

function aggregateRecords(records: UsageRecord[]): UsageAggregateTotals {
  const sessions = new Set<string>();
  const inferredSessions = new Set<string>();
  let retryCount = 0;
  let failoverCount = 0;
  let measuredCount = 0;
  let partialCount = 0;
  let unknownCount = 0;

  let uInSum = 0;
  let uInCnt = 0;
  let cReadSum = 0;
  let cReadCnt = 0;
  let cWriteSum = 0;
  let cWriteCnt = 0;
  let outSum = 0;
  let outCnt = 0;
  let reasSum = 0;
  let reasCnt = 0;
  let totSum = 0;
  let totCnt = 0;
  let estSum = 0;
  let estCnt = 0;
  let savSum = 0;
  let savCnt = 0;
  let repSum = 0;
  let repCnt = 0;

  for (const r of records) {
    const sid = sessionIdentity(r);
    sessions.add(sid.key);
    if (sid.inferred) inferredSessions.add(sid.key);
    if (r.attemptNumber > 1 || r.attemptKind === 'schedule_retry') retryCount += 1;
    if (
      r.attemptKind === 'schedule_failover' ||
      r.attemptKind === 'chat_failover' ||
      r.attemptKind === 'delegation_failover' ||
      r.attemptKind === 'channel_failover'
    ) {
      failoverCount += 1;
    }
    if (r.usageCoverage === 'measured') measuredCount += 1;
    else if (r.usageCoverage === 'partial') partialCount += 1;
    else unknownCount += 1;

    if (r.uncachedInputTokens !== null) {
      uInSum += r.uncachedInputTokens;
      uInCnt += 1;
    }
    if (r.cacheReadTokens !== null) {
      cReadSum += r.cacheReadTokens;
      cReadCnt += 1;
    }
    if (r.cacheWriteTokens !== null) {
      cWriteSum += r.cacheWriteTokens;
      cWriteCnt += 1;
    }
    if (r.outputTokens !== null) {
      outSum += r.outputTokens;
      outCnt += 1;
    }
    if (r.reasoningTokens !== null) {
      reasSum += r.reasoningTokens;
      reasCnt += 1;
    }
    const rt = rowTotalTokens(r);
    if (rt !== null) {
      totSum += rt;
      totCnt += 1;
    }
    const est = usdToMicros(r.estimatedCostUsd);
    if (est !== null) {
      estSum += est;
      estCnt += 1;
    }
    const sav = usdToMicros(r.estimatedCacheSavingsUsd);
    if (sav !== null) {
      savSum += sav;
      savCnt += 1;
    }
    const rep = usdToMicros(r.reportedCostUsd);
    if (rep !== null) {
      repSum += rep;
      repCnt += 1;
    }
  }

  const metric = (sum: number, cnt: number): KnownMetric => {
    if (cnt <= 0) return { value: null, knownCount: 0 };
    if (sum > MAX_SAFE_BUDGET_UNITS) throw new Error('Usage total exceeds safe numeric range.');
    return { value: sum, knownCount: cnt };
  };

  return {
    attempts: records.length,
    sessions: sessions.size,
    inferredSessions: inferredSessions.size,
    retryCount,
    failoverCount,
    measuredCount,
    partialCount,
    unknownCount,
    uncachedInputTokens: metric(uInSum, uInCnt),
    cacheReadTokens: metric(cReadSum, cReadCnt),
    cacheWriteTokens: metric(cWriteSum, cWriteCnt),
    outputTokens: metric(outSum, outCnt),
    reasoningTokens: metric(reasSum, reasCnt),
    totalTokens: metric(totSum, totCnt),
    estimatedCostMicros: metric(estSum, estCnt),
    estimatedCacheSavingsMicros: metric(savSum, savCnt),
    reportedCostMicros: metric(repSum, repCnt),
  };
}

// -----------------------------------------------------------------------------
// Budget Period Resolution & Evaluation (BigInt exact math)
// -----------------------------------------------------------------------------

interface ResolvedPeriod {
  periodKey: string;
  startsAt: number;
  resetsAt: number;
  evalEndMs: number;
}

export function resolveBrowserBudgetPeriod(
  period: BudgetPeriod,
  nowMs: number,
  useUtc = false,
): ResolvedPeriod {
  const { y, m0, d } = dateParts(nowMs, useUtc);
  const evalEndMs = nowMs + 1;
  if (period === 'day') {
    const startsAt = localDayStartMs(y, m0, d, useUtc);
    const next = addCalendarDays(y, m0, d, 1, useUtc);
    const resetsAt = localDayStartMs(next.y, next.m0, next.d, useUtc);
    return {
      periodKey: `day:${formatDayKey(y, m0, d)}`,
      startsAt,
      resetsAt,
      evalEndMs: Math.min(evalEndMs, resetsAt),
    };
  }
  const startsAt = localDayStartMs(y, m0, 1, useUtc);
  const nextY = m0 === 11 ? y + 1 : y;
  const nextM0 = m0 === 11 ? 0 : m0 + 1;
  const resetsAt = localDayStartMs(nextY, nextM0, 1, useUtc);
  return {
    periodKey: `month:${String(y).padStart(4, '0')}-${String(m0 + 1).padStart(2, '0')}`,
    startsAt,
    resetsAt,
    evalEndMs: Math.min(evalEndMs, resetsAt),
  };
}

function budgetQualifies(
  usedUnits: number | null,
  knownCount: number,
  limitUnits: number,
  warningPercent: number,
): boolean {
  if (knownCount <= 0 || usedUnits === null || usedUnits < 0) return false;
  return BigInt(usedUnits) * 100n >= BigInt(limitUnits) * BigInt(warningPercent);
}

function computeBudgetUsage(
  records: UsageRecord[],
  overlapSet: Set<string>,
  budget: StoredUsageBudget,
  period: ResolvedPeriod,
): { usedUnits: number | null; knownCount: number; partialCount: number; recordCount: number } {
  let sum = 0;
  let knownCount = 0;
  let partialCount = 0;
  let recordCount = 0;
  for (const r of records) {
    if (r.startedAt < period.startsAt || r.startedAt >= period.evalEndMs) continue;
    if (isExcludedOverlap(r, overlapSet)) continue;
    if (budget.sourceMode === 'mbots' && r.source !== 'mbots') continue;
    if (budget.scopeKind === 'provider' && r.providerId !== budget.scopeId) continue;
    if (budget.scopeKind === 'account' && r.accountId !== budget.scopeId) continue;
    if (budget.scopeKind === 'bot' && r.minionId !== budget.scopeId) continue;
    recordCount += 1;
    let val: number | null = null;
    if (budget.metric === 'tokens') val = rowTotalTokens(r);
    else if (budget.metric === 'estimated_usd') val = usdToMicros(r.estimatedCostUsd);
    else if (budget.metric === 'reported_usd') val = usdToMicros(r.reportedCostUsd);
    if (val !== null) {
      sum += val;
      if (budget.metric === 'tokens' && r.usageCoverage === 'partial') {
        partialCount += 1;
      } else {
        knownCount += 1;
      }
    }
  }
  if (knownCount + partialCount <= 0) {
    return { usedUnits: null, knownCount: 0, partialCount: 0, recordCount };
  }
  if (sum > MAX_SAFE_BUDGET_UNITS) throw new Error('Budget total exceeds safe numeric range.');
  return { usedUnits: sum, knownCount, partialCount, recordCount };
}

function resolveBudgetLabel(
  runtime: BrowserRuntime,
  budget: StoredUsageBudget,
  liveAccountsById: Map<string, string>,
  records: UsageRecord[],
): { label: string; targetAvailable: boolean } {
  if (budget.scopeKind === 'workspace') {
    return { label: 'All workspace usage', targetAvailable: true };
  }
  if (budget.scopeKind === 'provider') {
    return { label: providerDisplayLabel(budget.scopeId), targetAvailable: true };
  }
  if (budget.scopeKind === 'account') {
    const live = liveAccountsById.get(budget.scopeId);
    if (live) return { label: live, targetAvailable: true };
    const snap = records.find((r) => r.accountId === budget.scopeId)?.accountNameSnapshot;
    return {
      label: snap ? `${snap} (Unavailable)` : 'Removed account (Unavailable)',
      targetAvailable: false,
    };
  }
  const db = runtime.readBrowserDb();
  const bot = db.minions.find((m) => m.id === budget.scopeId);
  if (bot) return { label: bot.name, targetAvailable: true };
  const snap = records.find((r) => r.minionId === budget.scopeId)?.minionNameSnapshot;
  return {
    label: snap ? `${snap} (Unavailable)` : 'Archived bot (Unavailable)',
    targetAvailable: false,
  };
}

function evaluateBrowserBudgetsInState(
  runtime: BrowserRuntime,
  state: Required<BrowserUsageState>,
  liveAccountsById: Map<string, string>,
  nowMs: number,
  useUtc = false,
): boolean {
  if (state.budgets.length === 0) return false;
  const overlapSet = buildMbotsOverlapSet(state.records);
  let mutated = false;
  for (const b of state.budgets) {
    const period = resolveBrowserBudgetPeriod(b.period, nowMs, useUtc);
    const { targetAvailable } = resolveBudgetLabel(runtime, b, liveAccountsById, state.records);
    const { usedUnits, knownCount, partialCount } = computeBudgetUsage(
      state.records,
      overlapSet,
      b,
      period,
    );
    const qualifies =
      b.enabled &&
      targetAvailable &&
      budgetQualifies(usedUnits, knownCount + partialCount, b.limitUnits, b.warningPercent);
    const existing = state.budgetAlerts.find(
      (a) => a.budgetId === b.id && a.periodKey === period.periodKey,
    );
    if (qualifies) {
      if (!existing) {
        state.budgetAlerts.unshift({
          id: `uba-${runtime.randomHexId()}`,
          budgetId: b.id,
          periodKey: period.periodKey,
          triggeredAt: nowMs,
          acknowledgedAt: null,
        });
        mutated = true;
      }
    } else if (existing && existing.acknowledgedAt === null) {
      existing.acknowledgedAt = nowMs;
      mutated = true;
    }
  }
  return mutated;
}

function buildBudgetProgress(
  runtime: BrowserRuntime,
  state: Required<BrowserUsageState>,
  overlapSet: Set<string>,
  liveAccountsById: Map<string, string>,
  b: StoredUsageBudget,
  nowMs: number,
  useUtc = false,
): BudgetProgress {
  const period = resolveBrowserBudgetPeriod(b.period, nowMs, useUtc);
  const { label, targetAvailable } = resolveBudgetLabel(runtime, b, liveAccountsById, state.records);
  const { usedUnits, knownCount, partialCount, recordCount } = computeBudgetUsage(
    state.records,
    overlapSet,
    b,
    period,
  );
  const marker = state.budgetAlerts.find(
    (a) => a.budgetId === b.id && a.periodKey === period.periodKey,
  );
  const activeAlertId = marker && marker.acknowledgedAt === null ? marker.id : null;
  const alertDismissed = Boolean(marker && marker.acknowledgedAt !== null);
  const remainingUnits =
    usedUnits === null ? null : Math.max(0, b.limitUnits - usedUnits);
  const overageUnits = usedUnits === null ? 0 : Math.max(0, usedUnits - b.limitUnits);

  const hasMeasuredOrPartial = knownCount + partialCount > 0;
  let status: BudgetStatus;
  if (!b.enabled) status = 'disabled';
  else if (!targetAvailable) status = 'unavailable';
  else if (!hasMeasuredOrPartial) status = 'unknown';
  else if ((usedUnits ?? 0) >= b.limitUnits) status = 'exceeded';
  else if (budgetQualifies(usedUnits, knownCount + partialCount, b.limitUnits, b.warningPercent))
    status = 'warning';
  else status = 'ok';

  return {
    id: b.id,
    scopeKind: b.scopeKind,
    scopeId: b.scopeId,
    label,
    targetAvailable,
    sourceMode: b.sourceMode,
    metric: b.metric,
    period: b.period,
    limitUnits: b.limitUnits,
    warningPercent: b.warningPercent,
    enabled: b.enabled,
    periodKey: period.periodKey,
    startsAt: period.startsAt,
    resetsAt: period.resetsAt,
    usedUnits,
    remainingUnits,
    overageUnits,
    knownCount,
    partialCount,
    recordCount,
    status,
    activeAlertId,
    alertDismissed,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

async function getLiveAccountsMap(
  runtime: BrowserRuntime,
): Promise<{
  byId: Map<string, string>;
  byCompAndId: Map<string, { computerId: string; id: string; providerId: CliProviderId; name: string }>;
}> {
  const localAccounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  const db = runtime.readBrowserDb();
  const byId = new Map<string, string>();
  const byCompAndId = new Map<
    string,
    { computerId: string; id: string; providerId: CliProviderId; name: string }
  >();
  for (const a of localAccounts) {
    byId.set(a.id, a.name);
    byCompAndId.set(`${a.computerId}\0${a.id}`, {
      computerId: a.computerId,
      id: a.id,
      providerId: a.providerId,
      name: a.name,
    });
  }
  // Include any additional multi-computer accounts seeded in browserDb.providerAccounts for test fixtures.
  for (const extra of db.providerAccounts ?? []) {
    if (!byId.has(extra.id)) byId.set(extra.id, extra.name);
    const key = `${extra.computerId}\0${extra.id}`;
    if (!byCompAndId.has(key)) {
      byCompAndId.set(key, {
        computerId: extra.computerId,
        id: extra.id,
        providerId: extra.providerId,
        name: extra.name,
      });
    }
  }
  // Include synced B.17 remote computer accounts from preview storage.
  try {
    const raw = window.localStorage.getItem('mbots-v2-computers-preview-v1');
    if (raw) {
      const parsed = JSON.parse(raw) as {
        remoteAccounts?: Array<{
          computerId?: string;
          accountId?: string;
          providerId?: CliProviderId;
          name?: string;
        }>;
      };
      for (const rem of parsed.remoteAccounts ?? []) {
        if (!rem.computerId || !rem.accountId || !rem.providerId || !rem.name) continue;
        if (!byId.has(rem.accountId)) byId.set(rem.accountId, rem.name);
        const key = `${rem.computerId}\0${rem.accountId}`;
        if (!byCompAndId.has(key)) {
          byCompAndId.set(key, {
            computerId: rem.computerId,
            id: rem.accountId,
            providerId: rem.providerId,
            name: rem.name,
          });
        }
      }
    }
  } catch {
    // ignore storage read error
  }
  return { byId, byCompAndId };
}

// -----------------------------------------------------------------------------
// Attempt Recording (B.06 + B.07 evaluation hook, no 500-row silent trim)
// -----------------------------------------------------------------------------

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
  selectionMode?: 'fixed' | 'auto' | null;
  selectionReason?: string | null;
  fallbackState?: 'used_backup' | 'used_auto_fallback' | 'blocked_after_action' | null;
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
    externalSessionId:
      input.externalSessionId ?? `${input.providerId}-mbots-${runtime.randomHexId()}`,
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
    durationMs: completedAt !== null ? Math.max(0, completedAt - startedAt) : null,
    createdAt: now,
    selectionMode: input.selectionMode ?? null,
    selectionReason: input.selectionReason ?? null,
    fallbackState: input.fallbackState ?? null,
  };

  state.records = [rec, ...state.records];
  // Evaluate active budgets synchronously with available account snapshot names.
  const quickAccounts = new Map<string, string>();
  for (const extra of runtime.readBrowserDb().providerAccounts ?? []) {
    quickAccounts.set(extra.id, extra.name);
  }
  for (const prov of ['codex', 'claude', 'opencode', 'antigravity']) {
    if (!quickAccounts.has(`sys-${prov}`)) {
      quickAccounts.set(`sys-${prov}`, `${providerDisplayLabel(prov)} (System)`);
    }
  }
  if (input.accountId) quickAccounts.set(input.accountId, input.accountName);
  evaluateBrowserBudgetsInState(runtime, state, quickAccounts, now);
  saveUsageState(runtime, state);
  emitBrowserUsageChanged();
  return rec;
}

// -----------------------------------------------------------------------------
// Legacy B.06 Overview + History Consent / Import / Removal / Quota
// -----------------------------------------------------------------------------

function summarizeBucket(records: UsageRecord[]): UsageBucketTotals {
  const agg = aggregateRecords(records);
  const microsToUsd = (m: KnownMetric): number | null =>
    m.knownCount > 0 && m.value !== null ? Math.round(m.value) / 1_000_000 : null;
  return {
    recordCount: agg.attempts,
    sessionCount: agg.sessions,
    retryCount: agg.retryCount,
    failoverCount: agg.failoverCount,
    measuredCount: agg.measuredCount,
    partialCount: agg.partialCount,
    unknownCount: agg.unknownCount,
    uncachedInputTokens: agg.uncachedInputTokens.value ?? 0,
    cacheReadTokens: agg.cacheReadTokens.value ?? 0,
    cacheWriteTokens: agg.cacheWriteTokens.value ?? 0,
    outputTokens: agg.outputTokens.value ?? 0,
    reasoningTokens: agg.reasoningTokens.value ?? 0,
    estimatedCostUsd: microsToUsd(agg.estimatedCostMicros),
    estimatedCacheSavingsUsd: microsToUsd(agg.estimatedCacheSavingsMicros),
    reportedCostUsd: microsToUsd(agg.reportedCostMicros),
    estimatedCostCount: agg.estimatedCostMicros.knownCount,
    reportedCostCount: agg.reportedCostMicros.knownCount,
  };
}

async function buildAccessRows(
  runtime: BrowserRuntime,
  computerId: string,
  state: Required<BrowserUsageState>,
): Promise<ProviderHistoryAccess[]> {
  const accounts = await browserDetectProviderAccounts(runtime, computerId);
  return accounts.map((acct) => {
    const c = state.consentByAccountId[acct.id];
    const importedRecordCount = state.records.filter(
      (r) =>
        r.source === 'imported' && r.computerId === acct.computerId && r.accountId === acct.id,
    ).length;
    const mbotsRecordCount = state.records.filter(
      (r) => r.source === 'mbots' && r.computerId === acct.computerId && r.accountId === acct.id,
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
  const overlapSet = buildMbotsOverlapSet(state.records);
  const activeAccountIds = new Set(accessRows.map((a) => a.accountId));
  const scoped = state.records.filter(
    (r) =>
      r.computerId === computerId &&
      (!accountId || r.accountId === accountId) &&
      !isExcludedOverlap(r, overlapSet),
  );
  const mbots = scoped.filter((r) => r.source === 'mbots');
  const imported = scoped.filter((r) => r.source === 'imported');
  const filtered = sourceFilter ? scoped.filter((r) => r.source === sourceFilter) : scoped;
  const quotaSnapshots: ProviderQuotaSnapshot[] = [];
  for (const list of Object.values(state.quotaByAccountId)) {
    for (const snap of list) {
      if (snap.computerId === computerId && activeAccountIds.has(snap.accountId)) {
        quotaSnapshots.push(snap);
      }
    }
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
  const accounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  if (!accounts.some((a) => a.id === accountId)) {
    throw new Error('AI provider account was not found.');
  }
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
  emitBrowserUsageChanged();
  const rows = await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state);
  return rows.find((r) => r.accountId === accountId)!;
}

export async function browserImportProviderHistory(
  runtime: BrowserRuntime,
  accountId: string,
): Promise<HistoryImportResult> {
  const { byId } = await getLiveAccountsMap(runtime);
  const preState = getUsageState(runtime);
  const preRows = await buildAccessRows(runtime, LOCAL_COMPUTER_ID, preState);
  const account = preRows.find((r) => r.accountId === accountId);
  if (!account) throw new Error('AI provider account was not found.');
  if (!account.enabled) {
    throw new Error('Turn on outside history access for this account before importing.');
  }

  // Re-read latest state after awaited work and revalidate authoritative consent (H1).
  const state = getUsageState(runtime);
  const liveConsent = state.consentByAccountId[accountId];
  if (!liveConsent?.enabled) {
    throw new Error('Turn on outside history access for this account before importing.');
  }
  const now = Date.now();
  if (account.providerId === 'antigravity') {
    const note =
      'Antigravity does not expose a local per-turn token history store. M Bots still records its own Antigravity turns locally and can refresh quota when signed in.';
    state.consentByAccountId[accountId] = {
      ...liveConsent,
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
      skippedUndatedCount: 0,
      scannedFiles: 0,
      access: updated,
    };
  }

  const mbotsSessions = new Set(
    state.records
      .filter(
        (r) =>
          r.source === 'mbots' &&
          r.computerId === LOCAL_COMPUTER_ID &&
          r.accountId === accountId &&
          r.externalSessionId,
      )
      .map((r) => r.externalSessionId!),
  );
  const existingDedupKeys = new Set(
    state.records
      .filter((r) => r.source === 'imported' && r.dedupKey)
      .map((r) => r.dedupKey!),
  );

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
      reportedCostUsd:
        account.providerId === 'opencode' ? 0 : account.providerId === 'claude' ? 0.0128 : null,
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
      reportedCostUsd:
        account.providerId === 'opencode' ? 0 : account.providerId === 'claude' ? 0.0059 : null,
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
    const existingQuotas = state.quotaByAccountId[accountId] ?? [];
    const existingLocal = existingQuotas.filter((q) => q.computerId === LOCAL_COMPUTER_ID);
    const otherComputers = existingQuotas.filter((q) => q.computerId !== LOCAL_COMPUTER_ID);
    const maxExistingTs = existingLocal
      .filter((q) => q.status === 'available')
      .reduce((m, q) => Math.max(m, q.capturedAt), -1);
    if (now >= maxExistingTs) {
      // Preserve snapshots belonging to other computers; default simulated accounts to unverified (M4).
      state.quotaByAccountId[accountId] = [
        ...otherComputers,
        {
          id: `qta-${runtime.randomHexId()}`,
          computerId: LOCAL_COMPUTER_ID,
          accountId,
          providerId: 'codex',
          vendorAccountFingerprint: null,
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
          vendorAccountFingerprint: null,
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
  }

  const note = `Imported ${added} · skipped ${skippedOverlap} already in M Bots · skipped ${skippedDuplicate} duplicate${skippedDuplicate === 1 ? '' : 's'}.`;
  state.consentByAccountId[accountId] = {
    ...liveConsent,
    lastImportAt: now,
    lastImportStatus: 'ok',
    lastImportNote: note,
    lastAddedCount: added,
    lastSkippedDuplicateCount: skippedDuplicate,
    lastSkippedOverlapCount: skippedOverlap,
    updatedAt: now,
  };
  if (added > 0) {
    evaluateBrowserBudgetsInState(runtime, state, byId, now);
  }
  saveUsageState(runtime, state);
  if (added > 0) emitBrowserUsageChanged();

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
    skippedUndatedCount: 0,
    scannedFiles: outsideFixtures.length + overlapCandidates.length,
    access: updated,
  };
}

export async function browserRemoveImportedProviderHistory(
  runtime: BrowserRuntime,
  accountId: string,
): Promise<RemoveImportedResult> {
  const { byId } = await getLiveAccountsMap(runtime);
  const state = getUsageState(runtime);
  const before = state.records.length;
  state.records = state.records.filter(
    (r) =>
      !(r.source === 'imported' && r.computerId === LOCAL_COMPUTER_ID && r.accountId === accountId),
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
  if (removedCount > 0) {
    evaluateBrowserBudgetsInState(runtime, state, byId, now);
  }
  saveUsageState(runtime, state);
  if (removedCount > 0) emitBrowserUsageChanged();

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
  const accounts = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) throw new Error('AI provider account was not found.');
  const state = getUsageState(runtime);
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
            vendorAccountFingerprint: null,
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
            vendorAccountFingerprint: null,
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

  // Replace only this computer's snapshots for accountId, preserving other computers (M4).
  const preservedRemote = (state.quotaByAccountId[accountId] ?? []).filter(
    (s) => s.computerId !== LOCAL_COMPUTER_ID,
  );
  state.quotaByAccountId[accountId] = [...preservedRemote, ...snaps];
  saveUsageState(runtime, state);
  emitBrowserUsageChanged();
  return snaps;
}

// -----------------------------------------------------------------------------
// B.07 Browser Dashboard Query, Quota Collapse & Budget CRUD Parity
// -----------------------------------------------------------------------------

interface NormalizedBrowserFilters {
  providerIds: Set<string>;
  accountIds: Set<string>;
  accountIncludeNull: boolean;
  modelIds: Set<string>;
  modelIncludeNull: boolean;
  minionIds: Set<string>;
  minionIncludeNull: boolean;
  computerIds: Set<string>;
  sources: Set<string>;
}

function validateBrowserFilters(raw: DashboardFilters): NormalizedBrowserFilters {
  const checkNonNull = (arr: string[], label: string, allowed?: Set<string>): Set<string> => {
    const out = new Set<string>();
    for (const item of arr ?? []) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (!trimmed || trimmed.length > 160) throw new Error(`Invalid ${label} filter value.`);
      if (allowed && !allowed.has(trimmed)) throw new Error(`Unsupported ${label} filter value.`);
      out.add(trimmed);
      if (out.size > MAX_FILTER_ITEMS) {
        throw new Error(`At most ${MAX_FILTER_ITEMS} unique ${label} filters can be selected.`);
      }
    }
    return out;
  };
  const checkNullable = (
    arr: Array<string | null>,
    label: string,
  ): { values: Set<string>; includeNull: boolean } => {
    const values = new Set<string>();
    let includeNull = false;
    for (const item of arr ?? []) {
      if (item === null) {
        includeNull = true;
      } else {
        const trimmed = typeof item === 'string' ? item.trim() : '';
        if (!trimmed || trimmed.length > 160) throw new Error(`Invalid ${label} filter value.`);
        values.add(trimmed);
      }
      if (values.size + (includeNull ? 1 : 0) > MAX_FILTER_ITEMS) {
        throw new Error(`At most ${MAX_FILTER_ITEMS} unique ${label} filters can be selected.`);
      }
    }
    return { values, includeNull };
  };

  const providerIds = checkNonNull(raw.providerIds ?? [], 'provider', VALID_PROVIDERS);
  const accts = checkNullable(raw.accountIds ?? [], 'account');
  const models = checkNullable(raw.modelIds ?? [], 'model');
  const bots = checkNullable(raw.minionIds ?? [], 'bot');
  const computerIds = checkNonNull(raw.computerIds ?? [], 'computer');
  const sources = checkNonNull(raw.sources ?? [], 'source', VALID_SOURCES);

  return {
    providerIds,
    accountIds: accts.values,
    accountIncludeNull: accts.includeNull,
    modelIds: models.values,
    modelIncludeNull: models.includeNull,
    minionIds: bots.values,
    minionIncludeNull: bots.includeNull,
    computerIds,
    sources,
  };
}

function matchesBrowserFilters(
  r: UsageRecord,
  f: NormalizedBrowserFilters,
  includeSource = true,
): boolean {
  if (f.providerIds.size > 0 && !f.providerIds.has(r.providerId)) return false;
  if (f.accountIds.size > 0 || f.accountIncludeNull) {
    const ok = r.accountId === null ? f.accountIncludeNull : f.accountIds.has(r.accountId);
    if (!ok) return false;
  }
  if (f.modelIds.size > 0 || f.modelIncludeNull) {
    const modelEmpty = !r.modelId || !r.modelId.trim();
    const ok = modelEmpty ? f.modelIncludeNull : f.modelIds.has(r.modelId!);
    if (!ok) return false;
  }
  if (f.minionIds.size > 0 || f.minionIncludeNull) {
    const ok = r.minionId === null ? f.minionIncludeNull : f.minionIds.has(r.minionId);
    if (!ok) return false;
  }
  if (f.computerIds.size > 0 && !f.computerIds.has(r.computerId)) return false;
  if (includeSource && f.sources.size > 0 && !f.sources.has(r.source)) return false;
  return true;
}

function pageFacetOptions(all: UsageFacetOption[], offset: number): UsageFacetList {
  const slice = all.slice(offset, offset + FACET_PAGE_SIZE + 1);
  return {
    options: slice.slice(0, FACET_PAGE_SIZE),
    hasMore: slice.length > FACET_PAGE_SIZE,
    totalOptions: all.length,
  };
}

function collapseBrowserQuotas(
  state: Required<BrowserUsageState>,
  accountsByCompAndId: Map<
    string,
    { computerId: string; id: string; providerId: CliProviderId; name: string }
  >,
  f: NormalizedBrowserFilters,
  nowMs: number,
): CollapsedQuotaLimit[] {
  const acctMatches = (comp: string, aid: string, prov: string): boolean => {
    if (f.providerIds.size > 0 && !f.providerIds.has(prov)) return false;
    if (f.accountIds.size > 0 || f.accountIncludeNull) {
      if (f.accountIds.size === 0 || !f.accountIds.has(aid)) return false;
    }
    if (f.computerIds.size > 0 && !f.computerIds.has(comp)) return false;
    return true;
  };

  const allSnaps: ProviderQuotaSnapshot[] = [];
  for (const list of Object.values(state.quotaByAccountId)) {
    for (const s of list) {
      if (acctMatches(s.computerId, s.accountId, s.providerId)) {
        allSnaps.push(s);
      }
    }
  }
  allSnaps.sort((a, b) => b.capturedAt - a.capturedAt || b.id.localeCompare(a.id));

  const accountsWithSnaps = new Set<string>();
  const groups = new Map<
    string,
    {
      providerId: CliProviderId;
      verified: boolean;
      members: Map<string, QuotaMemberRef>;
      windows: Map<string, ProviderQuotaSnapshot>;
    }
  >();

  for (const s of allSnaps) {
    accountsWithSnaps.add(`${s.computerId}\0${s.accountId}`);
    const fp = isValidVendorFingerprint(s.vendorAccountFingerprint);
    const gKey = fp
      ? `fp\0${s.providerId}\0${fp}`
      : `ac\0${s.providerId}\0${s.computerId}\0${s.accountId}`;
    let g = groups.get(gKey);
    if (!g) {
      g = {
        providerId: s.providerId,
        verified: Boolean(fp),
        members: new Map(),
        windows: new Map(),
      };
      groups.set(gKey, g);
    }
    const acctMeta = accountsByCompAndId.get(`${s.computerId}\0${s.accountId}`);
    g.members.set(`${s.computerId}\0${s.accountId}`, {
      computerId: s.computerId,
      computerLabel: computerDisplayLabel(s.computerId),
      accountId: s.accountId,
      accountName: acctMeta?.name ?? s.accountId,
    });
    const wKey = canonicalWindowLabel(s.windowLabel);
    const prev = g.windows.get(wKey);
    if (
      !prev ||
      s.capturedAt > prev.capturedAt ||
      (s.capturedAt === prev.capturedAt && s.id > prev.id)
    ) {
      g.windows.set(wKey, s);
    }
  }

  const out: CollapsedQuotaLimit[] = [];
  let seq = 0;
  for (const g of groups.values()) {
    const members = Array.from(g.members.values()).sort(
      (a, b) =>
        a.computerId.localeCompare(b.computerId) || a.accountName.localeCompare(b.accountName),
    );
    for (const win of g.windows.values()) {
      seq += 1;
      let status: CollapsedQuotaLimit['status'] = win.status;
      let usedPercent: number | null = win.usedPercent;
      let remainingPercent: number | null = null;
      let note = win.note;

      if (win.status === 'error') {
        usedPercent = null;
        remainingPercent = null;
        note = win.note ?? 'Could not check remaining quota.';
      } else if (win.status !== 'available') {
        status = 'unknown';
        usedPercent = null;
        remainingPercent = null;
        note = win.note ?? 'Remaining quota is currently unknown.';
      } else if (
        usedPercent === null ||
        !Number.isFinite(usedPercent) ||
        usedPercent < 0 ||
        usedPercent > 100
      ) {
        status = 'unknown';
        usedPercent = null;
        remainingPercent = null;
        note = 'Provider returned an unreadable usage percentage.';
      } else if (win.resetsAt !== null && win.resetsAt <= nowMs) {
        status = 'expired';
        remainingPercent = null;
        note = 'Limit window reset has elapsed — refresh quota to check current allowance.';
      } else {
        remainingPercent = Math.max(0, Math.min(100, Math.round((100 - usedPercent) * 100) / 100));
      }

      out.push({
        id: `lim-${seq}-${win.id}`,
        providerId: g.providerId,
        sharedVerified: g.verified,
        planLabel: win.planLabel,
        windowLabel: win.windowLabel.trim().replace(/\s+/g, ' '),
        status,
        usedPercent,
        remainingPercent,
        resetsAt: win.resetsAt,
        capturedAt: win.capturedAt > 0 ? win.capturedAt : null,
        note,
        members,
      });
    }
  }

  for (const acct of accountsByCompAndId.values()) {
    if (!acctMatches(acct.computerId, acct.id, acct.providerId)) continue;
    if (accountsWithSnaps.has(`${acct.computerId}\0${acct.id}`)) continue;
    seq += 1;
    const note =
      acct.providerId === 'codex'
        ? 'No limit snapshot recorded yet. Check quota or run a turn.'
        : acct.providerId === 'antigravity'
          ? 'No quota check recorded yet. Select Check quota when signed in.'
          : `${providerDisplayLabel(acct.providerId)} does not report remaining subscription limits locally.`;
    out.push({
      id: `lim-empty-${seq}-${acct.computerId}-${acct.id}`,
      providerId: acct.providerId,
      sharedVerified: false,
      planLabel: null,
      windowLabel: 'Subscription limits',
      status: 'unknown',
      usedPercent: null,
      remainingPercent: null,
      resetsAt: null,
      capturedAt: null,
      note,
      members: [
        {
          computerId: acct.computerId,
          computerLabel: computerDisplayLabel(acct.computerId),
          accountId: acct.id,
          accountName: acct.name,
        },
      ],
    });
  }

  return out.sort(
    (a, b) =>
      providerSortRank(a.providerId) - providerSortRank(b.providerId) ||
      Number(b.sharedVerified) - Number(a.sharedVerified) ||
      a.windowLabel.localeCompare(b.windowLabel) ||
      a.id.localeCompare(b.id),
  );
}

export async function browserGetUsageDashboard(
  runtime: BrowserRuntime,
  query: DashboardQuery,
  options: { nowMs?: number; useUtc?: boolean } = {},
): Promise<UsageDashboard> {
  const nowMs = options.nowMs ?? Date.now();
  const useUtc = options.useUtc ?? false;

  if (!VALID_RANGES.has(query.range)) throw new Error('Unsupported usage date range.');
  const maxEnd = nowMs + 1;
  const endMs = query.asOfMs ?? maxEnd;
  if (!Number.isSafeInteger(endMs) || endMs <= 0 || endMs > maxEnd) {
    throw new Error('Usage window anchor is out of range.');
  }

  const groupBy = query.groupBy ?? 'model';
  if (!VALID_GROUP_BY.has(groupBy)) throw new Error('Unsupported breakdown grouping.');
  const groupOffset = query.groupOffset ?? 0;
  if (!Number.isInteger(groupOffset) || groupOffset < 0 || groupOffset > 100_000) {
    throw new Error('Breakdown offset is out of range.');
  }
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new Error('Page size must be between 1 and 100.');
  }
  if (query.cursor) {
    if (
      typeof query.cursor.id !== 'string' ||
      !query.cursor.id.trim() ||
      query.cursor.id.length > 120 ||
      !Number.isSafeInteger(query.cursor.startedAt) ||
      query.cursor.startedAt < 0
    ) {
      throw new Error('Invalid pagination cursor.');
    }
  }
  if (query.facetPage) {
    if (!VALID_FACET_FIELDS.has(query.facetPage.field)) {
      throw new Error('Unsupported filter field.');
    }
    const fOff = query.facetPage.offset ?? 0;
    if (!Number.isInteger(fOff) || fOff < 0 || fOff > 100_000) {
      throw new Error('Filter page offset is out of range.');
    }
    if (query.facetPage.search && query.facetPage.search.length > 120) {
      throw new Error('Filter search query is too long.');
    }
  }
  const filters = validateBrowserFilters(query.filters ?? ({} as DashboardFilters));

  // Resolve day buckets using local (or UTC test) calendar boundaries.
  const endParts = dateParts(endMs - 1, useUtc);
  const allDays: Array<{
    dayKey: string;
    label: string;
    startsAt: number;
    endsAt: number;
    isPartial: boolean;
  }> = [];
  let windowStartMs: number;

  if (query.range === '24h') {
    windowStartMs = endMs - 86_400_000;
    let cur = dateParts(windowStartMs, useUtc);
    const endKey = formatDayKey(endParts.y, endParts.m0, endParts.d);
    while (formatDayKey(cur.y, cur.m0, cur.d) <= endKey) {
      const dayLo = localDayStartMs(cur.y, cur.m0, cur.d, useUtc);
      const next = addCalendarDays(cur.y, cur.m0, cur.d, 1, useUtc);
      const dayHi = localDayStartMs(next.y, next.m0, next.d, useUtc);
      const lo = Math.max(dayLo, windowStartMs);
      const hi = Math.min(dayHi, endMs);
      if (lo < hi) {
        allDays.push({
          dayKey: formatDayKey(cur.y, cur.m0, cur.d),
          label: formatDayLabel(cur.m0, cur.d),
          startsAt: lo,
          endsAt: hi,
          isPartial: lo > dayLo || hi < dayHi,
        });
      }
      cur = next;
    }
  } else {
    const nDays = query.range === '7d' ? 7 : query.range === '30d' ? 30 : 90;
    let cur = addCalendarDays(endParts.y, endParts.m0, endParts.d, -(nDays - 1), useUtc);
    const endKey = formatDayKey(endParts.y, endParts.m0, endParts.d);
    while (formatDayKey(cur.y, cur.m0, cur.d) <= endKey) {
      const dayLo = localDayStartMs(cur.y, cur.m0, cur.d, useUtc);
      const next = addCalendarDays(cur.y, cur.m0, cur.d, 1, useUtc);
      const dayHi = localDayStartMs(next.y, next.m0, next.d, useUtc);
      const hi = Math.min(dayHi, endMs);
      if (dayLo < hi) {
        allDays.push({
          dayKey: formatDayKey(cur.y, cur.m0, cur.d),
          label: formatDayLabel(cur.m0, cur.d),
          startsAt: dayLo,
          endsAt: hi,
          isPartial: hi < dayHi,
        });
      }
      cur = next;
    }
    windowStartMs = allDays[0]?.startsAt ?? endMs;
  }

  let activeDay: string | null = null;
  if (query.day && query.day.trim()) {
    const dk = query.day.trim();
    if (!allDays.some((d) => d.dayKey === dk)) {
      throw new Error('Selected day is outside the active date range.');
    }
    activeDay = dk;
  }
  const selectedDays = activeDay ? allDays.filter((d) => d.dayKey === activeDay) : allDays;
  const firstSelected = selectedDays[0];
  const lastSelected = selectedDays[selectedDays.length - 1];
  const effStart = activeDay && firstSelected ? firstSelected.startsAt : windowStartMs;
  const effEnd = activeDay && lastSelected ? lastSelected.endsAt : endMs;

  const { byCompAndId } = await getLiveAccountsMap(runtime);
  const state = getUsageState(runtime);
  const accessRows = await buildAccessRows(runtime, LOCAL_COMPUTER_ID, state);
  const db = runtime.readBrowserDb();
  const liveBots = new Map(db.minions.map((m) => [m.id, m.name]));
  const overlapSet = buildMbotsOverlapSet(state.records);

  const inRangeEffective = state.records.filter(
    (r) => r.startedAt >= effStart && r.startedAt < effEnd && !isExcludedOverlap(r, overlapSet),
  );
  const excludedOverlapCount = state.records.filter(
    (r) =>
      r.startedAt >= effStart &&
      r.startedAt < effEnd &&
      isExcludedOverlap(r, overlapSet) &&
      matchesBrowserFilters(r, filters, true),
  ).length;
  const filtered = inRangeEffective.filter((r) => matchesBrowserFilters(r, filters, true));

  const totals = aggregateRecords(filtered);
  const bySource: SourceSplitTotals = {
    mbots: aggregateRecords(filtered.filter((r) => r.source === 'mbots')),
    imported: aggregateRecords(filtered.filter((r) => r.source === 'imported')),
  };

  const days: UsageDayPoint[] = selectedDays.map((d) => ({
    ...d,
    totals: aggregateRecords(
      filtered.filter((r) => r.startedAt >= d.startsAt && r.startedAt < d.endsAt),
    ),
  }));

  const providerSeries: UsageProviderSeries[] = [];
  for (const providerId of SUPPORTED_PROVIDER_ORDER) {
    const provRows = filtered.filter((r) => r.providerId === providerId);
    if (provRows.length === 0) continue;
    providerSeries.push({
      providerId,
      totals: aggregateRecords(provRows),
      days: selectedDays.map((d) => ({
        ...d,
        totals: aggregateRecords(
          provRows.filter((r) => r.startedAt >= d.startsAt && r.startedAt < d.endsAt),
        ),
      })),
    });
  }

  // Breakdowns
  let allGroups: UsageBreakdownRow[] = [];
  if (groupBy === 'day') {
    allGroups = days
      .filter((d) => d.totals.attempts > 0)
      .map((d) => ({
        key: d.dayKey,
        filterValue: d.dayKey,
        label: d.label,
        secondaryLabel: d.isPartial ? 'Partial day' : null,
        providerId: null,
        isUnknown: false,
        isUnavailable: false,
        totals: d.totals,
      }));
  } else if (groupBy === 'model') {
    const map = new Map<string, { prov: CliProviderId; model: string | null; rows: UsageRecord[] }>();
    for (const r of filtered) {
      const m = r.modelId && r.modelId.trim() ? r.modelId : null;
      const k = `${r.providerId}:${m ?? '__unknown__'}`;
      const e = map.get(k) ?? { prov: r.providerId, model: m, rows: [] };
      e.rows.push(r);
      map.set(k, e);
    }
    allGroups = Array.from(map.entries())
      .map(([key, e]) => ({
        key,
        filterValue: e.model,
        label: e.model ?? 'Unknown model',
        secondaryLabel: providerDisplayLabel(e.prov),
        providerId: e.prov,
        isUnknown: e.model === null,
        isUnavailable: false,
        totals: aggregateRecords(e.rows),
      }))
      .sort((a, b) => b.totals.attempts - a.totals.attempts || a.key.localeCompare(b.key));
  } else if (groupBy === 'bot') {
    const map = new Map<
      string,
      { id: string | null; snap: string | null; snapTs: number; snapId: string; rows: UsageRecord[] }
    >();
    for (const r of filtered) {
      const k = r.minionId ?? '__unknown_bot__';
      const e = map.get(k) ?? {
        id: r.minionId,
        snap: null,
        snapTs: -1,
        snapId: '',
        rows: [],
      };
      if (
        r.minionNameSnapshot &&
        r.minionNameSnapshot.trim() &&
        (r.startedAt > e.snapTs || (r.startedAt === e.snapTs && cmpCodeUnit(r.id, e.snapId) > 0))
      ) {
        e.snap = r.minionNameSnapshot;
        e.snapTs = r.startedAt;
        e.snapId = r.id;
      }
      e.rows.push(r);
      map.set(k, e);
    }
    allGroups = Array.from(map.entries())
      .map(([key, e]) => {
        const live = e.id ? liveBots.get(e.id) : undefined;
        const isUnknown = e.id === null;
        const isUnavailable = Boolean(e.id && !live);
        return {
          key,
          filterValue: e.id,
          label: isUnknown
            ? 'Outside / no bot'
            : (live ?? e.snap ?? 'Archived bot'),
          secondaryLabel: isUnknown
            ? 'Unattributed or outside CLI work'
            : isUnavailable
              ? 'Archived bot'
              : null,
          providerId: null,
          computerId: null,
          isUnknown,
          isUnavailable,
          totals: aggregateRecords(e.rows),
        };
      })
      .sort((a, b) => b.totals.attempts - a.totals.attempts || cmpCodeUnit(a.key, b.key));
  } else if (groupBy === 'computer') {
    const map = new Map<string, UsageRecord[]>();
    for (const r of filtered) {
      const comp = r.computerId || LOCAL_COMPUTER_ID;
      const list = map.get(comp) ?? [];
      list.push(r);
      map.set(comp, list);
    }
    allGroups = Array.from(map.entries())
      .map(([comp, rows]) => ({
        key: comp,
        filterValue: comp,
        label: computerDisplayLabel(comp),
        secondaryLabel: comp === LOCAL_COMPUTER_ID ? 'Local computer' : 'Paired computer',
        providerId: null,
        computerId: comp,
        isUnknown: false,
        isUnavailable: false,
        totals: aggregateRecords(rows),
      }))
      .sort((a, b) => b.totals.attempts - a.totals.attempts || cmpCodeUnit(a.key, b.key));
  } else {
    const map = new Map<
      string,
      {
        comp: string;
        prov: CliProviderId;
        aid: string | null;
        snap: string;
        snapTs: number;
        snapId: string;
        rows: UsageRecord[];
      }
    >();
    for (const r of filtered) {
      const k = `${r.computerId}:${r.providerId}:${r.accountId ?? '__unknown__'}`;
      const e = map.get(k) ?? {
        comp: r.computerId,
        prov: r.providerId,
        aid: r.accountId,
        snap: '',
        snapTs: -1,
        snapId: '',
        rows: [],
      };
      if (
        r.accountNameSnapshot &&
        r.accountNameSnapshot.trim() &&
        (r.startedAt > e.snapTs || (r.startedAt === e.snapTs && cmpCodeUnit(r.id, e.snapId) > 0))
      ) {
        e.snap = r.accountNameSnapshot;
        e.snapTs = r.startedAt;
        e.snapId = r.id;
      }
      e.rows.push(r);
      map.set(k, e);
    }
    allGroups = Array.from(map.entries())
      .map(([key, e]) => {
        const live = e.aid ? byCompAndId.get(`${e.comp}\0${e.aid}`)?.name : undefined;
        const isUnknown = e.aid === null;
        const isUnavailable = Boolean(e.aid && !live);
        const baseSec = `${providerDisplayLabel(e.prov)} · ${computerDisplayLabel(e.comp)}`;
        return {
          key,
          filterValue: e.aid,
          label: isUnknown ? 'Unknown account' : (live ?? (e.snap || 'Removed account')),
          secondaryLabel: isUnavailable ? `${baseSec} · Removed` : baseSec,
          providerId: e.prov,
          computerId: e.comp,
          isUnknown,
          isUnavailable,
          totals: aggregateRecords(e.rows),
        };
      })
      .sort((a, b) => b.totals.attempts - a.totals.attempts || cmpCodeUnit(a.key, b.key));
  }

  const groupCount = allGroups.length;
  const groups = allGroups.slice(groupOffset, groupOffset + GROUP_PAGE_SIZE);

  // Facets across range-wide effective rows
  const facetSearch = (field: string): { search: string; offset: number } => {
    if (query.facetPage?.field === field) {
      return {
        search: (query.facetPage.search ?? '').trim().toLowerCase(),
        offset: Math.max(0, query.facetPage.offset ?? 0),
      };
    }
    return { search: '', offset: 0 };
  };

  const provCounts = new Map<string, number>();
  const acctCounts = new Map<
    string,
    { id: string | null; snap: string; comp: string; prov: CliProviderId; cnt: number }
  >();
  const modelCounts = new Map<string, { val: string | null; cnt: number }>();
  const botCounts = new Map<string, { id: string | null; snap: string | null; cnt: number }>();
  const compCounts = new Map<string, number>([[LOCAL_COMPUTER_ID, 0]]);
  let mbotsSrcCnt = 0;
  let impSrcCnt = 0;

  for (const r of inRangeEffective) {
    provCounts.set(r.providerId, (provCounts.get(r.providerId) ?? 0) + 1);
    const ak = r.accountId ?? '__null__';
    const ae = acctCounts.get(ak) ?? {
      id: r.accountId,
      snap: r.accountNameSnapshot,
      comp: r.computerId,
      prov: r.providerId,
      cnt: 0,
    };
    ae.cnt += 1;
    acctCounts.set(ak, ae);

    const mv = r.modelId && r.modelId.trim() ? r.modelId : null;
    const mk = mv ?? '__null__';
    const me = modelCounts.get(mk) ?? { val: mv, cnt: 0 };
    me.cnt += 1;
    modelCounts.set(mk, me);

    const bk = r.minionId ?? '__null__';
    const be = botCounts.get(bk) ?? { id: r.minionId, snap: r.minionNameSnapshot, cnt: 0 };
    be.cnt += 1;
    botCounts.set(bk, be);

    compCounts.set(r.computerId, (compCounts.get(r.computerId) ?? 0) + 1);
    if (r.source === 'mbots') mbotsSrcCnt += 1;
    else impSrcCnt += 1;
  }
  for (const a of byCompAndId.values()) {
    if (!compCounts.has(a.computerId)) compCounts.set(a.computerId, 0);
  }
  for (const list of Object.values(state.quotaByAccountId)) {
    for (const q of list) {
      if (!compCounts.has(q.computerId)) compCounts.set(q.computerId, 0);
    }
  }

  const provFacet = (() => {
    const { search, offset } = facetSearch('provider');
    const opts = Array.from(provCounts.entries())
      .map(([pid, cnt]) => ({
        value: pid,
        label: providerDisplayLabel(pid),
        secondaryLabel: null,
        count: cnt,
        isUnknown: false,
      }))
      .filter((o) => !search || o.label.toLowerCase().includes(search) || o.value.includes(search))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return pageFacetOptions(opts, offset);
  })();

  const acctFacet = (() => {
    const { search, offset } = facetSearch('account');
    const seen = new Set<string>();
    const opts: UsageFacetOption[] = [];
    for (const ae of acctCounts.values()) {
      if (ae.id) seen.add(ae.id);
      const live = ae.id ? byCompAndId.get(`${ae.comp}\0${ae.id}`)?.name : undefined;
      const label = ae.id ? (live ?? ae.snap ?? 'Removed account') : 'Unknown account';
      const sec = ae.id
        ? `${providerDisplayLabel(ae.prov)} · ${computerDisplayLabel(ae.comp)}`
        : null;
      if (
        !search ||
        label.toLowerCase().includes(search) ||
        (sec ?? '').toLowerCase().includes(search)
      ) {
        opts.push({
          value: ae.id,
          label,
          secondaryLabel: sec,
          count: ae.cnt,
          isUnknown: ae.id === null,
        });
      }
    }
    for (const a of byCompAndId.values()) {
      if (seen.has(a.id)) continue;
      const sec = `${providerDisplayLabel(a.providerId)} · ${computerDisplayLabel(a.computerId)}`;
      if (
        !search ||
        a.name.toLowerCase().includes(search) ||
        sec.toLowerCase().includes(search)
      ) {
        opts.push({
          value: a.id,
          label: a.name,
          secondaryLabel: sec,
          count: 0,
          isUnknown: false,
        });
      }
    }
    opts.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return pageFacetOptions(opts, offset);
  })();

  const modelFacet = (() => {
    const { search, offset } = facetSearch('model');
    const opts = Array.from(modelCounts.values())
      .map((me) => ({
        value: me.val,
        label: me.val ?? 'Unknown model',
        secondaryLabel: null,
        count: me.cnt,
        isUnknown: me.val === null,
      }))
      .filter((o) => !search || o.label.toLowerCase().includes(search))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return pageFacetOptions(opts, offset);
  })();

  const botFacet = (() => {
    const { search, offset } = facetSearch('bot');
    const seen = new Set<string>();
    const opts: UsageFacetOption[] = [];
    for (const be of botCounts.values()) {
      if (be.id) seen.add(be.id);
      const live = be.id ? liveBots.get(be.id) : undefined;
      const label = be.id ? (live ?? be.snap ?? 'Archived bot') : 'Outside / no bot';
      const sec = be.id ? (live ? null : 'Archived') : 'No attributed bot';
      if (!search || label.toLowerCase().includes(search)) {
        opts.push({
          value: be.id,
          label,
          secondaryLabel: sec,
          count: be.cnt,
          isUnknown: be.id === null,
        });
      }
    }
    for (const [id, name] of liveBots.entries()) {
      if (seen.has(id)) continue;
      if (!search || name.toLowerCase().includes(search)) {
        opts.push({
          value: id,
          label: name,
          secondaryLabel: null,
          count: 0,
          isUnknown: false,
        });
      }
    }
    opts.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return pageFacetOptions(opts, offset);
  })();

  const compFacet = (() => {
    const { search, offset } = facetSearch('computer');
    const opts = Array.from(compCounts.entries())
      .map(([cid, cnt]) => ({
        value: cid,
        label: computerDisplayLabel(cid),
        secondaryLabel: null,
        count: cnt,
        isUnknown: false,
      }))
      .filter((o) => !search || o.label.toLowerCase().includes(search) || o.value.includes(search))
      .sort(
        (a, b) =>
          Number(b.value === LOCAL_COMPUTER_ID) - Number(a.value === LOCAL_COMPUTER_ID) ||
          b.count - a.count ||
          a.label.localeCompare(b.label),
      );
    return pageFacetOptions(opts, offset);
  })();

  const facets: UsageDashboardFacets = {
    providers: provFacet,
    accounts: acctFacet,
    models: modelFacet,
    bots: botFacet,
    computers: compFacet,
    sources: {
      options: [
        {
          value: 'mbots',
          label: 'M Bots',
          secondaryLabel: 'Local attempt log',
          count: mbotsSrcCnt,
          isUnknown: false,
        },
        {
          value: 'imported',
          label: 'Outside imported',
          secondaryLabel: 'Opt-in CLI history',
          count: impSrcCnt,
          isUnknown: false,
        },
      ],
      hasMore: false,
      totalOptions: 2,
    },
  };

  // Paginated records sorted by startedAt DESC, id DESC using deterministic ASCII code-unit ordering (M6).
  const sorted = [...filtered].sort(
    (a, b) => b.startedAt - a.startedAt || cmpCodeUnit(b.id, a.id),
  );
  const afterCursor = query.cursor
    ? sorted.filter(
        (r) =>
          r.startedAt < query.cursor!.startedAt ||
          (r.startedAt === query.cursor!.startedAt && cmpCodeUnit(r.id, query.cursor!.id) < 0),
      )
    : sorted;
  const pageSlice = afterCursor.slice(0, pageSize + 1);
  const hasMoreRecords = pageSlice.length > pageSize;
  const pageItems = pageSlice.slice(0, pageSize);
  const lastPageItem = pageItems[pageItems.length - 1];
  const nextCursor: UsageCursor | null =
    hasMoreRecords && lastPageItem
      ? {
          startedAt: lastPageItem.startedAt,
          id: lastPageItem.id,
        }
      : null;

  const records: UsageLedgerRow[] = pageItems.map((r) => ({
    id: r.id,
    source: r.source,
    computerId: r.computerId,
    computerLabel: computerDisplayLabel(r.computerId),
    providerId: r.providerId,
    accountId: r.accountId,
    accountNameSnapshot:
      (r.accountId ? byCompAndId.get(`${r.computerId}\0${r.accountId}`)?.name : undefined) ??
      r.accountNameSnapshot,
    modelId: r.modelId,
    attemptKind: r.attemptKind,
    attemptNumber: r.attemptNumber,
    status: r.status,
    minionId: r.minionId,
    minionNameSnapshot:
      (r.minionId ? liveBots.get(r.minionId) : undefined) ?? r.minionNameSnapshot,
    uncachedInputTokens: r.uncachedInputTokens,
    cacheReadTokens: r.cacheReadTokens,
    cacheWriteTokens: r.cacheWriteTokens,
    outputTokens: r.outputTokens,
    reasoningTokens: r.reasoningTokens,
    totalTokens: rowTotalTokens(r),
    usageCoverage: r.usageCoverage,
    estimatedCostMicros: usdToMicros(r.estimatedCostUsd),
    estimatedCacheSavingsMicros: usdToMicros(r.estimatedCacheSavingsUsd),
    reportedCostMicros: usdToMicros(r.reportedCostUsd),
    pricingVersion: r.pricingVersion,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    durationMs: r.durationMs,
    selectionMode: r.selectionMode ?? null,
    selectionReason: r.selectionReason ?? null,
    fallbackState: r.fallbackState ?? null,
  }));

  const limits = collapseBrowserQuotas(state, byCompAndId, filters, nowMs);

  return {
    pricingVersion: BROWSER_PRICING_VERSION,
    window: {
      range: query.range,
      startsAt: effStart,
      endsAt: effEnd,
      asOfMs: endMs,
      activeDay,
      startLabel: firstSelected?.label ?? '',
      endLabel: lastSelected?.label ?? '',
      hasPartialDay: selectedDays.some((d) => d.isPartial),
    },
    refreshedAt: nowMs,
    totals,
    bySource,
    days,
    providerSeries,
    groups,
    groupCount,
    facets,
    records,
    nextCursor,
    limits,
    historyAccess: accessRows,
    excludedOverlapCount,
    budgetCheckError: null,
  };
}

export async function browserListUsageBudgets(
  runtime: BrowserRuntime,
  options: { nowMs?: number; useUtc?: boolean } = {},
): Promise<BudgetProgress[]> {
  const nowMs = options.nowMs ?? Date.now();
  const useUtc = options.useUtc ?? false;
  const { byId } = await getLiveAccountsMap(runtime);
  const state = getUsageState(runtime);
  const overlapSet = buildMbotsOverlapSet(state.records);
  return [...state.budgets]
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.createdAt - a.createdAt)
    .map((b) => buildBudgetProgress(runtime, state, overlapSet, byId, b, nowMs, useUtc));
}

export async function browserCreateUsageBudget(
  runtime: BrowserRuntime,
  input: BudgetInput,
  options: { nowMs?: number; useUtc?: boolean } = {},
): Promise<BudgetProgress> {
  const nowMs = options.nowMs ?? Date.now();
  const useUtc = options.useUtc ?? false;
  if (!VALID_SCOPES.has(input.scopeKind)) throw new Error('Unsupported budget scope.');
  const scopeId = input.scopeId.trim();
  if (input.scopeKind === 'workspace' && scopeId !== '') {
    throw new Error('Workspace budgets must not set a specific target.');
  }
  if (input.scopeKind !== 'workspace' && (!scopeId || scopeId.length > 120)) {
    throw new Error('Select a valid budget target.');
  }
  if (!VALID_SOURCE_MODES.has(input.sourceMode)) throw new Error('Unsupported budget source mode.');
  if (!VALID_METRICS.has(input.metric)) throw new Error('Unsupported budget measurement metric.');
  if (!VALID_PERIODS.has(input.period)) throw new Error('Unsupported budget period.');
  if (
    !Number.isInteger(input.limitUnits) ||
    input.limitUnits < 1 ||
    input.limitUnits > MAX_SAFE_BUDGET_UNITS
  ) {
    throw new Error('Budget limit must be a positive amount within safe bounds.');
  }
  if (
    !Number.isInteger(input.warningPercent) ||
    input.warningPercent < 1 ||
    input.warningPercent > 100
  ) {
    throw new Error('Warning threshold must be between 1% and 100%.');
  }

  const { byId } = await getLiveAccountsMap(runtime);
  if (input.scopeKind === 'provider' && !VALID_PROVIDERS.has(scopeId)) {
    throw new Error('Unsupported AI provider target.');
  }
  if (input.scopeKind === 'account' && !byId.has(scopeId)) {
    throw new Error('Selected AI account does not exist.');
  }
  if (
    input.scopeKind === 'bot' &&
    !runtime.readBrowserDb().minions.some((m) => m.id === scopeId)
  ) {
    throw new Error('Selected bot does not exist.');
  }

  // Re-read latest state after awaited account check.
  const state = getUsageState(runtime);
  const created: StoredUsageBudget = {
    id: `bud-${runtime.randomHexId()}`,
    scopeKind: input.scopeKind,
    scopeId,
    sourceMode: input.sourceMode,
    metric: input.metric,
    period: input.period,
    limitUnits: input.limitUnits,
    warningPercent: input.warningPercent,
    enabled: Boolean(input.enabled),
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  state.budgets.unshift(created);
  evaluateBrowserBudgetsInState(runtime, state, byId, nowMs, useUtc);
  saveUsageState(runtime, state);
  emitBrowserUsageChanged();

  const overlapSet = buildMbotsOverlapSet(state.records);
  return buildBudgetProgress(runtime, state, overlapSet, byId, created, nowMs, useUtc);
}

export async function browserUpdateUsageBudget(
  runtime: BrowserRuntime,
  id: string,
  patch: BudgetPatch,
  options: { nowMs?: number; useUtc?: boolean } = {},
): Promise<BudgetProgress> {
  const nowMs = options.nowMs ?? Date.now();
  const useUtc = options.useUtc ?? false;
  if (
    !Number.isInteger(patch.limitUnits) ||
    patch.limitUnits < 1 ||
    patch.limitUnits > MAX_SAFE_BUDGET_UNITS
  ) {
    throw new Error('Budget limit must be a positive amount within safe bounds.');
  }
  if (
    !Number.isInteger(patch.warningPercent) ||
    patch.warningPercent < 1 ||
    patch.warningPercent > 100
  ) {
    throw new Error('Warning threshold must be between 1% and 100%.');
  }
  const { byId } = await getLiveAccountsMap(runtime);
  const state = getUsageState(runtime);
  const found = state.budgets.find((b) => b.id === id);
  if (!found) throw new Error('Budget not found.');
  found.limitUnits = patch.limitUnits;
  found.warningPercent = patch.warningPercent;
  found.enabled = Boolean(patch.enabled);
  found.updatedAt = nowMs;
  evaluateBrowserBudgetsInState(runtime, state, byId, nowMs, useUtc);
  saveUsageState(runtime, state);
  emitBrowserUsageChanged();

  const overlapSet = buildMbotsOverlapSet(state.records);
  return buildBudgetProgress(runtime, state, overlapSet, byId, found, nowMs, useUtc);
}

export async function browserDeleteUsageBudget(
  runtime: BrowserRuntime,
  id: string,
): Promise<void> {
  const state = getUsageState(runtime);
  const before = state.budgets.length;
  state.budgets = state.budgets.filter((b) => b.id !== id);
  if (state.budgets.length === before) throw new Error('Budget not found.');
  state.budgetAlerts = state.budgetAlerts.filter((a) => a.budgetId !== id);
  saveUsageState(runtime, state);
  emitBrowserUsageChanged();
}

export async function browserListUsageBudgetAlerts(
  runtime: BrowserRuntime,
  options: { nowMs?: number; useUtc?: boolean } = {},
): Promise<BudgetAlert[]> {
  const nowMs = options.nowMs ?? Date.now();
  const useUtc = options.useUtc ?? false;
  const { byId } = await getLiveAccountsMap(runtime);
  const state = getUsageState(runtime);
  if (evaluateBrowserBudgetsInState(runtime, state, byId, nowMs, useUtc)) {
    saveUsageState(runtime, state);
  }
  const overlapSet = buildMbotsOverlapSet(state.records);
  const dayKey = resolveBrowserBudgetPeriod('day', nowMs, useUtc).periodKey;
  const monthKey = resolveBrowserBudgetPeriod('month', nowMs, useUtc).periodKey;
  const out: BudgetAlert[] = [];

  for (const marker of state.budgetAlerts) {
    if (marker.acknowledgedAt !== null) continue;
    const bud = state.budgets.find((b) => b.id === marker.budgetId);
    if (!bud || !bud.enabled) continue;
    const expectedKey = bud.period === 'day' ? dayKey : monthKey;
    if (marker.periodKey !== expectedKey) continue;
    const progress = buildBudgetProgress(runtime, state, overlapSet, byId, bud, nowMs, useUtc);
    if (
      progress.enabled &&
      progress.targetAvailable &&
      (progress.status === 'warning' || progress.status === 'exceeded')
    ) {
      out.push({
        id: marker.id,
        budgetId: marker.budgetId,
        periodKey: marker.periodKey,
        triggeredAt: marker.triggeredAt,
        progress,
      });
    }
  }
  return out.sort((a, b) => b.triggeredAt - a.triggeredAt || b.id.localeCompare(a.id));
}

export async function browserListCollapsedQuotaLimits(
  runtime: BrowserRuntime,
  nowMs = Date.now(),
): Promise<CollapsedQuotaLimit[]> {
  const { byCompAndId } = await getLiveAccountsMap(runtime);
  const state = getUsageState(runtime);
  return collapseBrowserQuotas(
    state,
    byCompAndId,
    validateBrowserFilters({
      providerIds: [],
      accountIds: [],
      modelIds: [],
      minionIds: [],
      computerIds: [],
      sources: [],
    }),
    nowMs,
  );
}

export function browserListOpenBudgetAlertScopes(
  runtime: BrowserRuntime,
): Array<{ scopeKind: BudgetScopeKind; scopeId: string }> {
  const state = getUsageState(runtime);
  const byBudgetId = new Map<string, StoredUsageBudget>();
  for (const b of state.budgets) {
    if (b.enabled) byBudgetId.set(b.id, b);
  }
  const seen = new Set<string>();
  const out: Array<{ scopeKind: BudgetScopeKind; scopeId: string }> = [];
  for (const a of state.budgetAlerts) {
    if (a.acknowledgedAt !== null) continue;
    const b = byBudgetId.get(a.budgetId);
    if (!b) continue;
    const key = `${b.scopeKind}\0${b.scopeId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ scopeKind: b.scopeKind, scopeId: b.scopeId });
  }
  return out;
}

export async function browserAcknowledgeUsageBudgetAlert(
  runtime: BrowserRuntime,
  id: string,
  options: { nowMs?: number } = {},
): Promise<void> {
  const nowMs = options.nowMs ?? Date.now();
  const state = getUsageState(runtime);
  const found = state.budgetAlerts.find((a) => a.id === id);
  if (!found) throw new Error('Budget warning not found.');
  if (found.acknowledgedAt === null) {
    found.acknowledgedAt = nowMs;
    saveUsageState(runtime, state);
    emitBrowserUsageChanged();
  }
}

export async function recordBrowserRemoteUsage(
  runtime: BrowserRuntime,
  input: Omit<UsageRecord, 'id' | 'createdAt'>,
  quotaSnapshot?: Omit<ProviderQuotaSnapshot, 'id'> | null,
): Promise<{ record: UsageRecord; inserted: boolean }> {
  const state = getUsageState(runtime);
  const { byId } = await getLiveAccountsMap(runtime);
  if (input.dedupKey) {
    const existing = state.records.find((r) => r.dedupKey === input.dedupKey);
    if (existing) {
      return { record: existing, inserted: false };
    }
  }
  const now = Date.now();
  const record: UsageRecord = {
    ...input,
    id: `use-${runtime.randomHexId()}`,
    createdAt: now,
  };
  state.records.unshift(record);

  if (quotaSnapshot) {
    const qKey = quotaSnapshot.accountId;
    const existingList = (state.quotaByAccountId[qKey] ?? []).filter(
      (q) =>
        !(
          q.computerId === quotaSnapshot.computerId &&
          q.windowLabel.toLowerCase() === quotaSnapshot.windowLabel.toLowerCase()
        ),
    );
    existingList.push({
      ...quotaSnapshot,
      id: `qta-${runtime.randomHexId()}`,
    });
    state.quotaByAccountId[qKey] = existingList;
  }

  evaluateBrowserBudgetsInState(runtime, state, byId, now);
  saveUsageState(runtime, state);
  emitBrowserUsageChanged();
  return { record, inserted: true };
}
