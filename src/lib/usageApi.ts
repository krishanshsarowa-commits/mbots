import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { browserRuntime, type CliProviderId } from './api';
import { isTauriEnvironment } from './tauri';

const LOCAL_COMPUTER_ID = 'local';
export const MAX_SAFE_BUDGET_UNITS = 9_007_199_254_740_991;
export const BROWSER_USAGE_CHANGED_EVENT = 'mbots-usage-changed';

export type UsageSource = 'mbots' | 'imported';
export type UsageCoverage = 'measured' | 'partial' | 'unknown';
export type UsageRange = '24h' | '7d' | '30d' | '90d';
export type UsageGroupBy = 'model' | 'day' | 'bot' | 'account' | 'computer';
export type UsageChartMetric = 'tokens' | 'cost' | 'attempts';
export type BudgetScopeKind = 'workspace' | 'provider' | 'account' | 'bot';
export type BudgetSourceMode = 'mbots' | 'all';
export type BudgetMetric = 'tokens' | 'estimated_usd' | 'reported_usd';
export type BudgetPeriod = 'day' | 'month';
export type BudgetStatus = 'ok' | 'warning' | 'exceeded' | 'unknown' | 'disabled' | 'unavailable';
export type QuotaLimitStatus = 'available' | 'unknown' | 'error' | 'expired';

export type AttemptKind =
  | 'chat'
  | 'chat_failover'
  | 'delegation'
  | 'delegation_failover'
  | 'delegation_synthesis'
  | 'channel'
  | 'channel_failover'
  | 'schedule'
  | 'schedule_failover'
  | 'schedule_retry'
  | 'briefing_digest'
  | 'architect'
  | 'outside_cli';

export interface UsageRecord {
  id: string;
  source: UsageSource;
  dedupKey: string | null;
  computerId: string;
  providerId: CliProviderId;
  accountId: string | null;
  accountNameSnapshot: string;
  modelId: string | null;
  attemptKind: AttemptKind;
  attemptNumber: number;
  status: 'completed' | 'stopped' | 'error';
  minionId: string | null;
  minionNameSnapshot: string | null;
  threadId: string | null;
  channelId: string | null;
  automationRunId: string | null;
  externalSessionId: string | null;
  uncachedInputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  usageCoverage: UsageCoverage;
  estimatedCostUsd: number | null;
  estimatedCacheSavingsUsd: number | null;
  reportedCostUsd: number | null;
  pricingVersion: string | null;
  startedAt: number;
  completedAt: number | null;
  durationMs: number | null;
  createdAt: number;
  selectionMode?: 'fixed' | 'auto' | null;
  selectionReason?: string | null;
  fallbackState?: 'used_backup' | 'used_auto_fallback' | 'blocked_after_action' | null;
}

export interface UsageBucketTotals {
  recordCount: number;
  sessionCount: number;
  retryCount: number;
  failoverCount: number;
  measuredCount: number;
  partialCount: number;
  unknownCount: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number | null;
  estimatedCacheSavingsUsd: number | null;
  reportedCostUsd: number | null;
  estimatedCostCount: number;
  reportedCostCount: number;
}

export interface ProviderHistoryAccess {
  computerId: string;
  accountId: string;
  providerId: CliProviderId;
  accountName: string;
  profileKind: 'system' | 'isolated';
  accountEnabled: boolean;
  enabled: boolean;
  consentGrantedAt: number | null;
  lastImportAt: number | null;
  lastImportStatus: 'ok' | 'unsupported' | 'error' | null;
  lastImportNote: string | null;
  lastAddedCount: number;
  lastSkippedDuplicateCount: number;
  lastSkippedOverlapCount: number;
  importedRecordCount: number;
  mbotsRecordCount: number;
  updatedAt: number;
}

export interface ProviderQuotaSnapshot {
  id: string;
  computerId: string;
  accountId: string;
  providerId: CliProviderId;
  vendorAccountFingerprint: string | null;
  planLabel: string | null;
  windowLabel: string;
  usedPercent: number | null;
  resetsAt: number | null;
  status: 'available' | 'unknown' | 'error';
  note: string | null;
  capturedAt: number;
}

export interface UsageOverview {
  computerId: string;
  pricingVersion: string;
  mbotsTotals: UsageBucketTotals;
  importedTotals: UsageBucketTotals;
  combinedTotals: UsageBucketTotals;
  historyAccess: ProviderHistoryAccess[];
  quotaSnapshots: ProviderQuotaSnapshot[];
  records: UsageRecord[];
}

export interface HistoryImportResult {
  accountId: string;
  providerId: CliProviderId;
  supported: boolean;
  status: 'ok' | 'unsupported' | 'error';
  note: string;
  addedCount: number;
  skippedDuplicateCount: number;
  skippedOverlapCount: number;
  skippedUndatedCount?: number;
  scannedFiles: number;
  access: ProviderHistoryAccess;
}

export interface RemoveImportedResult {
  accountId: string;
  removedCount: number;
  access: ProviderHistoryAccess;
}

// ---- B.07 Dashboard, Limits, Budgets & Alerts DTOs ----

export interface DashboardFilters {
  providerIds: CliProviderId[];
  accountIds: Array<string | null>;
  modelIds: Array<string | null>;
  minionIds: Array<string | null>;
  computerIds: string[];
  sources: UsageSource[];
}

export interface FacetPageRequest {
  field: 'provider' | 'account' | 'model' | 'bot' | 'computer' | 'source';
  search?: string | null;
  offset?: number | null;
}

export interface UsageCursor {
  startedAt: number;
  id: string;
}

export interface DashboardQuery {
  range: UsageRange;
  filters: DashboardFilters;
  facetPage?: FacetPageRequest | null;
  day?: string | null;
  groupBy?: UsageGroupBy | null;
  groupOffset?: number | null;
  cursor?: UsageCursor | null;
  pageSize?: number | null;
  asOfMs?: number | null;
}

export interface UsageWindowInfo {
  range: UsageRange;
  startsAt: number;
  endsAt: number;
  asOfMs: number;
  activeDay: string | null;
  startLabel: string;
  endLabel: string;
  hasPartialDay: boolean;
}

export interface KnownMetric {
  value: number | null;
  knownCount: number;
}

export interface UsageAggregateTotals {
  attempts: number;
  sessions: number;
  inferredSessions: number;
  retryCount: number;
  failoverCount: number;
  measuredCount: number;
  partialCount: number;
  unknownCount: number;
  uncachedInputTokens: KnownMetric;
  cacheReadTokens: KnownMetric;
  cacheWriteTokens: KnownMetric;
  outputTokens: KnownMetric;
  reasoningTokens: KnownMetric;
  totalTokens: KnownMetric;
  estimatedCostMicros: KnownMetric;
  estimatedCacheSavingsMicros: KnownMetric;
  reportedCostMicros: KnownMetric;
}

export interface SourceSplitTotals {
  mbots: UsageAggregateTotals;
  imported: UsageAggregateTotals;
}

export interface UsageDayPoint {
  dayKey: string;
  label: string;
  startsAt: number;
  endsAt: number;
  isPartial: boolean;
  totals: UsageAggregateTotals;
}

export interface UsageProviderSeries {
  providerId: CliProviderId;
  totals: UsageAggregateTotals;
  days: UsageDayPoint[];
}

export interface UsageBreakdownRow {
  key: string;
  filterValue: string | null;
  label: string;
  secondaryLabel: string | null;
  providerId: CliProviderId | null;
  computerId?: string | null;
  isUnknown: boolean;
  isUnavailable: boolean;
  totals: UsageAggregateTotals;
}

export interface UsageFacetOption {
  value: string | null;
  label: string;
  secondaryLabel: string | null;
  count: number;
  isUnknown: boolean;
}

export interface UsageFacetList {
  options: UsageFacetOption[];
  hasMore: boolean;
  totalOptions: number;
}

export interface UsageDashboardFacets {
  providers: UsageFacetList;
  accounts: UsageFacetList;
  models: UsageFacetList;
  bots: UsageFacetList;
  computers: UsageFacetList;
  sources: UsageFacetList;
}

export interface UsageLedgerRow {
  id: string;
  source: UsageSource;
  computerId: string;
  computerLabel: string;
  providerId: CliProviderId;
  accountId: string | null;
  accountNameSnapshot: string;
  modelId: string | null;
  attemptKind: AttemptKind;
  attemptNumber: number;
  status: 'completed' | 'stopped' | 'error';
  minionId: string | null;
  minionNameSnapshot: string | null;
  uncachedInputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  usageCoverage: UsageCoverage;
  estimatedCostMicros: number | null;
  estimatedCacheSavingsMicros: number | null;
  reportedCostMicros: number | null;
  pricingVersion: string | null;
  startedAt: number;
  completedAt: number | null;
  durationMs: number | null;
  selectionMode?: 'fixed' | 'auto' | null;
  selectionReason?: string | null;
  fallbackState?: 'used_backup' | 'used_auto_fallback' | 'blocked_after_action' | null;
}

export interface QuotaMemberRef {
  computerId: string;
  computerLabel: string;
  accountId: string;
  accountName: string;
}

export interface CollapsedQuotaLimit {
  id: string;
  providerId: CliProviderId;
  sharedVerified: boolean;
  planLabel: string | null;
  windowLabel: string;
  status: QuotaLimitStatus;
  usedPercent: number | null;
  remainingPercent: number | null;
  resetsAt: number | null;
  capturedAt: number | null;
  note: string | null;
  members: QuotaMemberRef[];
}

export interface UsageDashboard {
  pricingVersion: string;
  window: UsageWindowInfo;
  refreshedAt: number;
  totals: UsageAggregateTotals;
  bySource: SourceSplitTotals;
  days: UsageDayPoint[];
  providerSeries: UsageProviderSeries[];
  groups: UsageBreakdownRow[];
  groupCount: number;
  facets: UsageDashboardFacets;
  records: UsageLedgerRow[];
  nextCursor: UsageCursor | null;
  limits: CollapsedQuotaLimit[];
  historyAccess: ProviderHistoryAccess[];
  excludedOverlapCount: number;
  budgetCheckError: string | null;
}

export interface BudgetInput {
  scopeKind: BudgetScopeKind;
  scopeId: string;
  sourceMode: BudgetSourceMode;
  metric: BudgetMetric;
  period: BudgetPeriod;
  limitUnits: number;
  warningPercent: number;
  enabled: boolean;
}

export interface BudgetPatch {
  limitUnits: number;
  warningPercent: number;
  enabled: boolean;
}

export interface BudgetProgress {
  id: string;
  scopeKind: BudgetScopeKind;
  scopeId: string;
  label: string;
  targetAvailable: boolean;
  sourceMode: BudgetSourceMode;
  metric: BudgetMetric;
  period: BudgetPeriod;
  limitUnits: number;
  warningPercent: number;
  enabled: boolean;
  periodKey: string;
  startsAt: number;
  resetsAt: number;
  usedUnits: number | null;
  remainingUnits: number | null;
  overageUnits: number;
  knownCount: number;
  partialCount: number;
  recordCount: number;
  status: BudgetStatus;
  activeAlertId: string | null;
  alertDismissed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BudgetAlert {
  id: string;
  budgetId: string;
  periodKey: string;
  triggeredAt: number;
  progress: BudgetProgress;
}

export function emptyDashboardFilters(): DashboardFilters {
  return {
    providerIds: [],
    accountIds: [],
    modelIds: [],
    minionIds: [],
    computerIds: [],
    sources: [],
  };
}

/**
 * Parses a positive decimal USD string (up to 6 decimal places) into exact integer micros
 * without floating-point multiplication. Returns null when invalid or out of range.
 */
export function parseUsdStringToMicros(raw: string): number | null {
  const trimmed = raw.trim().replace(/^\$/, '');
  // Reject malformed thousand separators like "12,50": accept plain digits or valid 3-digit groups.
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/,/g, '');
  const [wholeStr = '0', fracStr = ''] = cleaned.split('.');
  const paddedFrac = (fracStr + '000000').slice(0, 6);
  const big = BigInt(wholeStr) * 1_000_000n + BigInt(paddedFrac);
  if (big < 1n || big > BigInt(MAX_SAFE_BUDGET_UNITS)) return null;
  return Number(big);
}

export function parseTokenStringToUnits(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/,/g, '');
  const big = BigInt(cleaned);
  if (big < 1n || big > BigInt(MAX_SAFE_BUDGET_UNITS)) return null;
  return Number(big);
}

export function formatMicrosUsd(micros: number | null | undefined): string {
  if (micros === null || micros === undefined || !Number.isFinite(micros)) return 'Unknown';
  const sign = micros < 0 ? '-' : '';
  const abs = Math.abs(Math.round(micros));
  if (abs === 0) return '$0.00';
  const usd = abs / 1_000_000;
  if (abs < 100) return `${sign}$${usd.toFixed(6).replace(/0+$/, '')}`;
  if (usd < 0.01) return `${sign}$${usd.toFixed(4)}`;
  return `${sign}$${usd.toFixed(2)}`;
}

export function formatMicrosForInput(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const frac = micros % 1_000_000;
  if (frac === 0) return String(whole);
  const fracStr = String(frac).padStart(6, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}

export function formatBudgetUnits(metric: BudgetMetric, units: number | null | undefined): string {
  if (units === null || units === undefined) return 'Unknown';
  if (metric === 'tokens') return `${new Intl.NumberFormat().format(units)} tokens`;
  return formatMicrosUsd(units);
}

export function formatTokensCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'Unknown';
  return new Intl.NumberFormat().format(value);
}

// ---- API Invokers ----

export async function getUsageOverview(
  options: {
    computerId?: string | null;
    source?: UsageSource | null;
    accountId?: string | null;
    limit?: number;
  } = {},
): Promise<UsageOverview> {
  const computerId = options.computerId ?? LOCAL_COMPUTER_ID;
  const source = options.source ?? null;
  const accountId = options.accountId ?? null;
  const limit = options.limit ?? 150;
  if (isTauriEnvironment()) {
    return invoke<UsageOverview>('get_usage_overview', {
      computerId,
      source,
      accountId,
      limit,
    });
  }
  return (await import('./browserUsage')).browserGetUsageOverview(
    browserRuntime,
    computerId,
    source,
    accountId,
    limit,
  );
}

export async function setProviderHistoryAccess(
  accountId: string,
  enabled: boolean,
): Promise<ProviderHistoryAccess> {
  if (isTauriEnvironment()) {
    return invoke<ProviderHistoryAccess>('set_provider_history_access', { accountId, enabled });
  }
  return (await import('./browserUsage')).browserSetProviderHistoryAccess(
    browserRuntime,
    accountId,
    enabled,
  );
}

export async function importProviderHistory(accountId: string): Promise<HistoryImportResult> {
  if (isTauriEnvironment()) {
    return invoke<HistoryImportResult>('import_provider_history', { accountId });
  }
  return (await import('./browserUsage')).browserImportProviderHistory(browserRuntime, accountId);
}

export async function removeImportedProviderHistory(
  accountId: string,
): Promise<RemoveImportedResult> {
  if (isTauriEnvironment()) {
    return invoke<RemoveImportedResult>('remove_imported_provider_history', { accountId });
  }
  return (await import('./browserUsage')).browserRemoveImportedProviderHistory(
    browserRuntime,
    accountId,
  );
}

export async function refreshProviderQuota(accountId: string): Promise<ProviderQuotaSnapshot[]> {
  if (isTauriEnvironment()) {
    return invoke<ProviderQuotaSnapshot[]>('refresh_provider_quota', { accountId });
  }
  return (await import('./browserUsage')).browserRefreshProviderQuota(browserRuntime, accountId);
}

export async function getUsageDashboard(query: DashboardQuery): Promise<UsageDashboard> {
  if (isTauriEnvironment()) {
    return invoke<UsageDashboard>('get_usage_dashboard', { query });
  }
  return (await import('./browserUsage')).browserGetUsageDashboard(browserRuntime, query);
}

export async function listUsageBudgets(): Promise<BudgetProgress[]> {
  if (isTauriEnvironment()) {
    return invoke<BudgetProgress[]>('list_usage_budgets');
  }
  return (await import('./browserUsage')).browserListUsageBudgets(browserRuntime);
}

export async function createUsageBudget(input: BudgetInput): Promise<BudgetProgress> {
  if (isTauriEnvironment()) {
    return invoke<BudgetProgress>('create_usage_budget', { input });
  }
  return (await import('./browserUsage')).browserCreateUsageBudget(browserRuntime, input);
}

export async function updateUsageBudget(id: string, patch: BudgetPatch): Promise<BudgetProgress> {
  if (isTauriEnvironment()) {
    return invoke<BudgetProgress>('update_usage_budget', { id, patch });
  }
  return (await import('./browserUsage')).browserUpdateUsageBudget(browserRuntime, id, patch);
}

export async function deleteUsageBudget(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_usage_budget', { id });
    return;
  }
  await (await import('./browserUsage')).browserDeleteUsageBudget(browserRuntime, id);
}

export async function listUsageBudgetAlerts(): Promise<BudgetAlert[]> {
  if (isTauriEnvironment()) {
    return invoke<BudgetAlert[]>('list_usage_budget_alerts');
  }
  return (await import('./browserUsage')).browserListUsageBudgetAlerts(browserRuntime);
}

export async function acknowledgeUsageBudgetAlert(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('acknowledge_usage_budget_alert', { id });
    return;
  }
  await (await import('./browserUsage')).browserAcknowledgeUsageBudgetAlert(browserRuntime, id);
}

export async function subscribeUsageChanged(handler: () => void): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<void>('usage-changed', () => {
      handler();
    });
  }
  if (typeof window === 'undefined') return () => {};
  const listener = () => handler();
  window.addEventListener(BROWSER_USAGE_CHANGED_EVENT, listener);
  return () => {
    window.removeEventListener(BROWSER_USAGE_CHANGED_EVENT, listener);
  };
}
