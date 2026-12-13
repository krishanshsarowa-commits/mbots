import { beforeEach, describe, expect, it } from 'vitest';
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

  it('tracks live pending approvals and removes them once resolved', () => {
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
    // A late command response must not undo a newer execution event.
    useAppsStore.getState().applyApprovalEvent({
      kind: 'updated', approval: { ...sample, status: 'approved' },
    });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: sample });
    expect(useAppsStore.getState().pendingApprovals).toHaveLength(0);
    expect(useAppsStore.getState().approvalsByThreadId['t-1']?.[0]?.status).toBe('completed');
  });
});
