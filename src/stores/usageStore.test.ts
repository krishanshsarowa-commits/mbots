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
});
