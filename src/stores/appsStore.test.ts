import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { resetBrowserApiState } from '../lib/api';
import { useAppsStore } from './appsStore';
import { useMinionsStore } from './minionsStore';
import { useRolesStore } from './rolesStore';

describe('appsStore', () => {
  beforeEach(async () => {
    resetBrowserApiState();
    useRolesStore.getState().reset();
    useMinionsStore.getState().reset();
    useAppsStore.getState().reset();
    await useRolesStore.getState().loadRoles();
  });

  it('keeps a confirmed downgrade if a load begun during the save returns last', async () => {
    const store = useAppsStore.getState();
    await store.saveComposioKey('demo-offline-test');
    const { app } = await store.connectComposio({ toolkit: 'gmail', name: 'Gmail' });
    await store.setMinionAppAccess('sales', app.id, 'ask_to_act');
    const stale = await api.listAllMinionAppPermissions();
    let done!: (value: api.MinionAppPermission) => void;
    let load!: (value: api.MinionAppPermission[]) => void;
    const write = vi.spyOn(api, 'setMinionAppPermission').mockImplementationOnce(
      () => new Promise(resolve => { done = resolve; }),
    );
    const read = vi.spyOn(api, 'listAllMinionAppPermissions').mockImplementationOnce(
      () => new Promise(resolve => { load = resolve; }),
    );
    try {
      const saving = store.setMinionAppAccess('sales', app.id, 'read_only');
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      const loading = store.loadApps();
      done({ minionId: 'sales', appId: app.id, accessMode: 'read_only', updatedAt: Date.now() });
      await saving;
      load(stale);
      await loading;
      expect(useAppsStore.getState().permissionsByMinionId.sales?.[app.id]).toBe('read_only');
    } finally {
      write.mockRestore();
      read.mockRestore();
    }
  });

  it('rejects a delayed Direct MCP edit after the connection is removed', async () => {
    const store = useAppsStore.getState();
    const input = { kind: 'mcp_http' as const, name: 'Demo', url: 'https://test.example/mcp' };
    const app = await store.saveDirectMcp(input);
    let done!: (value: api.ConnectedApp) => void;
    const save = vi.spyOn(api, 'saveDirectMcpApp').mockImplementationOnce(
      () => new Promise(resolve => { done = resolve; }),
    );
    try {
      const edit = store.saveDirectMcp({ ...input, id: app.id });
      await store.removeApp(app.id);
      done(app);
      await expect(edit).rejects.toThrow(/removed/i);
      expect(useAppsStore.getState().apps).toHaveLength(0);
    } finally {
      save.mockRestore();
    }
  });

  it('keeps custom Gmail independent of the built-in and its saved key', async () => {
    const store = useAppsStore.getState();
    const custom = await store.saveDirectMcp({ kind: 'mcp_http', name: 'Gmail', url: 'https://test.example/mcp' });
    await store.saveComposioKey('offline-gmail-test');
    const { app } = await store.connectComposio({ toolkit: 'gmail', name: 'Gmail' });
    expect(app.kind).toBe('composio');
    expect(app.id).not.toBe(custom.id);
    await store.saveComposioKey('');
    const apps = useAppsStore.getState().apps;
    expect(apps.find(a => a.id === custom.id)?.status).toBe('connected');
    expect(apps.find(a => a.id === app.id)?.status).toBe('needs_auth');
    await expect(store.testApp(app.id)).rejects.toThrow(/key/i);
  });

  it('does not substitute a payment tool when chat has no email access', async () => {
    const sales = await useMinionsStore.getState().hireMinion({
      name: 'Bramble', roleId: 'sales', characterId: 'bramble', paletteId: 'sky',
    });
    const store = useAppsStore.getState();
    await store.saveComposioKey('offline-stripe-test');
    const { app } = await store.connectComposio({
      toolkit: 'stripe', name: 'Stripe', category: 'payments', iconKey: 'credit-card',
    });
    await store.setMinionAppAccess(sales.id, app.id, 'ask_to_act');
    const [thread] = await api.listThreads(sales.id);
    vi.useFakeTimers();
    try {
      await api.sendMessage(thread!.id, 'Send a follow-up email.');
      await vi.advanceTimersByTimeAsync(1000);
      expect(await api.listPendingApprovals()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('connects apps, masks keys, updates per-minion permissions, and cleans up on disconnect', async () => {
    const sales = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'mint',
    });

    await useAppsStore.getState().loadApps();
    expect(useAppsStore.getState().starterApps.length).toBeGreaterThanOrEqual(8);

    const status = await useAppsStore.getState().saveComposioKey('comp_secret_987654');
    expect(status.configured).toBe(true);
    expect(status.maskedKey).toBe('comp••••7654');

    const { app } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });
    expect(app.status).toBe('connected');
    expect(app.tools.some((t) => t.riskLevel === 'read')).toBe(true);
    expect(app.tools.some((t) => t.riskLevel === 'send')).toBe(true);

    await useAppsStore.getState().setMinionAppAccess(sales.id, app.id, 'read_only');
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[app.id]).toBe('read_only');

    await useAppsStore.getState().setMinionAppAccess(sales.id, app.id, 'ask_to_act');
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[app.id]).toBe('ask_to_act');

    await useAppsStore.getState().removeApp(app.id);
    expect(useAppsStore.getState().apps).toHaveLength(0);
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[app.id]).toBeUndefined();
  });

  it('preserves live outcomes through late events and thread or channel history reads', async () => {
    const sample = {
      id: 'ap-1',
      threadId: 't-1',
      channelId: null,
      messageId: 'm-1',
      minionId: 'min-1',
      minionName: 'Mochi',
      minionRoleName: 'CFO',
      minionCharacterId: 'mochi' as const,
      minionPaletteId: 'mint' as const,
      appId: 'app-1',
      appName: 'Stripe',
      appIconKey: 'credit-card',
      toolName: 'stripe_create_invoice',
      actionTitle: 'Create Invoice',
      riskLevel: 'money' as const,
      summaryFields: [{ label: 'Amount', value: '$450.00' }],
      argumentsJson: '{"amount":"$450.00"}',
      status: 'pending' as const,
      decisionNote: null,
      resultSummary: null,
      createdAt: 1000,
      decidedAt: null,
      completedAt: null,
    };

    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: sample });
    expect(useAppsStore.getState().pendingApprovals).toHaveLength(1);
    expect(useAppsStore.getState().approvalsByThreadId['t-1']).toHaveLength(1);

    useAppsStore.getState().applyApprovalEvent({
      kind: 'updated',
      approval: { ...sample, status: 'completed', resultSummary: 'Invoice sent' },
    });
    // A late command response or conflicting terminal event must not undo a confirmed outcome.
    useAppsStore.getState().applyApprovalEvent({
      kind: 'updated',
      approval: { ...sample, status: 'approved' },
    });
    useAppsStore.getState().applyApprovalEvent({
      kind: 'updated',
      approval: { ...sample, status: 'cancelled' },
    });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: sample });
    expect(useAppsStore.getState().pendingApprovals).toHaveLength(0);
    expect(useAppsStore.getState().approvalsByThreadId['t-1']?.[0]?.status).toBe('completed');
    const channel = { ...sample, id: 'ap-2', threadId: null, channelId: 'ch-1' };
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: channel });
    const threadRead = vi.spyOn(api, 'listThreadApprovals').mockResolvedValue([
      { ...sample, status: 'cancelled' },
    ]);
    const channelRead = vi.spyOn(api, 'listChannelApprovals').mockResolvedValue([
      { ...channel, status: 'declined' },
    ]);
    try {
      await useAppsStore.getState().loadThreadApprovals('t-1');
      await useAppsStore.getState().loadChannelApprovals('ch-1');
      expect(useAppsStore.getState().approvalsByThreadId['t-1']?.[0]?.status).toBe('completed');
      expect(useAppsStore.getState().approvalsByChannelId['ch-1']?.[0]?.status).toBe('declined');
      expect(useAppsStore.getState().pendingApprovals).toHaveLength(0);
    } finally {
      threadRead.mockRestore();
      channelRead.mockRestore();
    }
  });

  it('deduplicates simultaneous decideApproval calls and ignores decisions on already-decided cards', async () => {
    const sample: api.ActionApproval = {
      id: 'ap-dup-1',
      threadId: 't-dup',
      channelId: null,
      messageId: 'm-dup',
      minionId: 'min-1',
      minionName: 'Bramble',
      minionRoleName: 'Sales',
      minionCharacterId: 'bramble',
      minionPaletteId: 'mint',
      appId: 'app-1',
      appName: 'Gmail',
      appIconKey: 'mail',
      toolName: 'gmail_send_email',
      actionTitle: 'Send Email',
      riskLevel: 'send',
      summaryFields: [{ label: 'To', value: 'elena@northstar.example' }],
      argumentsJson: '{"to":"elena@northstar.example"}',
      status: 'pending',
      decisionNote: null,
      resultSummary: null,
      createdAt: 1000,
      decidedAt: null,
      completedAt: null,
    };

    let resolveDecision!: (value: api.ActionApproval) => void;
    const spy = vi.spyOn(api, 'decideActionApproval').mockImplementation(
      () =>
        new Promise<api.ActionApproval>((resolve) => {
          resolveDecision = resolve;
        }),
    );

    try {
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: sample });

      // Fire two concurrent decisions for the exact same approval ID
      const p1 = useAppsStore.getState().decideApproval(sample.id, false, 'Hold it');
      const p2 = useAppsStore.getState().decideApproval(sample.id, true, null);
      expect(spy).toHaveBeenCalledTimes(1);

      resolveDecision({
        ...sample,
        status: 'declined',
        decisionNote: 'Hold it',
        decidedAt: 2000,
        completedAt: 2000,
      });

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1.status).toBe('declined');
      expect(r2.status).toBe('declined');

      // Subsequent attempt after resolution must NOT invoke backend again
      const r3 = await useAppsStore.getState().decideApproval(sample.id, true, null);
      expect(r3.status).toBe('declined');
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('ignores stale results after disconnect and prevents duplicate submissions on connect, test, and remove', async () => {
    const sales = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const salesId = sales.id;

    await useAppsStore.getState().loadApps();
    await useAppsStore.getState().saveComposioKey('comp_secret_987654');
    const { app } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });
    const oldId = app.id;
    await useAppsStore.getState().setMinionAppAccess(salesId, oldId, 'ask_to_act');
    expect(useAppsStore.getState().permissionsByMinionId[salesId]?.[oldId]).toBe('ask_to_act');

    // Start both a slow loadApps() and a slow testApp(oldId) before disconnect
    let resolveLoadApps!: (apps: api.ConnectedApp[]) => void;
    let resolveLoadPerms!: (perms: api.MinionAppPermission[]) => void;
    let resolveTest!: (updated: api.ConnectedApp) => void;

    const listAppsSpy = vi.spyOn(api, 'listConnectedApps').mockImplementationOnce(
      () => new Promise((resolve) => { resolveLoadApps = resolve; }),
    );
    const listPermsSpy = vi.spyOn(api, 'listAllMinionAppPermissions').mockImplementationOnce(
      () => new Promise((resolve) => { resolveLoadPerms = resolve; }),
    );
    const testSpy = vi.spyOn(api, 'testConnectedApp').mockImplementationOnce(
      () => new Promise((resolve) => { resolveTest = resolve; }),
    );

    try {
      const slowLoad = useAppsStore.getState().loadApps();
      const slowTest = useAppsStore.getState().testApp(oldId);
      // Duplicate testApp call for same appId while in flight must deduplicate
      const dupTest = useAppsStore.getState().testApp(oldId);
      expect(testSpy).toHaveBeenCalledTimes(1);

      // Disconnect while load and test are still in flight
      const removeSpy = vi.spyOn(api, 'deleteConnectedApp');
      await Promise.all([
        useAppsStore.getState().removeApp(oldId),
        useAppsStore.getState().removeApp(oldId),
      ]);
      expect(removeSpy).toHaveBeenCalledTimes(1);
      removeSpy.mockRestore();

      // Now resolve the stale load and stale test with the old connected app & grant
      resolveLoadApps([app]);
      resolveLoadPerms([
        { minionId: salesId, appId: oldId, accessMode: 'ask_to_act', updatedAt: Date.now() },
      ]);
      resolveTest({ ...app, status: 'connected', lastTestedAt: Date.now() });

      await Promise.all([slowLoad, slowTest, dupTest]);

      expect(useAppsStore.getState().apps.some((a) => a.id === oldId)).toBe(false);
      expect(useAppsStore.getState().permissionsByMinionId[salesId]?.[oldId]).toBeUndefined();

      // Reconnecting starts cleanly with zero grants
      const { app: reconnected } = await useAppsStore.getState().connectComposio({
        toolkit: 'gmail',
        name: 'Gmail',
        category: 'email',
        iconKey: 'mail',
      });
      expect(reconnected.id).not.toBe(oldId);
      expect(useAppsStore.getState().permissionsByMinionId[salesId]?.[reconnected.id]).toBeUndefined();
    } finally {
      listAppsSpy.mockRestore();
      listPermsSpy.mockRestore();
      testSpy.mockRestore();
    }
  });

  it('serializes per-bot/app permission saves, keeps last confirmed access on failure or stale load, and blocks revoked sends in browser simulation', async () => {
    const sales = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    await useAppsStore.getState().loadApps();
    await useAppsStore.getState().saveComposioKey('comp_secret_987654');
    const { app: gmail } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });

    await useAppsStore.getState().setMinionAppAccess(sales.id, gmail.id, 'read_only');
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[gmail.id]).toBe('read_only');

    // Failed save must leave the confirmed value intact
    const failSpy = vi
      .spyOn(api, 'setMinionAppPermission')
      .mockRejectedValueOnce(new Error('Disk busy'));
    await expect(
      useAppsStore.getState().setMinionAppAccess(sales.id, gmail.id, 'ask_to_act'),
    ).rejects.toThrow('Disk busy');
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[gmail.id]).toBe('read_only');
    failSpy.mockRestore();

    // Stale loadApps() started before a newer permission save must not revert the newer save
    let resolveStalePerms!: (perms: api.MinionAppPermission[]) => void;
    const stalePermsSpy = vi.spyOn(api, 'listAllMinionAppPermissions').mockImplementationOnce(
      () => new Promise((resolve) => { resolveStalePerms = resolve; }),
    );
    const staleLoad = useAppsStore.getState().loadApps();
    await useAppsStore.getState().setMinionAppAccess(sales.id, gmail.id, 'ask_to_act');
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[gmail.id]).toBe('ask_to_act');
    resolveStalePerms([
      { minionId: sales.id, appId: gmail.id, accessMode: 'read_only', updatedAt: 100 },
    ]);
    await staleLoad;
    stalePermsSpy.mockRestore();
    expect(useAppsStore.getState().permissionsByMinionId[sales.id]?.[gmail.id]).toBe('ask_to_act');

    // Browser simulation mirrors native claim check: downgrading cancels a pending send with zero deliveries
    const deliveries: string[] = [];
    const threads = await api.listThreads(sales.id);
    const mainThread = threads[0]!;
    await api.sendMessage(mainThread.id, 'Send the proposal email to Sarah.');
    await new Promise((r) => setTimeout(r, 90));
    const pending1 = (await api.listPendingApprovals()).find((a) => a.appId === gmail.id);
    expect(pending1).toBeDefined();

    // Downgrade to read_only while pending -> approving must cancel, never complete
    await useAppsStore.getState().setMinionAppAccess(sales.id, gmail.id, 'read_only');
    const cancelled = await api.decideActionApproval(pending1!.id, true);
    expect(cancelled.status).toBe('cancelled');
    if (cancelled.status === 'completed') deliveries.push(cancelled.id);
    expect(deliveries).toHaveLength(0);

    // Restore Can act and trigger a fresh send -> approving completes with exactly 1 delivery
    await useAppsStore.getState().setMinionAppAccess(sales.id, gmail.id, 'ask_to_act');
    await api.sendMessage(mainThread.id, 'Send the updated proposal email to Sarah.');
    await new Promise((r) => setTimeout(r, 90));
    const pending2 = (await api.listPendingApprovals()).find(
      (a) => a.appId === gmail.id && a.id !== pending1!.id,
    );
    expect(pending2).toBeDefined();
    const completed = await api.decideActionApproval(pending2!.id, true);
    expect(completed.status).toBe('completed');
    if (completed.status === 'completed') deliveries.push(completed.id);
    expect(deliveries).toHaveLength(1);
  });
});
