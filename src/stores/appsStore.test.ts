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
});
