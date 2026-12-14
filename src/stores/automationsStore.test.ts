import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decideActionApproval, listThreads, resetBrowserApiState } from '../lib/api';
import * as commands from '../lib/automationApi';
import { formatScheduleSummary } from '../lib/scheduleFormat';
import { useProvidersStore } from './providersStore';
import { useChatStore } from './chatStore';
import { useScheduleCounts } from './scheduleCounts';
import { setSetting } from '../lib/tauri';
import { useAppsStore } from './appsStore';
import {
  ensureAutomationEventSubscription,
  teardownAutomationEventSubscription,
  useAutomationsStore,
} from './automationsStore';
import { useMinionsStore } from './minionsStore';
import { useRolesStore } from './rolesStore';

describe('automationsStore', () => {
  afterEach(() => {
    teardownAutomationEventSubscription();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
  });

  beforeEach(async () => {
    teardownAutomationEventSubscription();
    resetBrowserApiState();
    useAppsStore.getState().reset();
    useAutomationsStore.getState().reset();
    useRolesStore.getState().reset();
    useMinionsStore.getState().reset();
    await useRolesStore.getState().loadRoles();
  });

  it('creates, pauses, runs with backup failover, generates morning digest, and toggles autostart', async () => {
    await ensureAutomationEventSubscription();
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    await useMinionsStore.getState().setBackupProvider(mochi.id, 'opencode', null);

    await useAutomationsStore.getState().loadAutomationsData();
    expect(useAutomationsStore.getState().templates.length).toBeGreaterThanOrEqual(4);
    expect(useAutomationsStore.getState().templates[0]?.requiredTerms).toContain('priorities');

    const saved = await useAutomationsStore.getState().saveAutomationItem({
      minionId: mochi.id,
      name: 'Morning cash check',
      prompt: 'Check cash balance, overdue invoices, and top 3 priorities.',
      scheduleKind: 'weekdays',
      scheduleTime: '07:30',
      finishCheck: {
        requireNonEmpty: true,
        requiredTerms: ['cash', 'invoice'],
        checkInstructions: 'Include concrete totals',
        maxRetries: 1,
      },
    });
    expect(saved.enabled).toBe(true);
    expect(saved.nextRunAt).not.toBeNull();

    const paused = await useAutomationsStore.getState().toggleAutomation(saved.id, false);
    expect(paused.enabled).toBe(false);
    expect(paused.nextRunAt).toBeNull();

    await useAutomationsStore.getState().toggleAutomation(saved.id, true);
    await useAutomationsStore.getState().triggerRunNow(saved.id, 'codex');

    await new Promise((r) => setTimeout(r, 140));
    const briefing = await useAutomationsStore.getState().refreshBriefing();
    expect(briefing.completedCount).toBeGreaterThanOrEqual(1);
    expect(briefing.backupUsedCount).toBe(1);
    expect(briefing.runs[0]?.usedBackupModel).toBe(true);
    expect(briefing.runs[0]?.finishCheckPassed).toBe(true);

    const digest = await useAutomationsStore.getState().generateDigest('codex');
    expect(digest.triggerKind).toBe('briefing');
    expect(useAutomationsStore.getState().briefing?.latestDigest?.id).toBe(digest.id);

    await useAutomationsStore.getState().markBriefingRead(null);
    expect(
      useAutomationsStore
        .getState()
        .briefing?.runs.every((r) => r.acknowledgedAt !== null || r.status === 'running'),
    ).toBe(true);

    const autostartOn = await useAutomationsStore.getState().toggleAutostart(true);
    expect(autostartOn.enabled).toBe(true);
    const autostartOff = await useAutomationsStore.getState().toggleAutostart(false);
    expect(autostartOff.enabled).toBe(false);

    await useAutomationsStore.getState().removeAutomation(saved.id);
    expect(useAutomationsStore.getState().automations).toHaveLength(0);
    teardownAutomationEventSubscription();
  });

  it('never routes a scheduled email through an unrelated app when Gmail is unavailable', async () => {
    const sales = await useMinionsStore.getState().hireMinion({
      name: 'Bramble', roleId: 'sales', characterId: 'bramble', paletteId: 'sky',
    });
    const apps = useAppsStore.getState();
    await apps.saveComposioKey('demo-scheduler-test');
    const { app } = await apps.connectComposio({ toolkit: 'stripe', name: 'Stripe', category: 'payments' });
    await apps.setMinionAppAccess(sales.id, app.id, 'ask_to_act');
    const store = useAutomationsStore.getState();
    const saved = await store.saveAutomationItem({
      minionId: sales.id, name: 'Supplier follow-up', prompt: 'Send a follow-up email to the supplier',
      deliveryMode: 'briefing_only', scheduleKind: 'daily', scheduleDays: [], scheduleTime: '09:00',
    });
    vi.useFakeTimers();
    await store.triggerRunNow(saved.id);
    await vi.advanceTimersByTimeAsync(500);
    const briefing = await store.refreshBriefing();
    expect(briefing.pendingApprovals).toHaveLength(0);
    expect(briefing.runs[0]?.status).toBe('failed');
  });

  it('prevents double starts and late completions after Stop, including pending briefing-only approvals', async () => {
    const teammate = await useMinionsStore.getState().hireMinion({
      name: 'Bramble', roleId: 'sales', characterId: 'bramble', paletteId: 'amber',
    });
    await useAppsStore.getState().saveComposioKey('comp_auto_fixture_1122');
    const { app: gmail } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail', name: 'Gmail', category: 'email', iconKey: 'mail',
    });
    await useAppsStore.getState().setMinionAppAccess(teammate.id, gmail.id, 'ask_to_act');
    await ensureAutomationEventSubscription();
    const store = useAutomationsStore.getState();
    const saved = await store.saveAutomationItem({
      minionId: teammate.id, name: 'Supplier order', prompt: 'Send a supplier order',
      deliveryMode: 'briefing_only', scheduleKind: 'weekly', scheduleDays: [0, 3, 3, 1],
      scheduleTime: '00:00',
    });
    expect(saved.scheduleDays).toEqual([0, 1, 3]);
    expect(new Date(saved.nextRunAt!).getHours()).toBe(0);
    expect(formatScheduleSummary('weekly', '00:00', saved.scheduleDays, 1)).toBe('Every Mon, Wed, Sun at 12:00 AM');
    vi.useFakeTimers();
    const first = await store.triggerRunNow(saved.id);
    expect(await store.stopRun(first.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect((await store.refreshBriefing()).runs[0]?.status).toBe('stopped');
    const next = await store.triggerRunNow(saved.id);
    await vi.advanceTimersByTimeAsync(100);
    const pending = await store.refreshBriefing();
    const card = pending.pendingApprovals[0]!;
    expect(card.threadId).toBeNull();
    const apps = useAppsStore.getState();
    apps.applyApprovalEvent({ kind: 'updated', approval: { ...card, status: 'cancelled' } });
    apps.applyApprovalEvent({ kind: 'requested', approval: card });
    expect(useAppsStore.getState().pendingApprovals).toHaveLength(0);
    expect(pending.runs[0]?.completedAt).toBeNull();
    expect(pending.unreadCount).toBe(2);
    await expect(store.triggerRunNow(saved.id)).rejects.toThrow(/already running/i);
    await expect(store.removeAutomation(saved.id)).rejects.toThrow(/stop/i);
    await store.markBriefingRead([]);
    expect(useScheduleCounts.getState().unread).toBe(1);
    await store.markBriefingRead();
    expect(useScheduleCounts.getState().unread).toBe(0);
    expect(await store.stopRun(next.id)).toBe(true);
    expect((await decideActionApproval(pending.pendingApprovals[0]!.id, true)).status).toBe('cancelled');
    const final = await store.refreshBriefing();
    expect(final.pendingApprovals).toHaveLength(0);
    expect(final.runs[0]?.status).toBe('stopped');
    expect(useAutomationsStore.getState().automations[0]?.lastStatus).toBe('stopped');
  });

  it('keeps a newer snapshot and completed event when old requests arrive late', async () => {
    const store = useAutomationsStore.getState();
    const initial = await store.refreshBriefing();
    let release!: (value: typeof initial) => void;
    vi.spyOn(commands, 'getMorningBriefing').mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const slow = store.refreshBriefing();
    await store.refreshBriefing();
    release({ ...initial, greeting: 'Stale' });
    await slow;
    expect(useAutomationsStore.getState().briefing?.greeting).not.toBe('Stale');
    await useMinionsStore.getState().hireMinion({
      name: 'Mochi', roleId: 'cfo', characterId: 'mochi', paletteId: 'mint',
    });
    const digest = await store.generateDigest();
    expect(useScheduleCounts.getState().unread).toBe(1);
    expect(useAutomationsStore.getState().briefing?.completedCount).toBe(0);
    store.applyAutomationEvent({ kind: 'run_started', run: { ...digest, status: 'running', completedAt: null } });
    expect(useAutomationsStore.getState().runs[0]?.status).toBe('completed');
    await store.markBriefingRead([digest.id]);
    expect(useScheduleCounts.getState().unread).toBe(0);
  });

  it('preserves a backup chosen during detection and delivers to a cached dedicated topic', async () => {
    const providers = useProvidersStore.getState();
    providers.reset();
    await setSetting('backup_provider', 'claude');
    const loading = providers.hydrateProviders();
    await providers.setBackupProvider('opencode');
    await loading;
    expect(useProvidersStore.getState().backupProviderId).toBe('opencode');
    await providers.setBackupModel('opencode', 'custom');
    const teammate = await useMinionsStore.getState().hireMinion({
      name: 'Mochi', roleId: 'cfo', characterId: 'mochi', paletteId: 'mint',
    });
    await ensureAutomationEventSubscription();
    const store = useAutomationsStore.getState();
    const saved = await store.saveAutomationItem({
      minionId: teammate.id, name: 'Cash', prompt: 'Check cash',
      deliveryMode: 'dedicated_thread', scheduleKind: 'monthly', scheduleDays: [31],
    });
    expect(saved.scheduleDays).toEqual([28]);
    const run = await store.triggerRunNow(saved.id, 'codex');
    const threads = await listThreads(teammate.id);
    expect(threads.find((t) => t.id === run.threadId)?.title).toBe('Schedule: Cash');
    await useChatStore.getState().selectThread(teammate.id, run.threadId!);
    await vi.waitFor(() => expect(useChatStore.getState().messagesByThreadId[run.threadId!]).toHaveLength(1));
    const final = await store.refreshBriefing();
    expect(final.runs[0]).toMatchObject({ usedBackupModel: true, providerId: 'opencode', modelId: 'custom' });
    await useChatStore.getState().refreshScheduledMessages(run.threadId!);
    expect(useChatStore.getState().messagesByThreadId[run.threadId!]).toHaveLength(1);
  });
});
