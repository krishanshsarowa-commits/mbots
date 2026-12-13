import { beforeEach, describe, expect, it } from 'vitest';
import { resetBrowserApiState } from '../lib/api';
import { useAppsStore } from './appsStore';
import {
  ensureAutomationEventSubscription,
  teardownAutomationEventSubscription,
  useAutomationsStore,
} from './automationsStore';
import { useMinionsStore } from './minionsStore';
import { useRolesStore } from './rolesStore';

describe('automationsStore', () => {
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
});
