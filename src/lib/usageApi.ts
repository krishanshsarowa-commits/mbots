import { invoke } from '@tauri-apps/api/core';
import { browserRuntime, type CliProviderId } from './api';
import { isTauriEnvironment } from './tauri';

const LOCAL_COMPUTER_ID = 'local';

export type UsageSource = 'mbots' | 'imported';
export type UsageCoverage = 'measured' | 'partial' | 'unknown';
export type AttemptKind =
  | 'chat'
  | 'delegation'
  | 'delegation_synthesis'
  | 'channel'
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
  scannedFiles: number;
  access: ProviderHistoryAccess;
}

export interface RemoveImportedResult {
  accountId: string;
  removedCount: number;
  access: ProviderHistoryAccess;
}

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
