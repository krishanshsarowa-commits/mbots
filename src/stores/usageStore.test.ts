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

    // Drill-down setFilters with keepDay recomputes range-wide trend for new filters AND preserves active day/anchor (H3/M3).
    const activeDayKey = withCursor.days[withCursor.days.length - 1]!.dayKey;
    useUsageStore.setState((s) => ({
      query: { ...s.query, day: activeDayKey },
    }));
    vi.restoreAllMocks();
    const filteredTrendDash: usageApi.UsageDashboard = {
      ...withCursor,
      days: withCursor.days.map((d) =>
        d.dayKey === activeDayKey
          ? { ...d, totals: { ...d.totals, attempts: 2 } }
          : { ...d, totals: { ...d.totals, attempts: 0 } },
      ),
    };
    const spy = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(filteredTrendDash)
      .mockResolvedValueOnce(withCursor);
    await useUsageStore.getState().setFilters(
      { ...usageApi.emptyDashboardFilters(), providerIds: ['codex'] },
      { keepDay: true, keepAnchor: true },
    );
    expect(spy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ day: null, asOfMs: withCursor.window.asOfMs }),
    );
    expect(spy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ day: activeDayKey, asOfMs: withCursor.window.asOfMs }),
    );
    expect(
      useUsageStore.getState().trendDays.find((d) => d.dayKey === activeDayKey)?.totals.attempts,
    ).toBe(2);
  });

  it('blocks pagination during transitioning or failed replacement dashboard queries and binds pages to originating snapshot (H2)', async () => {
    const baseDash = await usageApi.getUsageDashboard({
      range: '7d',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const page1Dash: usageApi.UsageDashboard = {
      ...baseDash,
      records: [
        {
          id: 'rec-old-1',
          source: 'mbots',
          computerId: 'local',
          computerLabel: 'This computer',
          providerId: 'codex',
          accountId: 'sys-codex',
          accountNameSnapshot: 'Codex (System)',
          modelId: 'gpt-5',
          attemptKind: 'chat',
          attemptNumber: 1,
          status: 'completed',
          minionId: null,
          minionNameSnapshot: null,
          uncachedInputTokens: 10,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 10,
          reasoningTokens: 0,
          totalTokens: 20,
          usageCoverage: 'measured',
          estimatedCostMicros: 100,
          estimatedCacheSavingsMicros: null,
          reportedCostMicros: null,
          pricingVersion: '2026-12-v1',
          startedAt: 1000,
          completedAt: 1100,
          durationMs: 100,
        },
      ],
      nextCursor: { startedAt: 1000, id: 'rec-old-1' },
      groups: [
        {
          key: 'g1',
          filterValue: 'gpt-5',
          label: 'gpt-5',
          secondaryLabel: 'Codex',
          providerId: 'codex',
          computerId: null,
          isUnknown: false,
          isUnavailable: false,
          totals: baseDash.totals,
        },
      ],
      groupCount: 2,
    };

    let resolveReplacement!: (val: usageApi.UsageDashboard) => void;
    const replacementDash: usageApi.UsageDashboard = {
      ...baseDash,
      records: [],
      nextCursor: null,
      groups: [],
      groupCount: 0,
    };
    const spy = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(page1Dash)
      .mockReturnValueOnce(new Promise((res) => { resolveReplacement = res; }))
      .mockRejectedValueOnce(new Error('temporary read failure'));

    await useUsageStore.getState().loadDashboard({ range: '30d' });
    expect(useUsageStore.getState().dashboard?.nextCursor).toEqual({ startedAt: 1000, id: 'rec-old-1' });

    // Start replacement query (range: '24h') and try to paginate while it is in-flight -> MUST be blocked!
    const pReplace = useUsageStore.getState().setRange('24h');
    await useUsageStore.getState().loadMoreRecords();
    await useUsageStore.getState().loadMoreGroups();
    expect(spy).toHaveBeenCalledTimes(2); // Only initial + replacement, zero pagination calls!

    resolveReplacement(replacementDash);
    await pReplace;
    expect(useUsageStore.getState().dashboard?.records).toHaveLength(0);

    // Also verify pagination stays blocked if a replacement query fails while previous dashboard stays rendered.
    vi.restoreAllMocks();
    const spy2 = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(page1Dash)
      .mockRejectedValueOnce(new Error('db busy'));
    await useUsageStore.getState().loadDashboard({ range: '30d' });
    await expect(useUsageStore.getState().setRange('24h')).rejects.toThrow(/db busy/i);
    await useUsageStore.getState().loadMoreRecords();
    await useUsageStore.getState().loadMoreGroups();
    expect(spy2).toHaveBeenCalledTimes(2); // Zero pagination calls against mismatched snapshot!
  });

  it('clears aged-out active day automatically on midnight rollover refresh (M3)', async () => {
    const baseDash = await usageApi.getUsageDashboard({
      range: '24h',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const oldDayKey = '2026-12-01';
    useUsageStore.setState({
      dashboard: baseDash,
      trendDays: baseDash.days,
      query: { ...useUsageStore.getState().query, range: '24h', day: oldDayKey },
    });

    const spy = vi.spyOn(usageApi, 'getUsageDashboard').mockResolvedValueOnce(baseDash);
    await useUsageStore.getState().loadDashboard({ asOfMs: null });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(useUsageStore.getState().query.day).toBeNull();
    expect(useUsageStore.getState().trendDays).toEqual(baseDash.days);
  });

  it('preserves committed budget save when post-mutation alert refresh fails (M4)', async () => {
    vi.spyOn(usageApi, 'listUsageBudgetAlerts').mockRejectedValueOnce(
      new Error('Budget check unavailable.'),
    );
    const saved = await useUsageStore.getState().saveBudget({
      input: {
        scopeKind: 'workspace',
        scopeId: '',
        sourceMode: 'mbots',
        metric: 'estimated_usd',
        period: 'month',
        limitUnits: 10_000_000,
        warningPercent: 80,
        enabled: true,
      },
    });
    expect(saved.id).toBeTruthy();
    expect(useUsageStore.getState().budgets.some((b) => b.id === saved.id)).toBe(true);
    expect(useUsageStore.getState().alertsError).toBe('Budget check unavailable.');
  });

  it('retains active facet search across filter selection so Load more uses the searched offset (M6)', async () => {
    const baseDash = await usageApi.getUsageDashboard({
      range: '90d',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const searchedDash: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        models: {
          options: [
            { value: 'gpt-4.1', label: 'gpt-4.1', secondaryLabel: 'Codex', count: 2, isUnknown: false },
          ],
          hasMore: true,
          totalOptions: 2,
        },
      },
    };
    const nextPageDash: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        models: {
          options: [
            { value: 'gpt-5', label: 'gpt-5', secondaryLabel: 'Codex', count: 5, isUnknown: false },
          ],
          hasMore: false,
          totalOptions: 2,
        },
      },
    };
    const spy = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(baseDash)
      .mockResolvedValueOnce(searchedDash)
      .mockResolvedValueOnce(searchedDash)
      .mockResolvedValueOnce(nextPageDash);

    await useUsageStore.getState().loadDashboard({ range: '90d' });
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 0 });
    expect(useUsageStore.getState().activeFacetSearch).toEqual({ field: 'model', search: 'gpt' });

    // Selecting a filter must preserve the active facet search in the refreshed dashboard query!
    await useUsageStore.getState().setFilters({
      ...usageApi.emptyDashboardFilters(),
      modelIds: ['gpt-4.1'],
    });
    expect(spy).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        facetPage: { field: 'model', search: 'gpt', offset: 0 },
      }),
    );

    // Subsequent Load more appends page 2 using the exact searched length (1)!
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 1 });
    expect(useUsageStore.getState().dashboard?.facets.models.options.map((o) => o.value)).toEqual([
      'gpt-4.1',
      'gpt-5',
    ]);
  });

  it('blocks facet Load more appends while a replacement search is in flight so searches never mix (Review #3 M2)', async () => {
    const baseDash = await usageApi.getUsageDashboard({
      range: '90d',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const unsearchedDash: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        models: {
          options: [
            { value: 'claude-opus-4', label: 'claude-opus-4', secondaryLabel: 'Claude', count: 5, isUnknown: false },
            { value: 'claude-sonnet-4', label: 'claude-sonnet-4', secondaryLabel: 'Claude', count: 4, isUnknown: false },
          ],
          hasMore: true,
          totalOptions: 60,
        },
      },
    };
    const searchedGptDash: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        models: {
          options: [
            { value: 'gpt-5', label: 'gpt-5', secondaryLabel: 'Codex', count: 9, isUnknown: false },
          ],
          hasMore: true,
          totalOptions: 12,
        },
      },
    };
    let resolveSearch!: (val: usageApi.UsageDashboard) => void;
    const spy = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(unsearchedDash)
      .mockReturnValueOnce(new Promise((res) => { resolveSearch = res; }));

    await useUsageStore.getState().loadDashboard({ range: '90d' });
    expect(useUsageStore.getState().appliedFacetSearch).toBeNull();

    // Start replacement search for 'gpt' (offset 0, in flight).
    const pSearch = useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 0 });
    expect(useUsageStore.getState().facetLoading).toBe(true);
    expect(useUsageStore.getState().appliedFacetSearch).toBeNull();

    // Clicking Load more before the replacement search finishes MUST be blocked and MUST NOT cancel pSearch!
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 2 });
    expect(spy).toHaveBeenCalledTimes(2); // Only initial + offset 0 search!

    resolveSearch(searchedGptDash);
    await pSearch;
    expect(useUsageStore.getState().facetLoading).toBe(false);
    expect(useUsageStore.getState().appliedFacetSearch).toEqual({ field: 'model', search: 'gpt' });
    expect(useUsageStore.getState().dashboard?.facets.models.options.map((o) => o.value)).toEqual([
      'gpt-5',
    ]);
  });

  it('tracks applied search provenance per field so switching searchable facets never mixes results (Review #4 M2)', async () => {
    const baseDash = await usageApi.getUsageDashboard({
      range: '90d',
      filters: usageApi.emptyDashboardFilters(),
      groupBy: 'model',
    });
    const gptPage1: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        models: {
          options: [
            { value: 'gpt-5', label: 'gpt-5', secondaryLabel: 'Codex', count: 10, isUnknown: false },
            { value: 'gpt-4.1', label: 'gpt-4.1', secondaryLabel: 'Codex', count: 8, isUnknown: false },
          ],
          hasMore: true,
          totalOptions: 3,
        },
      },
    };
    const accountWorkDash: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        accounts: {
          options: [
            { value: 'acct-work', label: 'Codex · Work', secondaryLabel: 'Codex', count: 12, isUnknown: false },
          ],
          hasMore: false,
          totalOptions: 1,
        },
      },
    };
    const gptPage2: usageApi.UsageDashboard = {
      ...baseDash,
      facets: {
        ...baseDash.facets,
        models: {
          options: [
            { value: 'gpt-5-mini', label: 'gpt-5-mini', secondaryLabel: 'Codex', count: 4, isUnknown: false },
          ],
          hasMore: false,
          totalOptions: 3,
        },
      },
    };
    const spy = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockResolvedValueOnce(baseDash)
      .mockResolvedValueOnce(gptPage1)
      .mockResolvedValueOnce(accountWorkDash)
      .mockResolvedValueOnce(gptPage2);

    await useUsageStore.getState().loadDashboard({ range: '90d' });

    // 1. Search Model for 'gpt' -> Model facet now holds filtered GPT options.
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 0 });
    expect(useUsageStore.getState().appliedFacetSearches).toEqual({ model: 'gpt' });

    // 2. Switch to Account and search 'work' -> Account facet updates while Model provenance stays 'gpt'!
    await useUsageStore.getState().loadFacetOptions({ field: 'account', search: 'work', offset: 0 });
    expect(useUsageStore.getState().appliedFacetSearches).toEqual({ model: 'gpt', account: 'work' });

    // 3. Attempting an unsearched append on Model MUST be blocked (cannot append Claude onto GPT!).
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: null, offset: 2 });
    expect(spy).toHaveBeenCalledTimes(3);
    expect(useUsageStore.getState().dashboard?.facets.models.options.map((o) => o.value)).toEqual([
      'gpt-5',
      'gpt-4.1',
    ]);

    // 4. Appending Model with its true provenance ('gpt') succeeds and appends only GPT page 2!
    await useUsageStore.getState().loadFacetOptions({ field: 'model', search: 'gpt', offset: 2 });
    expect(spy).toHaveBeenCalledTimes(4);
    expect(spy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        facetPage: { field: 'model', search: 'gpt', offset: 2 },
      }),
    );
    expect(useUsageStore.getState().dashboard?.facets.models.options.map((o) => o.value)).toEqual([
      'gpt-5',
      'gpt-4.1',
      'gpt-5-mini',
    ]);
  });

  it('keeps trendProviderSeries paired with trendDays across day drill-down, scope changes, and stale responses (B.07.5 Task 6)', async () => {
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      status: 'completed',
      minionId: 'm-1',
      minionName: 'Bramble',
      uncachedInputTokens: 300,
      cacheReadTokens: 100,
      outputTokens: 100,
      startedAt: Date.now() - 2 * 86_400_000,
    });
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'claude',
      accountId: 'sys-claude',
      accountName: 'Claude Code (System)',
      modelId: 'sonnet',
      attemptKind: 'chat',
      status: 'completed',
      minionId: 'm-2',
      minionName: 'Mochi',
      uncachedInputTokens: 200,
      cacheReadTokens: 0,
      outputTokens: 50,
      startedAt: Math.max(new Date().setHours(0, 0, 1, 0), Date.now() - 3_600_000),
    });

    await useUsageStore.getState().loadDashboard({ range: '7d' });
    const fullDays = useUsageStore.getState().trendDays;
    const fullSeries = useUsageStore.getState().trendProviderSeries;
    expect(fullDays.length).toBe(7);
    expect(fullSeries.map((s) => s.providerId)).toEqual(['codex', 'claude']);
    expect(fullSeries.every((s) => s.days.length === fullDays.length)).toBe(true);

    // Drill down into today -> dashboard narrows to 1 day, while trendDays & trendProviderSeries stay paired on 7d!
    const todayKey = fullDays[fullDays.length - 1]!.dayKey;
    await useUsageStore.getState().setActiveDay(todayKey);
    expect(useUsageStore.getState().dashboard?.days).toHaveLength(1);
    expect(useUsageStore.getState().dashboard?.providerSeries.map((s) => s.providerId)).toEqual([
      'claude',
    ]);
    expect(useUsageStore.getState().trendDays).toHaveLength(7);
    expect(useUsageStore.getState().trendProviderSeries.map((s) => s.providerId)).toEqual([
      'codex',
      'claude',
    ]);

    // Change filter scope to codex only -> BOTH trendDays and trendProviderSeries refresh atomically!
    await useUsageStore.getState().setFilters({
      ...usageApi.emptyDashboardFilters(),
      providerIds: ['codex'],
    });
    expect(useUsageStore.getState().trendProviderSeries.map((s) => s.providerId)).toEqual([
      'codex',
    ]);

    // Delayed older response must never overwrite trendProviderSeries from a newer scope!
    const snapCodex = useUsageStore.getState().dashboard!;
    let resolveStale!: (v: usageApi.UsageDashboard) => void;
    const claudeDash: usageApi.UsageDashboard = {
      ...snapCodex,
      providerSeries: [
        {
          providerId: 'claude',
          totals: snapCodex.totals,
          days: snapCodex.days,
        },
      ],
    };
    vi.spyOn(usageApi, 'getUsageDashboard')
      .mockReturnValueOnce(new Promise((res) => { resolveStale = res; }))
      .mockResolvedValueOnce(claudeDash);

    const pStale = useUsageStore.getState().setRange('30d');
    const pFresh = useUsageStore.getState().setRange('24h');
    await pFresh;
    expect(useUsageStore.getState().trendProviderSeries.map((s) => s.providerId)).toEqual([
      'claude',
    ]);

    resolveStale(snapCodex);
    await pStale;
    expect(useUsageStore.getState().trendProviderSeries.map((s) => s.providerId)).toEqual([
      'claude',
    ]);

    useUsageStore.getState().reset();
    expect(useUsageStore.getState().trendDays).toEqual([]);
    expect(useUsageStore.getState().trendProviderSeries).toEqual([]);
  });

  it('clears previous dashboard and trend data when a filter scope change fails so unrelated financial data never shows under new filters', async () => {
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'claude',
      accountId: 'sys-claude',
      accountName: 'Claude (System)',
      modelId: 'claude-sonnet-4',
      attemptKind: 'chat',
      status: 'completed',
      minionId: 'm-1',
      minionName: 'Mochi',
      uncachedInputTokens: 400,
      cacheReadTokens: 0,
      outputTokens: 100,
      startedAt: Math.max(new Date().setHours(0, 0, 1, 0), Date.now() - 3_600_000),
    });
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      status: 'completed',
      minionId: 'm-2',
      minionName: 'Bramble',
      uncachedInputTokens: 900,
      cacheReadTokens: 0,
      outputTokens: 200,
      startedAt: Date.now() - 1_800_000,
    });

    await useUsageStore.getState().setFilters({
      ...usageApi.emptyDashboardFilters(),
      providerIds: ['claude'],
    });
    expect(useUsageStore.getState().dashboard?.records.every((r) => r.providerId === 'claude')).toBe(true);
    expect(useUsageStore.getState().trendProviderSeries.map((s) => s.providerId)).toEqual(['claude']);

    // Switch filter to Codex while backend fails -> Claude ledger rows and trends MUST NOT remain visible!
    const failOnce = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockRejectedValueOnce(new Error('Usage query failed for Codex'));
    await expect(
      useUsageStore.getState().setFilters({
        ...usageApi.emptyDashboardFilters(),
        providerIds: ['codex'],
      }),
    ).rejects.toThrow(/Usage query failed for Codex/i);

    const failedState = useUsageStore.getState();
    expect(failedState.query.filters.providerIds).toEqual(['codex']);
    expect(failedState.dashboard).toBeNull();
    expect(failedState.trendDays).toEqual([]);
    expect(failedState.trendProviderSeries).toEqual([]);
    expect(failedState.dashboardError).toMatch(/Usage query failed for Codex/i);

    // Retry cleanly loads matching Codex data.
    failOnce.mockRestore();
    await useUsageStore.getState().loadDashboard();
    expect(useUsageStore.getState().dashboard?.records.every((r) => r.providerId === 'codex')).toBe(true);
    expect(useUsageStore.getState().trendProviderSeries.map((s) => s.providerId)).toEqual(['codex']);
  });

  it('clears stale breakdown rows during delayed and rejected dimension switches (Review #2 Medium #3)', async () => {
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      status: 'completed',
      minionId: 'm-1',
      minionName: 'Bramble',
      uncachedInputTokens: 600,
      cacheReadTokens: 0,
      outputTokens: 150,
      startedAt: Date.now() - 1_800_000,
    });

    await useUsageStore.getState().loadDashboard({ range: '7d', groupBy: 'model' });
    expect(useUsageStore.getState().dashboardGroupBy).toBe('model');
    expect(useUsageStore.getState().dashboard?.groups.map((g) => g.filterValue)).toEqual(['gpt-5']);

    // 1. Delayed Account switch: immediately clears Model rows so they cannot be clicked as Account IDs!
    let rejectAccount!: (err: Error) => void;
    const pendingPromise = new Promise<usageApi.UsageDashboard>((_, reject) => {
      rejectAccount = reject;
    });
    const spy = vi.spyOn(usageApi, 'getUsageDashboard').mockReturnValueOnce(pendingPromise);
    const switchPromise = useUsageStore.getState().setGroupBy('account');

    expect(useUsageStore.getState().query.groupBy).toBe('account');
    expect(useUsageStore.getState().dashboardGroupBy).toBeNull();
    expect(useUsageStore.getState().dashboard?.groups).toEqual([]);
    expect(useUsageStore.getState().dashboardLoading).toBe(true);

    // 2. Rejected Account switch: stays cleared with error (never leaves Model rows under Account tab).
    rejectAccount(new Error('Breakdown query failed for account'));
    await expect(switchPromise).rejects.toThrow(/Breakdown query failed for account/i);
    expect(useUsageStore.getState().dashboardGroupBy).toBeNull();
    expect(useUsageStore.getState().dashboard?.groups).toEqual([]);
    expect(useUsageStore.getState().dashboardError).toMatch(/Breakdown query failed for account/i);

    // 3. Recovery loads real Account rows cleanly.
    spy.mockRestore();
    await useUsageStore.getState().loadDashboard();
    expect(useUsageStore.getState().dashboardGroupBy).toBe('account');
    expect(useUsageStore.getState().dashboard?.groups.map((g) => g.filterValue)).toEqual(['sys-codex']);
  });

  it('clears retained 7-day records when selecting a day after a failed dimension switch (Review #3 Medium #1)', async () => {
    vi.useFakeTimers();
    try {
      // Freeze clock at local midday so `now - 1h` always falls on the same local calendar day.
      vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));
      const now = Date.now();
      recordBrowserUsageAttempt(browserRuntime, {
        providerId: 'codex',
        accountId: 'sys-codex',
        accountName: 'Codex (System)',
        modelId: 'gpt-5',
        attemptKind: 'chat',
        status: 'completed',
        minionId: 'm-1',
        minionName: 'Bramble',
        uncachedInputTokens: 500,
        cacheReadTokens: 0,
        outputTokens: 100,
        startedAt: now - 2 * 86_400_000,
      });
      recordBrowserUsageAttempt(browserRuntime, {
        providerId: 'codex',
        accountId: 'sys-codex',
        accountName: 'Codex (System)',
        modelId: 'gpt-5',
        attemptKind: 'chat',
        status: 'completed',
        minionId: 'm-1',
        minionName: 'Bramble',
        uncachedInputTokens: 700,
        cacheReadTokens: 0,
        outputTokens: 150,
        startedAt: now - 3_600_000,
      });

      // 1. Load 7 days of Model data.
      await useUsageStore.getState().loadDashboard({ range: '7d', groupBy: 'model' });
      const initialDash = useUsageStore.getState().dashboard!;
      expect(initialDash.records.length).toBe(2);
      expect(useUsageStore.getState().dashboardDay).toBeNull();
      const targetDay = initialDash.days[initialDash.days.length - 1]!.dayKey;
      expect(initialDash.days[initialDash.days.length - 1]!.totals.attempts).toBe(1);

      // 2. Switch to Account and reject -> dashboardSnapshotQuery cleared, totals/records retained with dashboardDay=null.
      const failAccount = vi
        .spyOn(usageApi, 'getUsageDashboard')
        .mockRejectedValueOnce(new Error('Account breakdown failed'));
      await expect(useUsageStore.getState().setGroupBy('account')).rejects.toThrow(
        /Account breakdown failed/i,
      );
      expect(useUsageStore.getState().dashboard).not.toBeNull();
      expect(useUsageStore.getState().dashboardDay).toBeNull();
      failAccount.mockRestore();

      // 3. Select a specific day on the retained chart -> pending request MUST clear previous 7-day dashboard/records immediately!
      let rejectDay!: (err: Error) => void;
      const pendingDay = new Promise<usageApi.UsageDashboard>((_, reject) => {
        rejectDay = reject;
      });
      const spyDay = vi.spyOn(usageApi, 'getUsageDashboard').mockReturnValueOnce(pendingDay);
      const dayPromise = useUsageStore.getState().setActiveDay(targetDay);

      expect(useUsageStore.getState().query.day).toBe(targetDay);
      expect(useUsageStore.getState().dashboard).toBeNull();
      expect(useUsageStore.getState().dashboardDay).toBeNull();
      expect(useUsageStore.getState().dashboardGroupBy).toBeNull();
      expect(useUsageStore.getState().dashboardLoading).toBe(true);

      // 4. Reject day request -> 7-day records MUST stay cleared indefinitely.
      rejectDay(new Error('Day drill-down failed'));
      await expect(dayPromise).rejects.toThrow(/Day drill-down failed/i);
      expect(useUsageStore.getState().dashboard).toBeNull();
      expect(useUsageStore.getState().dashboardDay).toBeNull();
      expect(useUsageStore.getState().dashboardError).toMatch(/Day drill-down failed/i);

      // 5. Recovery loads only the selected day's record.
      spyDay.mockRestore();
      await useUsageStore.getState().loadDashboard();
      expect(useUsageStore.getState().dashboardDay).toBe(targetDay);
      expect(useUsageStore.getState().dashboard?.records.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
