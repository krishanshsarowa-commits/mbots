import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browserRuntime, resetBrowserApiState } from '../lib/api';
import { recordBrowserUsageAttempt } from '../lib/browserUsage';
import * as usageApi from '../lib/usageApi';
import { useUsageStore } from './usageStore';

describe('usageStore (B.06 local records & optional provider history)', () => {
  beforeEach(() => {
    resetBrowserApiState();
    window.localStorage.clear();
    useUsageStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('starts with history access off, records M Bots attempts, skips overlaps and duplicates on double import, and removes only imported rows', async () => {
    // Seed an M Bots chat record on sys-codex.
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      status: 'completed',
      minionId: 'm-1',
      minionName: 'Bramble',
      threadId: 't-1',
      externalSessionId: 'codex-mbots-overlap-1',
      uncachedInputTokens: 420,
      cacheReadTokens: 1500,
      outputTokens: 180,
    });

    const initial = await useUsageStore.getState().loadOverview();
    expect(initial.mbotsTotals.recordCount).toBe(1);
    expect(initial.importedTotals.recordCount).toBe(0);
    expect(initial.historyAccess.every((a) => !a.enabled)).toBe(true);

    // Import must fail while consent is off.
    await expect(useUsageStore.getState().runHistoryImport('sys-codex')).rejects.toThrow(
      /outside history access/i,
    );

    // Enable consent and import overlapping history twice.
    await useUsageStore.getState().toggleHistoryAccess('sys-codex', true);
    const first = await useUsageStore.getState().runHistoryImport('sys-codex');
    expect(first.addedCount).toBe(2);
    expect(first.skippedOverlapCount).toBe(1);
    expect(first.skippedDuplicateCount).toBe(0);

    const second = await useUsageStore.getState().runHistoryImport('sys-codex');
    expect(second.addedCount).toBe(0);
    expect(second.skippedOverlapCount).toBe(1);
    expect(second.skippedDuplicateCount).toBe(2);

    const afterImport = useUsageStore.getState().overview!;
    expect(afterImport.mbotsTotals.recordCount).toBe(1);
    expect(afterImport.importedTotals.recordCount).toBe(2);
    expect(afterImport.combinedTotals.recordCount).toBe(3);

    // Disable access and remove imported data -> M Bots record stays intact.
    await useUsageStore.getState().toggleHistoryAccess('sys-codex', false);
    const removed = await useUsageStore.getState().removeImportedHistory('sys-codex');
    expect(removed.removedCount).toBe(2);

    const afterRemove = useUsageStore.getState().overview!;
    expect(afterRemove.importedTotals.recordCount).toBe(0);
    expect(afterRemove.mbotsTotals.recordCount).toBe(1);
    expect(afterRemove.historyAccess.find((a) => a.accountId === 'sys-codex')?.enabled).toBe(false);
  });

  it('reports Antigravity local history as unsupported while allowing quota check', async () => {
    await useUsageStore.getState().toggleHistoryAccess('sys-antigravity', true);
    const res = await useUsageStore.getState().runHistoryImport('sys-antigravity');
    expect(res.supported).toBe(false);
    expect(res.status).toBe('unsupported');

    const snaps = await useUsageStore.getState().refreshQuota('sys-antigravity');
    expect(snaps.length).toBeGreaterThan(0);
    expect(useUsageStore.getState().overview?.quotaSnapshots.length).toBeGreaterThan(0);
  });

  it('ignores stale out-of-order overview refreshes', async () => {
    let resolveFirst!: (val: usageApi.UsageOverview) => void;
    const firstPromise = new Promise<usageApi.UsageOverview>((res) => {
      resolveFirst = res;
    });
    const realOverview = await usageApi.getUsageOverview();
    const newerOverview: usageApi.UsageOverview = {
      ...realOverview,
      mbotsTotals: { ...realOverview.mbotsTotals, recordCount: 7 },
    };

    const spy = vi
      .spyOn(usageApi, 'getUsageOverview')
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce(newerOverview);

    const p1 = useUsageStore.getState().loadOverview({ sourceFilter: 'mbots' });
    const p2 = useUsageStore.getState().loadOverview({ sourceFilter: 'all' });
    await p2;
    expect(useUsageStore.getState().overview?.mbotsTotals.recordCount).toBe(7);

    resolveFirst({
      ...realOverview,
      mbotsTotals: { ...realOverview.mbotsTotals, recordCount: 1 },
    });
    await p1;
    // Newer response must still win.
    expect(useUsageStore.getState().overview?.mbotsTotals.recordCount).toBe(7);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('discards out-of-order dashboard responses and stale rejections while resetting cursors on filter changes', async () => {
    let resolveFirst!: (val: usageApi.UsageDashboard) => void;
    let rejectStale!: (err: Error) => void;
    const realDash = await usageApi.getUsageDashboard({
      range: '7d',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const newerDash: usageApi.UsageDashboard = {
      ...realDash,
      totals: { ...realDash.totals, attempts: 11 },
      nextCursor: { startedAt: 1000, id: 'c-1' },
    };

    vi.spyOn(usageApi, 'getUsageDashboard')
      .mockReturnValueOnce(new Promise((res) => { resolveFirst = res; }))
      .mockResolvedValueOnce(newerDash)
      .mockReturnValueOnce(new Promise((_, rej) => { rejectStale = rej; }))
      .mockResolvedValueOnce({ ...realDash, totals: { ...realDash.totals, attempts: 4 } });

    const p1 = useUsageStore.getState().loadDashboard({ range: '30d' });
    const p2 = useUsageStore.getState().loadDashboard({ range: '7d' });
    await p2;
    expect(useUsageStore.getState().dashboard?.totals.attempts).toBe(11);

    // Late older response must NOT overwrite newer dashboard.
    resolveFirst({ ...realDash, totals: { ...realDash.totals, attempts: 99 } });
    await p1;
    expect(useUsageStore.getState().dashboard?.totals.attempts).toBe(11);

    // Stale rejection must NOT overwrite newer success or populate dashboardError.
    const p3 = useUsageStore.getState().loadDashboard({ range: '90d' });
    const p4 = useUsageStore.getState().setRange('24h');
    await p4;
    expect(useUsageStore.getState().dashboard?.totals.attempts).toBe(4);
    expect(useUsageStore.getState().query.cursor).toBeNull();

    rejectStale(new Error('stale network timeout'));
    await expect(p3).rejects.toThrow(/stale network timeout/i);
    expect(useUsageStore.getState().dashboard?.totals.attempts).toBe(4);
    expect(useUsageStore.getState().dashboardError).toBeNull();
  });

  it('refreshes dashboard, budgets and alerts on source import/removal when dashboard is active', async () => {
    await useUsageStore.getState().loadDashboard();
    await useUsageStore.getState().loadBudgets();
    await useUsageStore.getState().loadAlerts();

    await useUsageStore.getState().saveBudget({
      input: {
        scopeKind: 'workspace',
        scopeId: '',
        sourceMode: 'all',
        metric: 'tokens',
        period: 'month',
        limitUnits: 100,
        warningPercent: 50,
        enabled: true,
      },
    });
    expect(useUsageStore.getState().alerts).toHaveLength(0);

    await useUsageStore.getState().toggleHistoryAccess('sys-codex', true);
    await useUsageStore.getState().runHistoryImport('sys-codex');
    expect(useUsageStore.getState().dashboard?.totals.attempts).toBeGreaterThanOrEqual(2);
    expect(useUsageStore.getState().alerts.length).toBeGreaterThanOrEqual(1);

    await useUsageStore.getState().removeImportedHistory('sys-codex');
    expect(useUsageStore.getState().dashboard?.totals.attempts).toBe(0);
  });

  it('clears superseded loadingMoreRecords flags, preserves active day on drill-down, and merges facet pages selectively (M1, H3, M5)', async () => {
    const realDash = await usageApi.getUsageDashboard({
      range: '7d',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const withCursor: usageApi.UsageDashboard = {
      ...realDash,
      nextCursor: { startedAt: 1000, id: 'c-1' },
      facets: {
        ...realDash.facets,
        bots: {
          options: [{ value: 'b-keep', label: 'Keep Bot', secondaryLabel: null, count: 3, isUnknown: false }],
          hasMore: false,
          totalOptions: 1,
        },
      },
    };
    let resolvePage!: (val: usageApi.UsageDashboard) => void;
    vi.spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(withCursor)
      .mockReturnValueOnce(new Promise((res) => { resolvePage = res; }))
      .mockResolvedValueOnce({ ...withCursor, nextCursor: null })
      .mockResolvedValueOnce({
        ...realDash,
        facets: {
          ...realDash.facets,
          models: {
            options: [{ value: 'gpt-5', label: 'gpt-5', secondaryLabel: 'Codex', count: 5, isUnknown: false }],
            hasMore: false,
            totalOptions: 1,
          },
          bots: { options: [], hasMore: false, totalOptions: 0 },
        },
      });

    await useUsageStore.getState().loadDashboard();
    const pMore = useUsageStore.getState().loadMoreRecords();
    expect(useUsageStore.getState().loadingMoreRecords).toBe(true);

    // Supersede pagination with range change -> loadingMoreRecords must clear cleanly!
    await useUsageStore.getState().setRange('24h');
    expect(useUsageStore.getState().loadingMoreRecords).toBe(false);
    resolvePage(withCursor);
    await pMore;
    expect(useUsageStore.getState().loadingMoreRecords).toBe(false);

    // Facet page for models must NOT overwrite unrelated facets (bots stays intact)!
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 0 });
    expect(useUsageStore.getState().dashboard?.facets.models.options[0]?.value).toBe('gpt-5');
    expect(useUsageStore.getState().dashboard?.facets.bots.options[0]?.value).toBe('b-keep');

    // Drill-down setFilters with keepDay preserves active day and anchor (H3).
    useUsageStore.setState((s) => ({
      query: { ...s.query, day: '2026-12-15' },
    }));
    vi.restoreAllMocks();
    const spy = vi.spyOn(usageApi, 'getUsageDashboard').mockResolvedValueOnce(withCursor);
    await useUsageStore.getState().setFilters(
      { ...usageApi.emptyDashboardFilters(), providerIds: ['codex'] },
      { keepDay: true, keepAnchor: true },
    );
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ day: '2026-12-15', asOfMs: withCursor.window.asOfMs }),
    );
  });
});
