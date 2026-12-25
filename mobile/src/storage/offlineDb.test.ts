import { describe, expect, it } from 'vitest';
import { InMemoryOfflineCache, type PairedComputerRecord } from './offlineDb';
import { TokenVault } from './tokenVault';

function sampleComputer(id: string, name: string, isHome = false): PairedComputerRecord {
  return {
    hostDeviceId: id,
    displayName: name,
    hostFingerprint: 'A1B2-C3D4-E5F6-0102',
    hostPlatform: 'windows',
    scope: 'full_control',
    activeRouteKind: 'lan',
    wsUrl: 'ws://192.168.1.50:48164/ws/mobile',
    availableRoutes: [
      { routeKind: 'lan', enabled: true, endpoint: 'ws://192.168.1.50:48164/ws/mobile' },
    ],
    isHome,
    status: 'paired',
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    lastSyncedAt: Date.now(),
    revokedReason: '',
  };
}

describe('Offline SQLite Cache & Keystore TokenVault (D-M4, D-M5)', () => {
  it('auto-promotes first paired computer as Home and supports multi-computer switching', () => {
    const cache = new InMemoryOfflineCache();
    cache.upsertComputer(sampleComputer('pc-home', 'Home Studio PC', false));
    expect(cache.listComputers()[0]?.isHome).toBe(true);

    cache.upsertComputer(sampleComputer('pc-office', 'Office Desktop', false));
    expect(cache.listComputers().map((c) => [c.hostDeviceId, c.isHome])).toEqual([
      ['pc-home', true],
      ['pc-office', false],
    ]);

    cache.setHomeComputer('pc-office');
    expect(cache.listComputers()[0]?.hostDeviceId).toBe('pc-office');
    expect(cache.listComputers()[0]?.isHome).toBe(true);

    cache.deleteComputer('pc-office');
    expect(cache.listComputers()).toHaveLength(1);
    expect(cache.listComputers()[0]?.isHome).toBe(true);
  });

  it('caches minions & M Muse pulse offline without storing device tokens', () => {
    const cache = new InMemoryOfflineCache();
    cache.upsertComputer(sampleComputer('pc-1', 'Main PC', true));
    cache.replaceMinions(
      'pc-1',
      [
        {
          id: 'm2',
          name: 'Penny',
          roleId: 'cfo',
          characterId: 'kip',
          paletteId: 'mint',
          pinned: false,
          permissionLevel: 'ask',
          assignedComputerId: null,
          computerAssignmentMode: 'pinned',
        },
        {
          id: 'm1',
          name: 'Bramble',
          roleId: 'sales',
          characterId: 'bramble',
          paletteId: 'sky',
          pinned: true,
          permissionLevel: 'ask',
          assignedComputerId: null,
          computerAssignmentMode: 'auto',
        },
      ],
      1700000000000,
    );
    expect(cache.listMinions('pc-1').map((m) => m.name)).toEqual(['Bramble', 'Penny']);

    cache.saveMusePulse({
      hostDeviceId: 'pc-1',
      museNamespaceVersion: 'muse-v1',
      teamCount: 2,
      pendingApprovalsCount: 1,
      pendingProposalsCount: 1,
      openDealsCount: 3,
      openDealsValueMinor: 4200000,
      spacesCount: 2,
      unreadHeartbeatsCount: 1,
      channelsCount: 1,
      pairedComputersCount: 1,
      updatedAt: 1700000000000,
    });
    expect(cache.getMusePulse('pc-1')?.pendingApprovalsCount).toBe(1);

    cache.clearWorkspaceCache();
    expect(cache.listMinions('pc-1')).toHaveLength(0);
    expect(cache.getMusePulse('pc-1')).toBeNull();
    // Clearing cache must preserve paired computers!
    expect(cache.listComputers()).toHaveLength(1);
  });

  it('stores device tokens strictly in TokenVault and wipes them on delete', async () => {
    const store = new Map<string, string>();
    const vault = new TokenVault({
      async getItemAsync(k) {
        return store.get(k) ?? null;
      },
      async setItemAsync(k, v) {
        store.set(k, v);
      },
      async deleteItemAsync(k) {
        store.delete(k);
      },
    });

    const id1 = await vault.getOrCreatePhoneId();
    const id2 = await vault.getOrCreatePhoneId();
    expect(id1).toBe(id2);
    expect(id1.startsWith('mphone-')).toBe(true);

    await vault.saveDeviceToken('pc:home/1', 'secret-token-xyz');
    expect(await vault.getDeviceToken('pc:home/1')).toBe('secret-token-xyz');
    await vault.deleteDeviceToken('pc:home/1');
    expect(await vault.getDeviceToken('pc:home/1')).toBeNull();
  });

  it('caches threads, messages, channels, M Muse items, and enforces FIFO outbox dedup (M.03)', () => {
    const cache = new InMemoryOfflineCache();
    cache.upsertComputer(sampleComputer('pc-1', 'Main PC', true));

    cache.replaceThreads('pc-1', 'bot-sales', [
      {
        id: 'th-2',
        minionId: 'bot-sales',
        title: 'Deals',
        isMain: false,
        messageCount: 1,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'th-1',
        minionId: 'bot-sales',
        title: 'Main',
        isMain: true,
        messageCount: 3,
        createdAt: 500,
        updatedAt: 1500,
      },
    ]);
    expect(cache.listThreads('pc-1', 'bot-sales').map((t) => t.id)).toEqual(['th-1', 'th-2']);

    cache.upsertMessages('pc-1', [
      {
        id: 'msg-2',
        threadId: 'th-1',
        role: 'assistant',
        content: 'Pipeline is up 14%',
        status: 'completed',
        createdAt: 200,
      },
      {
        id: 'msg-1',
        threadId: 'th-1',
        role: 'user',
        content: 'Status?',
        status: 'completed',
        createdAt: 100,
      },
    ]);
    expect(cache.listMessages('pc-1', 'th-1').map((m) => m.id)).toEqual(['msg-1', 'msg-2']);

    cache.replaceChannels('pc-1', [
      {
        id: 'ch-1',
        name: 'Executive Room',
        description: 'Leadership',
        memberIds: ['bot-sales', 'bot-cfo'],
        members: [],
        lastMessagePreview: 'Ready',
        lastMessageAt: 500,
        createdAt: 100,
        updatedAt: 500,
      },
    ]);
    expect(cache.listChannels('pc-1')[0]?.name).toBe('Executive Room');

    // Outbox FIFO ordering & idempotency by clientMessageId
    cache.enqueueOutbox({
      clientMessageId: 'cid-2',
      hostDeviceId: 'pc-1',
      targetKind: 'chat',
      targetId: 'th-1',
      content: 'Second',
      attachments: [],
      status: 'queued',
      errorText: null,
      createdAt: 2000,
    });
    cache.enqueueOutbox({
      clientMessageId: 'cid-1',
      hostDeviceId: 'pc-1',
      targetKind: 'channel',
      targetId: 'ch-1',
      content: 'First',
      attachments: [],
      status: 'queued',
      errorText: null,
      createdAt: 1000,
    });
    // Duplicate enqueue with identical clientMessageId is ignored cleanly
    cache.enqueueOutbox({
      clientMessageId: 'cid-1',
      hostDeviceId: 'pc-1',
      targetKind: 'channel',
      targetId: 'ch-1',
      content: 'Duplicate attempt',
      attachments: [],
      status: 'queued',
      errorText: null,
      createdAt: 9999,
    });
    expect(cache.listOutbox('pc-1').map((o) => o.clientMessageId)).toEqual(['cid-1', 'cid-2']);

    cache.updateOutboxStatus('cid-1', 'sending');
    expect(cache.listOutbox('pc-1')[0]?.status).toBe('sending');

    cache.removeOutboxItem('cid-1');
    expect(cache.listOutbox('pc-1').map((o) => o.clientMessageId)).toEqual(['cid-2']);

    cache.clearWorkspaceCache();
    expect(cache.listOutbox('pc-1')).toHaveLength(0);
    expect(cache.listChannels('pc-1')).toHaveLength(0);
    expect(cache.listMessages('pc-1', 'th-1')).toHaveLength(0);
  });

  it('caches approvals inbox, briefing, heartbeats, and workspaceMode / backgroundAlerts preferences (M.04)', () => {
    const cache = new InMemoryOfflineCache();
    cache.upsertComputer(sampleComputer('pc-1', 'Main PC', true));

    // Defaults: Full M Bots primary area ('mbots'), background foreground service OFF by default
    expect(cache.getPreferences().workspaceMode).toBe('mbots');
    expect(cache.getPreferences().backgroundAlertsEnabled).toBe(false);

    cache.setPreference('workspace_mode', 'muse');
    cache.setPreference('background_alerts_enabled', '1');
    expect(cache.getPreferences().workspaceMode).toBe('muse');
    expect(cache.getPreferences().backgroundAlertsEnabled).toBe(true);

    cache.saveApprovalsInbox('pc-1', {
      actionApprovals: [],
      pendingProposals: [],
      highRiskMessengerLocks: [
        {
          id: 'mappr-1',
          platform: 'telegram',
          targetKind: 'action_approval',
          targetId: 'appr-1',
          riskTier: 'high_risk',
          codeHint: 'AB12',
          summary: 'Delete Q3 deck',
          status: 'blocked_desktop_only',
          expiresAt: Date.now() + 60000,
          createdAt: Date.now(),
          resolvedAt: null,
        },
      ],
    });
    expect(cache.getApprovalsInbox('pc-1')?.highRiskMessengerLocks).toHaveLength(1);

    cache.saveBriefing('pc-1', {
      greeting: 'Good morning',
      runs: [],
      pendingApprovals: [],
      unreadCount: 2,
      completedCount: 3,
      backupUsedCount: 0,
      needsApprovalCount: 1,
      failedCount: 0,
      latestDigest: null,
    });
    expect(cache.getBriefing('pc-1')?.completedCount).toBe(3);

    cache.saveHeartbeats('pc-1', {
      heartbeats: [],
      unreadRuns: [
        {
          id: 'mhr-1',
          heartbeatId: 'hb-1',
          heartbeatName: 'Deals Monitor',
          status: 'attention',
          headline: 'Northstar waiting',
          detail: 'Review pricing',
          actionPrompt: 'Review',
          targetKind: 'crm',
          unread: true,
          createdAt: Date.now(),
          acknowledgedAt: null,
        },
      ],
    });
    expect(cache.getHeartbeats('pc-1')?.unreadRuns).toHaveLength(1);

    cache.clearWorkspaceCache();
    expect(cache.getApprovalsInbox('pc-1')).toBeNull();
    expect(cache.getBriefing('pc-1')).toBeNull();
    expect(cache.getHeartbeats('pc-1')).toBeNull();
  });

  it('caches roles, Connected Apps (#4) without secrets, and M Muse Pinned Spaces (M.05)', () => {
    const cache = new InMemoryOfflineCache();
    cache.upsertComputer(sampleComputer('pc-1', 'Main PC', true));

    cache.saveRolesAndOptions('pc-1', {
      roles: [
        {
          id: 'sales',
          name: 'Sales Executive',
          purpose: 'Pipeline',
          instructions: 'Follow up',
          tone: 'Direct',
          builtin: true,
        },
      ],
      accounts: [],
      computers: [{ id: 'local', name: 'Main PC', platform: 'windows', isLocal: true }],
    });
    expect(cache.getRolesAndOptions('pc-1')?.roles).toHaveLength(1);

    cache.saveConnectedApps('pc-1', {
      apps: [
        {
          id: 'app-gmail',
          kind: 'composio',
          slug: 'gmail',
          name: 'Gmail',
          category: 'email',
          iconKey: 'mail',
          status: 'connected',
          toolCount: 3,
          lastTestedAt: Date.now(),
          lastError: null,
        },
      ],
      permissions: [
        {
          minionId: 'bot-sales',
          appId: 'app-gmail',
          accessMode: 'ask_to_act',
          updatedAt: Date.now(),
        },
      ],
    });
    expect(cache.getConnectedApps('pc-1')?.apps[0]?.name).toBe('Gmail');
    expect(cache.getConnectedApps('pc-1')?.permissions[0]?.accessMode).toBe('ask_to_act');

    cache.saveMuseSpaces('pc-1', [
      {
        id: 'sp-1',
        title: 'Sales Deals',
        description: 'Track active deals',
        iconKey: 'layers',
        templateKind: 'deals',
        pinned: true,
        sortOrder: 0,
        badgeCount: 1,
        widgets: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
    expect(cache.getMuseSpaces('pc-1')[0]?.title).toBe('Sales Deals');

    cache.clearWorkspaceCache();
    expect(cache.getRolesAndOptions('pc-1')).toBeNull();
    expect(cache.getConnectedApps('pc-1')).toBeNull();
    expect(cache.getMuseSpaces('pc-1')).toHaveLength(0);
  });

  it('caches Usage dashboard and CRM overview offline cleanly (M.06)', () => {
    const cache = new InMemoryOfflineCache();
    cache.upsertComputer(sampleComputer('pc-1', 'Main PC', true));

    cache.saveCrmOverview('pc-1', {
      stages: [
        {
          id: 'stg-1',
          name: 'Proposal',
          sortOrder: 0,
          defaultProbability: 60,
          outcome: 'open',
          isDefault: true,
          dealCount: 1,
        },
      ],
      deals: [],
      companies: [],
      contacts: [],
      followups: [],
      summary: {
        openDealsCount: 1,
        openPipelineMinor: 4500000,
        pendingFollowupsCount: 1,
        contactsCount: 1,
        companiesCount: 1,
      },
    });
    expect(cache.getCrmOverview('pc-1')?.summary.openPipelineMinor).toBe(4500000);

    cache.saveUsageDashboard('pc-1', {
      range: '7d',
      groupBy: 'bot',
      dashboard: {
        pricingVersion: 'v2026.1',
        window: {
          range: '7d',
          startsAt: 1,
          endsAt: 2,
          asOfMs: 2,
          activeDay: null,
          startLabel: 'Dec 19',
          endLabel: 'Dec 25',
          hasPartialDay: true,
        },
        refreshedAt: 2,
        totals: {
          attempts: 4,
          sessions: 2,
          inferredSessions: 2,
          retryCount: 0,
          failoverCount: 0,
          measuredCount: 4,
          partialCount: 0,
          unknownCount: 0,
          uncachedInputTokens: { value: 50000, knownCount: 4 },
          cacheReadTokens: { value: 12000, knownCount: 4 },
          cacheWriteTokens: { value: 0, knownCount: 4 },
          outputTokens: { value: 10000, knownCount: 4 },
          reasoningTokens: { value: null, knownCount: 0 },
          totalTokens: { value: 72000, knownCount: 4 },
          estimatedCostMicros: { value: 1260000, knownCount: 4 },
          estimatedCacheSavingsMicros: { value: 240000, knownCount: 4 },
          reportedCostMicros: { value: 930000, knownCount: 3 },
        },
        days: [],
        groups: [],
        groupCount: 0,
        limits: [],
        excludedOverlapCount: 0,
        budgetCheckError: null,
      },
      budgets: [],
      alerts: [],
    });
    expect(cache.getUsageDashboard('pc-1')?.dashboard.totals.totalTokens.value).toBe(72000);

    cache.clearWorkspaceCache();
    expect(cache.getCrmOverview('pc-1')).toBeNull();
    expect(cache.getUsageDashboard('pc-1')).toBeNull();
  });
});
