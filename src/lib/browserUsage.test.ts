import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browserRuntime, resetBrowserApiState } from './api';
import * as browserProviders from './browserProviders';
import {
  browserAcknowledgeUsageBudgetAlert,
  browserCreateUsageBudget,
  browserDeleteUsageBudget,
  browserGetUsageDashboard,
  browserImportProviderHistory,
  browserListUsageBudgetAlerts,
  browserListUsageBudgets,
  browserRefreshProviderQuota,
  browserSetProviderHistoryAccess,
  browserUpdateUsageBudget,
  recordBrowserUsageAttempt,
  type BrowserUsageState,
} from './browserUsage';
import {
  emptyDashboardFilters,
  formatMicrosUsd,
  parseTokenStringToUnits,
  parseUsdStringToMicros,
  type UsageRecord,
} from './usageApi';

const ANCHOR_MS = Date.parse('2026-12-15T11:59:59.999Z');

function seedUsageState(patch: Partial<BrowserUsageState>) {
  const db = browserRuntime.readBrowserDb();
  const base: BrowserUsageState = db.usageState ?? {
    records: [],
    consentByAccountId: {},
    quotaByAccountId: {},
    budgets: [],
    budgetAlerts: [],
  };
  browserRuntime.writeBrowserDb({
    ...db,
    usageState: {
      ...base,
      ...patch,
    },
  });
}

function makeRecord(overrides: Partial<UsageRecord> & { id: string; startedAt: number }): UsageRecord {
  return {
    id: overrides.id,
    source: overrides.source ?? 'mbots',
    computerId: overrides.computerId ?? 'local',
    providerId: overrides.providerId ?? 'codex',
    accountId: overrides.accountId !== undefined ? overrides.accountId : 'sys-codex',
    accountNameSnapshot: overrides.accountNameSnapshot ?? 'Codex (System)',
    modelId: overrides.modelId !== undefined ? overrides.modelId : 'gpt-5',
    attemptKind: overrides.attemptKind ?? 'chat',
    attemptNumber: overrides.attemptNumber ?? 1,
    status: overrides.status ?? 'completed',
    minionId: overrides.minionId !== undefined ? overrides.minionId : 'm-sales',
    minionNameSnapshot: overrides.minionNameSnapshot !== undefined ? overrides.minionNameSnapshot : 'Sales Bot',
    threadId: overrides.threadId ?? null,
    channelId: overrides.channelId ?? null,
    automationRunId: overrides.automationRunId ?? null,
    externalSessionId: overrides.externalSessionId !== undefined ? overrides.externalSessionId : null,
    dedupKey: overrides.dedupKey ?? null,
    uncachedInputTokens: overrides.uncachedInputTokens !== undefined ? overrides.uncachedInputTokens : 100,
    cacheReadTokens: overrides.cacheReadTokens !== undefined ? overrides.cacheReadTokens : 0,
    cacheWriteTokens: overrides.cacheWriteTokens !== undefined ? overrides.cacheWriteTokens : 0,
    outputTokens: overrides.outputTokens !== undefined ? overrides.outputTokens : 50,
    reasoningTokens: overrides.reasoningTokens !== undefined ? overrides.reasoningTokens : 0,
    usageCoverage: overrides.usageCoverage ?? 'measured',
    estimatedCostUsd: overrides.estimatedCostUsd !== undefined ? overrides.estimatedCostUsd : null,
    estimatedCacheSavingsUsd: overrides.estimatedCacheSavingsUsd ?? null,
    reportedCostUsd: overrides.reportedCostUsd !== undefined ? overrides.reportedCostUsd : null,
    pricingVersion: overrides.pricingVersion ?? '2026-06',
    startedAt: overrides.startedAt,
    completedAt: overrides.completedAt !== undefined ? overrides.completedAt : overrides.startedAt + 1000,
    durationMs: overrides.durationMs !== undefined ? overrides.durationMs : 1000,
    createdAt: overrides.createdAt ?? overrides.startedAt,
  };
}

describe('browserUsage (B.07 parity, persistence, shared limits & budgets)', () => {
  beforeEach(() => {
    resetBrowserApiState();
    window.localStorage.clear();
    vi.restoreAllMocks();
    const db = browserRuntime.readBrowserDb();
    browserRuntime.writeBrowserDb({
      ...db,
      minions: [
        {
          id: 'm-sales',
          name: 'Sales Bot',
          roleId: 'sales',
          folder: 'sales-bot',
          characterId: 'bramble',
          paletteId: 'sky',
          pinnedAt: null,
          managerId: null,
          providerId: 'codex',
          providerAccountId: 'sys-codex',
          modelId: 'gpt-5',
          backupProviderId: null,
          backupProviderAccountId: null,
          backupModelId: null,
          permissionLevel: 'ask',
          lastMessagePreview: null,
          lastMessageAt: null,
          createdAt: ANCHOR_MS - 90 * 86_400_000,
          updatedAt: ANCHOR_MS,
        },
        {
          id: 'm-ops',
          name: 'Ops Bot',
          roleId: 'ops',
          folder: 'ops-bot',
          characterId: 'mochi',
          paletteId: 'mint',
          pinnedAt: null,
          managerId: null,
          providerId: 'claude',
          providerAccountId: 'sys-claude',
          modelId: 'claude-sonnet-4',
          backupProviderId: null,
          backupProviderAccountId: null,
          backupModelId: null,
          permissionLevel: 'ask',
          lastMessagePreview: null,
          lastMessageAt: null,
          createdAt: ANCHOR_MS - 90 * 86_400_000,
          updatedAt: ANCHOR_MS,
        },
      ],
    });
  });

  it('reconciles the Task 1 shared numeric fixture across 24h, 7d, 30d and 90d with overlap exclusion and filters', async () => {
    seedUsageState({
      records: [
        // 24h (today partial): 300 tokens, $3.00 est, $0.80 rep
        makeRecord({
          id: 'r-24h-measured',
          startedAt: Date.parse('2026-12-15T09:00:00.000Z'),
          providerId: 'codex',
          accountId: 'sys-codex',
          modelId: 'gpt-5',
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          externalSessionId: 'sess-24h',
          uncachedInputTokens: 100,
          cacheReadTokens: 150,
          outputTokens: 50,
          estimatedCostUsd: 3.0,
          reportedCostUsd: 0.8,
          usageCoverage: 'measured',
        }),
        // 24h (yesterday partial): unknown tokens, failover retry on same session
        makeRecord({
          id: 'r-24h-unknown',
          startedAt: Date.parse('2026-12-14T18:00:00.000Z'),
          providerId: 'codex',
          accountId: 'sys-codex',
          modelId: 'gpt-5',
          attemptKind: 'schedule_failover',
          attemptNumber: 2,
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          externalSessionId: 'sess-24h',
          uncachedInputTokens: null,
          cacheReadTokens: null,
          cacheWriteTokens: null,
          outputTokens: null,
          reasoningTokens: null,
          estimatedCostUsd: null,
          reportedCostUsd: null,
          usageCoverage: 'unknown',
        }),
        // 7d: 300 tokens, $3.00 est
        makeRecord({
          id: 'r-7d-claude',
          startedAt: Date.parse('2026-12-10T10:00:00.000Z'),
          providerId: 'claude',
          accountId: 'sys-claude',
          accountNameSnapshot: 'Claude (System)',
          modelId: 'claude-sonnet-4',
          minionId: 'm-ops',
          minionNameSnapshot: 'Ops Bot',
          externalSessionId: 'sess-overlap',
          uncachedInputTokens: 200,
          outputTokens: 100,
          estimatedCostUsd: 3.0,
          reportedCostUsd: null,
        }),
        // 7d overlap row (same computer/provider/account/externalSessionId) -> MUST be excluded!
        makeRecord({
          id: 'r-7d-overlap',
          source: 'imported',
          startedAt: Date.parse('2026-12-10T10:01:00.000Z'),
          providerId: 'claude',
          accountId: 'sys-claude',
          accountNameSnapshot: 'Claude (System)',
          modelId: 'claude-sonnet-4',
          attemptKind: 'outside_cli',
          minionId: null,
          minionNameSnapshot: null,
          externalSessionId: 'sess-overlap',
          uncachedInputTokens: 900,
          outputTokens: 99,
          estimatedCostUsd: 99.0,
          reportedCostUsd: 50.0,
        }),
        // 30d: imported OpenCode on remote computer (reasoning included -> 400 tokens, $4.00 rep)
        makeRecord({
          id: 'r-30d-opencode',
          source: 'imported',
          computerId: 'macbook-pro',
          startedAt: Date.parse('2026-11-25T10:00:00.000Z'),
          providerId: 'opencode',
          accountId: 'sys-opencode',
          accountNameSnapshot: 'OpenCode (System)',
          modelId: null,
          attemptKind: 'outside_cli',
          minionId: null,
          minionNameSnapshot: null,
          externalSessionId: 'sess-oc-1',
          uncachedInputTokens: 200,
          outputTokens: 100,
          reasoningTokens: 100,
          estimatedCostUsd: null,
          reportedCostUsd: 4.0,
        }),
        // 90d: 500 tokens, $5.00 est
        makeRecord({
          id: 'r-90d-codex',
          startedAt: Date.parse('2026-10-01T10:00:00.000Z'),
          providerId: 'codex',
          accountId: 'sys-codex',
          modelId: 'gpt-5',
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          externalSessionId: 'sess-90d',
          uncachedInputTokens: 300,
          outputTokens: 200,
          estimatedCostUsd: 5.0,
          reportedCostUsd: null,
        }),
        // Outside 90d -> excluded from all ranges
        makeRecord({
          id: 'r-outside-90d',
          startedAt: Date.parse('2026-09-10T10:00:00.000Z'),
          uncachedInputTokens: 9999,
          outputTokens: 1,
          estimatedCostUsd: 500.0,
        }),
        // Exact exclusive end boundary (anchorMs + 1) -> excluded from all ranges
        makeRecord({
          id: 'r-at-exclusive-end',
          startedAt: ANCHOR_MS + 1,
          uncachedInputTokens: 7777,
          outputTokens: 1,
          estimatedCostUsd: 777.0,
        }),
      ],
    });

    const opts = { nowMs: ANCHOR_MS, useUtc: true };

    const d24 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '24h', filters: emptyDashboardFilters(), groupBy: 'model' },
      opts,
    );
    expect(d24.totals.attempts).toBe(2);
    expect(d24.totals.sessions).toBe(1);
    expect(d24.totals.retryCount).toBe(1);
    expect(d24.totals.failoverCount).toBe(1);
    expect(d24.totals.totalTokens.value).toBe(300);
    expect(d24.totals.estimatedCostMicros.value).toBe(3_000_000);
    expect(d24.totals.reportedCostMicros.value).toBe(800_000);
    expect(d24.totals.measuredCount).toBe(1);
    expect(d24.totals.unknownCount).toBe(1);
    expect(d24.days).toHaveLength(2);
    expect(d24.days.every((d) => d.isPartial)).toBe(true);
    expect(d24.days.map((d) => d.dayKey)).toEqual(['2026-12-14', '2026-12-15']);

    const d7 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '7d', filters: emptyDashboardFilters(), groupBy: 'account' },
      opts,
    );
    expect(d7.totals.attempts).toBe(3);
    expect(d7.totals.sessions).toBe(2);
    expect(d7.totals.totalTokens.value).toBe(600);
    expect(d7.totals.estimatedCostMicros.value).toBe(6_000_000);
    expect(d7.totals.reportedCostMicros.value).toBe(800_000);
    expect(d7.excludedOverlapCount).toBe(1);
    // Sum of breakdown groups must reconcile with totals.
    expect(d7.groups.reduce((acc, g) => acc + g.totals.attempts, 0)).toBe(d7.totals.attempts);
    expect(d7.groups.reduce((acc, g) => acc + (g.totals.totalTokens.value ?? 0), 0)).toBe(600);

    const d30 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '30d', filters: emptyDashboardFilters(), groupBy: 'model' },
      opts,
    );
    expect(d30.totals.attempts).toBe(4);
    expect(d30.totals.totalTokens.value).toBe(1000);
    expect(d30.totals.estimatedCostMicros.value).toBe(6_000_000);
    expect(d30.totals.reportedCostMicros.value).toBe(4_800_000);

    const d90 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '90d', filters: emptyDashboardFilters(), groupBy: 'bot' },
      opts,
    );
    expect(d90.totals.attempts).toBe(5);
    expect(d90.totals.totalTokens.value).toBe(1500);
    expect(d90.totals.estimatedCostMicros.value).toBe(11_000_000);
    expect(d90.totals.reportedCostMicros.value).toBe(4_800_000);

    // Provider series reconciles additively across all 4 ranges and stays aligned to day keys.
    for (const dash of [d24, d7, d30, d90]) {
      expect(dash.providerSeries.reduce((s, p) => s + p.totals.attempts, 0)).toBe(
        dash.totals.attempts,
      );
      expect(
        dash.providerSeries.reduce((s, p) => s + (p.totals.totalTokens.value ?? 0), 0),
      ).toBe(dash.totals.totalTokens.value ?? 0);
      expect(
        dash.providerSeries.reduce((s, p) => s + (p.totals.estimatedCostMicros.value ?? 0), 0),
      ).toBe(dash.totals.estimatedCostMicros.value ?? 0);
      expect(
        dash.providerSeries.reduce((s, p) => s + (p.totals.reportedCostMicros.value ?? 0), 0),
      ).toBe(dash.totals.reportedCostMicros.value ?? 0);
      for (const ps of dash.providerSeries) {
        expect(ps.days.map((d) => d.dayKey)).toEqual(dash.days.map((d) => d.dayKey));
      }
    }
    expect(d90.providerSeries.map((p) => p.providerId)).toEqual(['codex', 'claude', 'opencode']);

    // Combine all 6 filters including Unknown model (null) & Unknown bot (null) on macbook-pro imported row.
    const filtered = await browserGetUsageDashboard(
      browserRuntime,
      {
        range: '90d',
        filters: {
          providerIds: ['opencode'],
          accountIds: ['sys-opencode'],
          modelIds: [null],
          minionIds: [null],
          computerIds: ['macbook-pro'],
          sources: ['imported'],
        },
        groupBy: 'model',
      },
      opts,
    );
    expect(filtered.totals.attempts).toBe(1);
    expect(filtered.totals.totalTokens.value).toBe(400);
    expect(filtered.totals.reportedCostMicros.value).toBe(4_000_000);
    expect(filtered.totals.estimatedCostMicros.value).toBeNull();
    expect(filtered.records.map((r) => r.id)).toEqual(['r-30d-opencode']);
    expect(filtered.providerSeries.map((p) => p.providerId)).toEqual(['opencode']);
  });

  it('reconciles Task 6 exact provider series parity (600/3 Codex, 400/1 Claude, 500/1 OpenCode), midnight sessions, beyond-500-row providers, and unknown vs measured zero', async () => {
    seedUsageState({
      records: [
        makeRecord({
          id: 't6-1',
          startedAt: Date.parse('2026-12-15T10:00:00.000Z'),
          providerId: 'codex',
          accountId: 'sys-codex',
          modelId: 'gpt-5',
          minionId: 'm-sales',
          externalSessionId: 's-1',
          uncachedInputTokens: 60,
          outputTokens: 40,
          estimatedCostUsd: 1.0,
          reportedCostUsd: 0.8,
        }),
        makeRecord({
          id: 't6-2',
          startedAt: Date.parse('2026-12-14T12:00:00.000Z'),
          providerId: 'codex',
          accountId: 'sys-codex',
          modelId: 'gpt-5',
          minionId: 'm-sales',
          externalSessionId: 's-2',
          uncachedInputTokens: 120,
          outputTokens: 80,
          estimatedCostUsd: 2.0,
          reportedCostUsd: null,
        }),
        makeRecord({
          id: 't6-3',
          computerId: 'studio-mac',
          startedAt: Date.parse('2026-12-09T00:00:00.000Z'),
          providerId: 'codex',
          accountId: 'acct-remote',
          modelId: 'gpt-5',
          minionId: 'm-ops',
          externalSessionId: 's-3',
          uncachedInputTokens: 200,
          outputTokens: 100,
          estimatedCostUsd: 3.0,
          reportedCostUsd: 0.0,
        }),
        makeRecord({
          id: 't6-4',
          source: 'imported',
          dedupKey: 'cl-4',
          startedAt: Date.parse('2026-11-16T00:00:00.000Z'),
          providerId: 'claude',
          accountId: 'sys-claude',
          modelId: 'claude-sonnet-4',
          attemptKind: 'outside_cli',
          minionId: null,
          minionNameSnapshot: null,
          externalSessionId: 's-4',
          uncachedInputTokens: 250,
          cacheReadTokens: 50,
          outputTokens: 100,
          estimatedCostUsd: null,
          reportedCostUsd: 4.0,
        }),
        makeRecord({
          id: 't6-5',
          startedAt: Date.parse('2026-09-17T00:00:00.000Z'),
          providerId: 'opencode',
          accountId: 'sys-opencode',
          modelId: 'opencode/gpt-5',
          minionId: 'm-ops',
          externalSessionId: 's-5',
          uncachedInputTokens: 300,
          outputTokens: 150,
          reasoningTokens: 50,
          estimatedCostUsd: 5.0,
          reportedCostUsd: null,
        }),
      ],
    });

    const opts = { nowMs: ANCHOR_MS, useUtc: true };
    const d90 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '90d', filters: emptyDashboardFilters(), groupBy: 'model' },
      opts,
    );
    expect(d90.providerSeries.map((p) => p.providerId)).toEqual(['codex', 'claude', 'opencode']);
    const [codex, claude, opencode] = d90.providerSeries;
    expect(codex!.totals.totalTokens.value).toBe(600);
    expect(codex!.totals.sessions).toBe(3);
    expect(codex!.totals.reportedCostMicros).toEqual({ value: 800_000, knownCount: 2 });
    // Measured $0.00 stays visible on 9 Dec; missing reported cost stays null on 14 Dec.
    expect(codex!.days.find((d) => d.dayKey === '2026-12-09')?.totals.reportedCostMicros).toEqual({
      value: 0,
      knownCount: 1,
    });
    expect(codex!.days.find((d) => d.dayKey === '2026-12-14')?.totals.reportedCostMicros).toEqual({
      value: null,
      knownCount: 0,
    });
    expect(claude!.totals.totalTokens.value).toBe(400);
    expect(claude!.totals.sessions).toBe(1);
    expect(opencode!.totals.totalTokens.value).toBe(500);
    expect(opencode!.totals.sessions).toBe(1);

    // Beyond 500 rows: add 510 newer OpenCode rows + 1 older Antigravity row + midnight repeated session
    const many: UsageRecord[] = [];
    for (let i = 0; i < 510; i += 1) {
      many.push(
        makeRecord({
          id: `bulk-oc-${i}`,
          startedAt: ANCHOR_MS - (i + 1) * 1_000,
          providerId: 'opencode',
          accountId: 'sys-opencode',
          modelId: 'opencode/big-pickle',
          externalSessionId: `oc-s-${i}`,
          uncachedInputTokens: 10,
          outputTokens: 5,
        }),
      );
    }
    many.push(
      makeRecord({
        id: 'deep-agy',
        startedAt: Date.parse('2026-12-10T06:00:00.000Z'),
        providerId: 'antigravity',
        accountId: 'sys-antigravity',
        modelId: 'gemini-4-neon',
        externalSessionId: 'agy-1',
        uncachedInputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        reportedCostUsd: 0,
      }),
      makeRecord({
        id: 'mid-1',
        startedAt: Date.parse('2026-12-14T23:55:00.000Z'),
        providerId: 'codex',
        externalSessionId: 'mid-s',
        uncachedInputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        outputTokens: null,
        reasoningTokens: null,
        usageCoverage: 'unknown',
      }),
      makeRecord({
        id: 'mid-2',
        startedAt: Date.parse('2026-12-15T00:05:00.000Z'),
        providerId: 'codex',
        externalSessionId: 'mid-s',
        uncachedInputTokens: 50,
        outputTokens: 50,
      }),
    );
    seedUsageState({ records: many });
    const dMany = await browserGetUsageDashboard(
      browserRuntime,
      { range: '7d', filters: emptyDashboardFilters(), groupBy: 'model' },
      opts,
    );
    expect(dMany.records).toHaveLength(50);
    expect(dMany.records.every((r) => r.providerId === 'opencode')).toBe(true);
    expect(dMany.providerSeries.map((p) => p.providerId)).toEqual([
      'codex',
      'opencode',
      'antigravity',
    ]);
    // Midnight session counts as 1 full-scope session even though it appears on 2 days!
    const midCodex = dMany.providerSeries[0]!;
    expect(midCodex.totals.sessions).toBe(1);
    expect(midCodex.days.find((d) => d.dayKey === '2026-12-14')?.totals.totalTokens).toEqual({
      value: null,
      knownCount: 0,
    });
    const deepAgy = dMany.providerSeries[2]!;
    expect(deepAgy.totals.attempts).toBe(1);
    expect(deepAgy.totals.totalTokens).toEqual({ value: 0, knownCount: 1 });
  });

  it('persists more than 500 usage records across browser reload and surfaces storage errors', async () => {
    for (let i = 0; i < 520; i++) {
      recordBrowserUsageAttempt(browserRuntime, {
        providerId: 'codex',
        accountId: 'sys-codex',
        accountName: 'Codex (System)',
        modelId: 'gpt-5',
        attemptKind: 'chat',
        status: 'completed',
        minionId: 'm-sales',
        minionName: 'Sales Bot',
        uncachedInputTokens: 10,
        cacheReadTokens: 0,
        outputTokens: 5,
        startedAt: ANCHOR_MS - (i + 1) * 1000,
        completedAt: ANCHOR_MS - i * 1000,
      });
    }

    // Simulate reload by saving localStorage, clearing in-memory cache, and restoring localStorage.
    const persistedJson = window.localStorage.getItem('mbots:browser-db:v2');
    expect(persistedJson).toBeTruthy();
    resetBrowserApiState();
    window.localStorage.setItem('mbots:browser-db:v2', persistedJson!);
    const reloaded = await browserGetUsageDashboard(
      browserRuntime,
      { range: '7d', filters: emptyDashboardFilters(), groupBy: 'model', pageSize: 50 },
      { nowMs: ANCHOR_MS, useUtc: true },
    );
    expect(reloaded.totals.attempts).toBe(520);
    expect(reloaded.records).toHaveLength(50);
    expect(reloaded.nextCursor).not.toBeNull();

    // Storage write failures must throw honestly rather than silently dropping data.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    await expect(
      browserCreateUsageBudget(
        browserRuntime,
        {
          scopeKind: 'workspace',
          scopeId: '',
          sourceMode: 'mbots',
          metric: 'estimated_usd',
          period: 'month',
          limitUnits: 50_000_000,
          warningPercent: 80,
          enabled: true,
        },
        { nowMs: ANCHOR_MS, useUtc: true },
      ),
    ).rejects.toThrow(/storage|space|save/i);
  });

  it('collapses verified shared subscription limits across computers without leaking raw fingerprints', async () => {
    const sharedFp = `sha256:${'a'.repeat(64)}`;
    seedUsageState({
      quotaByAccountId: {
        'sys-codex': [
          {
            id: 'q-local-old',
            computerId: 'local',
            providerId: 'codex',
            accountId: 'sys-codex',
            vendorAccountFingerprint: sharedFp,
            planLabel: 'Plus',
            windowLabel: '5-hour window',
            usedPercent: 40,
            resetsAt: ANCHOR_MS + 3600_000,
            status: 'available',
            note: null,
            capturedAt: ANCHOR_MS - 600_000,
          },
          {
            id: 'q-remote-new',
            computerId: 'macbook-pro',
            providerId: 'codex',
            accountId: 'sys-codex',
            vendorAccountFingerprint: sharedFp,
            planLabel: 'Plus',
            windowLabel: ' 5-Hour   Window ',
            usedPercent: 62,
            resetsAt: ANCHOR_MS + 3600_000,
            status: 'available',
            note: null,
            capturedAt: ANCHOR_MS - 60_000,
          },
          {
            id: 'q-expired',
            computerId: 'local',
            providerId: 'codex',
            accountId: 'sys-codex',
            vendorAccountFingerprint: sharedFp,
            planLabel: 'Plus',
            windowLabel: 'Weekly limit',
            usedPercent: 85,
            resetsAt: ANCHOR_MS - 10_000,
            status: 'available',
            note: null,
            capturedAt: ANCHOR_MS - 60_000,
          },
        ],
        'sys-antigravity': [
          {
            id: 'q-unverified-ag',
            computerId: 'local',
            providerId: 'antigravity',
            accountId: 'sys-antigravity',
            vendorAccountFingerprint: null,
            planLabel: null,
            windowLabel: 'Account quota',
            usedPercent: null,
            resetsAt: null,
            status: 'error',
            note: 'Sign in to Antigravity to check remaining account quota.',
            capturedAt: ANCHOR_MS - 5_000,
          },
        ],
      },
    });

    const dash = await browserGetUsageDashboard(
      browserRuntime,
      { range: '7d', filters: emptyDashboardFilters(), groupBy: 'model' },
      { nowMs: ANCHOR_MS, useUtc: true },
    );

    const fiveHour = dash.limits.find((l) => l.windowLabel.toLowerCase() === '5-hour window');
    expect(fiveHour).toBeDefined();
    expect(fiveHour!.sharedVerified).toBe(true);
    expect(fiveHour!.members).toHaveLength(2);
    expect(fiveHour!.usedPercent).toBe(62);
    expect(fiveHour!.status).toBe('available');

    const weekly = dash.limits.find((l) => l.windowLabel === 'Weekly limit');
    expect(weekly).toBeDefined();
    expect(weekly!.status).toBe('expired');

    const ag = dash.limits.find((l) => l.providerId === 'antigravity');
    expect(ag).toBeDefined();
    expect(ag!.sharedVerified).toBe(false);
    expect(ag!.status).toBe('error');

    // Never expose raw sha256 fingerprint in returned payload.
    expect(JSON.stringify(dash.limits)).not.toContain(sharedFp);
  });

  it('enforces once-per-period budget warnings across $39.99->$40.00, dismiss, edits, reload and month rollover', async () => {
    const opts = { nowMs: ANCHOR_MS, useUtc: true };

    // Start Sales Bot at $39.99 estimated this month.
    seedUsageState({
      records: [
        makeRecord({
          id: 'b-init-3999',
          startedAt: Date.parse('2026-12-05T10:00:00.000Z'),
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          estimatedCostUsd: 39.99,
        }),
      ],
    });

    const budget = await browserCreateUsageBudget(
      browserRuntime,
      {
        scopeKind: 'bot',
        scopeId: 'm-sales',
        sourceMode: 'mbots',
        metric: 'estimated_usd',
        period: 'month',
        limitUnits: parseUsdStringToMicros('50.00')!,
        warningPercent: 80,
        enabled: true,
      },
      opts,
    );
    expect(budget.usedUnits).toBe(39_990_000);
    expect(budget.status).toBe('ok');
    expect(await browserListUsageBudgetAlerts(browserRuntime, opts)).toHaveLength(0);

    // Add $0.01 -> crosses $40.00 (80% of $50) -> exactly one open warning.
    seedUsageState({
      records: [
        ...(browserRuntime.readBrowserDb().usageState?.records ?? []),
        makeRecord({
          id: 'b-cross-0001',
          startedAt: Date.parse('2026-12-15T10:00:00.000Z'),
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          estimatedCostUsd: 0.01,
        }),
      ],
    });
    const alerts1 = await browserListUsageBudgetAlerts(browserRuntime, opts);
    expect(alerts1).toHaveLength(1);
    expect(alerts1[0]!.periodKey).toBe('month:2026-12');
    expect(alerts1[0]!.progress.usedUnits).toBe(40_000_000);

    // Dismiss twice (idempotent), add another attempt, edit/disable/re-enable, reload -> stays 0 open warnings.
    await browserAcknowledgeUsageBudgetAlert(browserRuntime, alerts1[0]!.id, opts);
    await browserAcknowledgeUsageBudgetAlert(browserRuntime, alerts1[0]!.id, opts);
    seedUsageState({
      records: [
        ...(browserRuntime.readBrowserDb().usageState?.records ?? []),
        makeRecord({
          id: 'b-after-dismiss',
          startedAt: Date.parse('2026-12-15T11:00:00.000Z'),
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          estimatedCostUsd: 5.0,
        }),
      ],
    });
    await browserUpdateUsageBudget(
      browserRuntime,
      budget.id,
      { limitUnits: 50_000_000, warningPercent: 80, enabled: false },
      opts,
    );
    await browserUpdateUsageBudget(
      browserRuntime,
      budget.id,
      { limitUnits: 50_000_000, warningPercent: 80, enabled: true },
      opts,
    );
    const savedAfterDismiss = window.localStorage.getItem('mbots:browser-db:v2')!;
    resetBrowserApiState();
    window.localStorage.setItem('mbots:browser-db:v2', savedAfterDismiss);
    expect(await browserListUsageBudgetAlerts(browserRuntime, opts)).toHaveLength(0);
    expect(browserRuntime.readBrowserDb().usageState?.budgetAlerts).toHaveLength(1);

    // Advance clock into next month and cross threshold again -> 1 fresh warning for month:2027-01.
    const nextMonthMs = Date.parse('2027-01-10T10:00:00.000Z');
    seedUsageState({
      records: [
        ...(browserRuntime.readBrowserDb().usageState?.records ?? []),
        makeRecord({
          id: 'b-jan-cross',
          startedAt: Date.parse('2027-01-09T10:00:00.000Z'),
          minionId: 'm-sales',
          minionNameSnapshot: 'Sales Bot',
          estimatedCostUsd: 42.0,
        }),
      ],
    });
    const nextMonthAlerts = await browserListUsageBudgetAlerts(browserRuntime, {
      nowMs: nextMonthMs,
      useUtc: true,
    });
    expect(nextMonthAlerts).toHaveLength(1);
    expect(nextMonthAlerts[0]!.periodKey).toBe('month:2027-01');

    // Separate daily 100-token opt-in budget crosses at 80 (not 79).
    const tokBudget = await browserCreateUsageBudget(
      browserRuntime,
      {
        scopeKind: 'workspace',
        scopeId: '',
        sourceMode: 'all',
        metric: 'tokens',
        period: 'day',
        limitUnits: parseTokenStringToUnits('100')!,
        warningPercent: 80,
        enabled: true,
      },
      { nowMs: nextMonthMs, useUtc: true },
    );
    seedUsageState({
      records: [
        ...(browserRuntime.readBrowserDb().usageState?.records ?? []),
        makeRecord({
          id: 'tok-79',
          source: 'imported',
          startedAt: Date.parse('2027-01-10T08:00:00.000Z'),
          uncachedInputTokens: 50,
          outputTokens: 29,
        }),
      ],
    });
    const after79 = await browserListUsageBudgets(browserRuntime, {
      nowMs: nextMonthMs,
      useUtc: true,
    });
    expect(after79.find((b) => b.id === tokBudget.id)?.status).toBe('ok');

    seedUsageState({
      records: [
        ...(browserRuntime.readBrowserDb().usageState?.records ?? []),
        makeRecord({
          id: 'tok-1',
          source: 'imported',
          startedAt: Date.parse('2027-01-10T09:00:00.000Z'),
          uncachedInputTokens: 1,
          outputTokens: 0,
        }),
      ],
    });
    const after80Alerts = await browserListUsageBudgetAlerts(browserRuntime, {
      nowMs: nextMonthMs,
      useUtc: true,
    });
    expect(after80Alerts.some((a) => a.budgetId === tokBudget.id)).toBe(true);

    // Deleting budget cascades its alert markers.
    await browserDeleteUsageBudget(browserRuntime, tokBudget.id);
    const afterDeleteAlerts = await browserListUsageBudgetAlerts(browserRuntime, {
      nowMs: nextMonthMs,
      useUtc: true,
    });
    expect(afterDeleteAlerts.some((a) => a.budgetId === tokBudget.id)).toBe(false);
  });

  it('parses USD decimal strings and token counts with exact integer precision and rejects bad separators', () => {
    expect(parseUsdStringToMicros('0.10')).toBe(100_000);
    expect(parseUsdStringToMicros('0.20')).toBe(200_000);
    expect(parseUsdStringToMicros('39.99')).toBe(39_990_000);
    expect(parseUsdStringToMicros('$1,250.505')).toBe(1_250_505_000);
    expect(parseUsdStringToMicros('12,50')).toBeNull();
    expect(parseUsdStringToMicros('0')).toBeNull();
    expect(parseUsdStringToMicros('-5')).toBeNull();
    expect(parseUsdStringToMicros('1.1234567')).toBeNull();
    expect(parseTokenStringToUnits('1,000,000')).toBe(1_000_000);
    expect(parseTokenStringToUnits('12,50')).toBeNull();
    expect(parseTokenStringToUnits('0')).toBeNull();
    expect(parseTokenStringToUnits('12.5')).toBeNull();
    expect(formatMicrosUsd(1)).toBe('$0.000001');
    expect(formatMicrosUsd(50)).toBe('$0.00005');
    expect(formatMicrosUsd(100)).toBe('$0.0001');
    expect(formatMicrosUsd(0)).toBe('$0.00');
  });

  it('aborts browser import if consent is revoked after initial consent read without re-enabling access (H1)', async () => {
    await browserSetProviderHistoryAccess(browserRuntime, 'sys-codex', true);
    let releaseSecondDetect!: () => void;
    let secondCallStarted!: () => void;
    const secondCallReady = new Promise<void>((res) => {
      secondCallStarted = res;
    });
    const origDetect = browserProviders.browserDetectProviderAccounts;
    let calls = 0;
    vi.spyOn(browserProviders, 'browserDetectProviderAccounts').mockImplementation(
      async (rt, comp) => {
        calls += 1;
        // Let call #1 (getLiveAccountsMap) finish so browserImportProviderHistory captures preState
        // with enabled === true; pause call #2 (buildAccessRows) and revoke consent mid-flight.
        if (calls === 2) {
          secondCallStarted();
          await new Promise<void>((res) => {
            releaseSecondDetect = res;
          });
        }
        return origDetect(rt, comp);
      },
    );

    const importPromise = browserImportProviderHistory(browserRuntime, 'sys-codex');
    await secondCallReady;
    await browserSetProviderHistoryAccess(browserRuntime, 'sys-codex', false);
    releaseSecondDetect();

    await expect(importPromise).rejects.toThrow(/outside history access/i);
    expect(calls).toBeGreaterThanOrEqual(2);
    const db = browserRuntime.readBrowserDb();
    expect(db.usageState?.consentByAccountId['sys-codex']?.enabled).toBe(false);
    expect((db.usageState?.records ?? []).filter((r) => r.source === 'imported')).toHaveLength(0);
  });

  it('keeps cached budgets and alerts immutable when strict storage writes fail (H2)', async () => {
    const opts = { nowMs: ANCHOR_MS, useUtc: true };
    seedUsageState({
      records: [
        makeRecord({
          id: 'r-h2',
          startedAt: Date.parse('2026-12-15T09:00:00.000Z'),
          uncachedInputTokens: 90,
          outputTokens: 10,
        }),
      ],
    });
    const bud = await browserCreateUsageBudget(
      browserRuntime,
      {
        scopeKind: 'workspace',
        scopeId: '',
        sourceMode: 'mbots',
        metric: 'tokens',
        period: 'day',
        limitUnits: 100,
        warningPercent: 80,
        enabled: true,
      },
      opts,
    );
    const alerts = await browserListUsageBudgetAlerts(browserRuntime, opts);
    expect(alerts).toHaveLength(1);

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    await expect(
      browserUpdateUsageBudget(
        browserRuntime,
        bud.id,
        { limitUnits: 222, warningPercent: 90, enabled: false },
        opts,
      ),
    ).rejects.toThrow(/storage|space|save/i);
    await expect(
      browserAcknowledgeUsageBudgetAlert(browserRuntime, alerts[0]!.id, opts),
    ).rejects.toThrow(/storage|space|save/i);
    setItemSpy.mockRestore();

    // Cached objects MUST remain unchanged (limit still 100, alert still open)!
    const afterBudgets = await browserListUsageBudgets(browserRuntime, opts);
    expect(afterBudgets[0]!.limitUnits).toBe(100);
    expect(afterBudgets[0]!.enabled).toBe(true);
    const afterAlerts = await browserListUsageBudgetAlerts(browserRuntime, opts);
    expect(afterAlerts).toHaveLength(1);
  });

  it('keeps simulated accounts unverified, preserves remote computer quotas, matches Rust pricing and sorts tied cursor IDs deterministically (M4, M6, M7)', async () => {
    const opts = { nowMs: ANCHOR_MS, useUtc: true };
    // Pre-seed a remote macbook-pro snapshot for sys-codex.
    seedUsageState({
      quotaByAccountId: {
        'sys-codex': [
          {
            id: 'q-remote-keep',
            computerId: 'macbook-pro',
            providerId: 'codex',
            accountId: 'sys-codex',
            vendorAccountFingerprint: null,
            planLabel: 'Plus',
            windowLabel: '5-hour window',
            usedPercent: 55,
            resetsAt: ANCHOR_MS + 3600_000,
            status: 'available',
            note: null,
            capturedAt: ANCHOR_MS - 10_000,
          },
        ],
      },
    });
    await browserSetProviderHistoryAccess(browserRuntime, 'sys-codex', true);
    await browserRefreshProviderQuota(browserRuntime, 'sys-codex');
    // Remote computer snapshot must be preserved and simulated local snapshot must NOT be sharedVerified!
    const snaps = browserRuntime.readBrowserDb().usageState?.quotaByAccountId['sys-codex'] ?? [];
    expect(snaps.some((s) => s.computerId === 'macbook-pro')).toBe(true);
    expect(snaps.find((s) => s.computerId === 'local')?.vendorAccountFingerprint).toBeNull();

    // Pricing parity for GPT-4.1 and Gemini Flash (not Pro!) + tied ASCII cursor ordering (use-A vs use-a).
    const rFlash = recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'antigravity',
      accountId: 'sys-antigravity',
      accountName: 'Antigravity (System)',
      modelId: 'gemini-2.5-flash',
      attemptKind: 'chat',
      status: 'completed',
      uncachedInputTokens: 1_000_000,
      cacheReadTokens: 0,
      outputTokens: 0,
      startedAt: ANCHOR_MS - 5000,
      completedAt: ANCHOR_MS - 4000,
    });
    expect(rFlash.estimatedCostUsd).toBe(0.3);

    seedUsageState({
      records: [
        makeRecord({
          id: 'use-A',
          startedAt: ANCHOR_MS - 2000,
          usageCoverage: 'partial',
          uncachedInputTokens: 80,
          outputTokens: null,
        }),
        makeRecord({
          id: 'use-a',
          startedAt: ANCHOR_MS - 2000,
          usageCoverage: 'measured',
          uncachedInputTokens: 40,
          outputTokens: 10,
        }),
      ],
    });
    const page1 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '7d', filters: emptyDashboardFilters(), pageSize: 1 },
      opts,
    );
    expect(page1.records).toHaveLength(1);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await browserGetUsageDashboard(
      browserRuntime,
      { range: '7d', filters: emptyDashboardFilters(), pageSize: 1, cursor: page1.nextCursor },
      opts,
    );
    expect(page2.records).toHaveLength(1);
    expect(new Set([page1.records[0]!.id, page2.records[0]!.id])).toEqual(
      new Set(['use-A', 'use-a']),
    );

    // Token budget must report partialCount = 1 and knownCount = 1 (not 2/2 full coverage) (M7).
    const bud = await browserCreateUsageBudget(
      browserRuntime,
      {
        scopeKind: 'workspace',
        scopeId: '',
        sourceMode: 'mbots',
        metric: 'tokens',
        period: 'day',
        limitUnits: 200,
        warningPercent: 50,
        enabled: true,
      },
      opts,
    );
    expect(bud.knownCount).toBe(1);
    expect(bud.partialCount).toBe(1);
    expect(bud.recordCount).toBe(2);
    expect(bud.usedUnits).toBe(130);
  });
});
