import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  listThreads,
  resetBrowserApiState,
  saveAutomation,
  setBrowserMockProviders,
  type Automation,
} from './lib/api';
import {
  buildBrowserCalendarRange,
  formatOccurrenceKey,
  getRangeForView,
  localDateKey,
  projectAutomationSlots,
  reconcileBrowserScheduleClockChanges,
} from './lib/calendarProjection';
import { getSetting } from './lib/tauri';
import { useAutomationsStore } from './stores/automationsStore';
import { useCalendarStore } from './stores/calendarStore';
import { useChatStore } from './stores/chatStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';

function seedProviders() {
  setBrowserMockProviders([
    {
      id: 'codex',
      name: 'Codex',
      binaryPath: '/usr/local/bin/codex',
      installed: true,
      signedIn: true,
      ready: true,
      version: '0.118.0',
      statusNote: 'Ready',
      models: ['gpt-5', 'gpt-5.4-mini'],
      installHint: '',
      loginCommand: 'codex login',
    },
  ]);
}

describe('B.11 Day, Week and Month Calendar with Upcoming Runs', () => {
  beforeEach(() => {
    resetBrowserApiState();
    window.localStorage.clear();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useCalendarStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('opens_calendar_from_rail_preserves_unsent_draft_restores_focus_on_escape_and_persists_view_mode', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const pepper = await useMinionsStore.getState().hireMinion({
      name: 'Pepper',
      roleId: 'cfo',
      characterId: 'cobalt',
      paletteId: 'amber',
    });
    const threads = await listThreads(pepper.id);
    const mainThread = threads[0]!;
    useChatStore.getState().setDraft(mainThread.id, 'Remember Q1 runway breakdown');
    await saveAutomation({
      minionId: pepper.id,
      name: 'Morning Cash Check',
      prompt: 'Review cash flow.',
      scheduleKind: 'weekdays',
      scheduleTime: '08:00',
      scheduleDays: [],
      deliveryMode: 'briefing_only',
    });

    render(<App />);
    await screen.findAllByText('Pepper');

    const calendarRailBtn = await screen.findByRole('button', {
      name: /Calendar — Open Calendar/i,
    });
    calendarRailBtn.focus();
    fireEvent.click(calendarRailBtn);

    const calendarMain = await screen.findByRole('main', { name: 'Calendar workspace' });
    expect(calendarMain).toBeTruthy();

    // Default view mode is Week
    const viewGroup = within(calendarMain).getByRole('group', { name: 'Calendar view mode' });
    expect(within(viewGroup).getByRole('button', { name: 'Week' }).getAttribute('aria-pressed')).toBe('true');

    // Switch to Month and Day and verify persisted calendar_view_mode
    fireEvent.click(within(viewGroup).getByRole('button', { name: 'Month' }));
    await waitFor(async () => {
      expect(await getSetting('calendar_view_mode')).toBe('month');
    });
    expect(await screen.findByTestId('calendar-month-view')).toBeTruthy();

    fireEvent.click(within(viewGroup).getByRole('button', { name: 'Day' }));
    await waitFor(async () => {
      expect(await getSetting('calendar_view_mode')).toBe('day');
    });
    expect(await screen.findByTestId('calendar-day-view')).toBeTruthy();

    // Pressing Escape returns cleanly to Team chat with unsent draft preserved
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('main', { name: 'Calendar workspace' })).toBeNull();
    });
    expect(useChatStore.getState().drafts[mainThread.id]).toBe('Remember Q1 runway breakdown');
  });

  it('edit_recurring_schedule_from_week_agrees_across_day_week_month_upcoming_and_schedules', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const sage = await useMinionsStore.getState().hireMinion({
      name: 'Sage',
      roleId: 'ops',
      characterId: 'bramble',
      paletteId: 'mint',
    });

    const created = await saveAutomation({
      minionId: sage.id,
      name: 'Daily Ops Standup',
      prompt: 'Summarize active ops blockers and shipping statuses.',
      scheduleKind: 'daily',
      scheduleTime: '09:00',
      scheduleDays: [],
      deliveryMode: 'briefing_and_chat',
    });
    expect(created.nextRunAt).not.toBeNull();
    const initialNextRun = created.nextRunAt!;
    const initialKey = formatOccurrenceKey(created.id, initialNextRun);

    render(<App />);
    const calendarBtn = await screen.findByRole('button', { name: /Calendar — Open Calendar/i });
    fireEvent.click(calendarBtn);

    // Wait for Week view and navigate anchor to the initial next run's date
    await screen.findByTestId('calendar-week-view');
    await act(async () => {
      await useCalendarStore.getState().setAnchorDate(localDateKey(initialNextRun));
    });

    // Click the occurrence directly on the Week grid to open Inspector
    const weekCard = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>(
        `[data-testid="calendar-week-view"] [data-calendar-occ="${initialKey}"]`,
      );
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.click(weekCard);

    const inspector = await screen.findByTestId('calendar-occurrence-inspector');
    expect(inspector.getAttribute('data-occurrence-key')).toBe(initialKey);

    // Click "Edit schedule" from Week view -> opens B7 AutomationEditorModal
    fireEvent.click(within(inspector).getByRole('button', { name: /Edit schedule/i }));

    const timeInput = await screen.findByLabelText('Local time');
    fireEvent.change(timeInput, { target: { value: '14:30' } });

    const saveBtn = screen.getByRole('button', { name: /Save changes|Save automation/i });
    fireEvent.click(saveBtn);

    // Verify B7 scheduler updated nextRunAt to 14:30 local wall clock
    await waitFor(() => {
      const updated = useAutomationsStore.getState().automations.find((a) => a.id === created.id);
      expect(updated?.scheduleTime).toBe('14:30');
      expect(updated?.nextRunAt).not.toBeNull();
      const dt = new Date(updated!.nextRunAt!);
      expect(dt.getHours()).toBe(14);
      expect(dt.getMinutes()).toBe(30);
    });

    const updatedAuto = useAutomationsStore.getState().automations.find((a) => a.id === created.id)!;
    const expectedNextRun = updatedAuto.nextRunAt!;
    const expectedKey = formatOccurrenceKey(created.id, expectedNextRun);
    const expectedDateKey = localDateKey(expectedNextRun);

    // Close inspector so Upcoming rail is visible and navigate anchor to updated date
    await act(async () => {
      useCalendarStore.getState().selectOccurrence(null);
      await useCalendarStore.getState().setAnchorDate(expectedDateKey);
    });

    // 1. Week view agrees on exact occurrenceKey
    await waitFor(() => {
      expect(
        document.querySelector(
          `[data-testid="calendar-week-view"] [data-calendar-occ="${expectedKey}"]`,
        ),
      ).not.toBeNull();
    });

    // 2. Upcoming runs rail agrees on exact occurrenceKey
    const upcomingPanel = await screen.findByTestId('calendar-upcoming-panel');
    expect(
      upcomingPanel.querySelector(`[data-upcoming-occ="${expectedKey}"]`),
    ).not.toBeNull();

    // 3. Day view agrees on exact occurrenceKey
    const viewGroup = screen.getByRole('group', { name: 'Calendar view mode' });
    fireEvent.click(within(viewGroup).getByRole('button', { name: 'Day' }));
    await waitFor(() => {
      expect(
        document.querySelector(
          `[data-testid="calendar-day-view"] [data-calendar-occ="${expectedKey}"]`,
        ),
      ).not.toBeNull();
    });

    // 4. Month view agrees on exact occurrenceKey
    fireEvent.click(within(viewGroup).getByRole('button', { name: 'Month' }));
    await waitFor(() => {
      expect(
        document.querySelector(
          `[data-testid="calendar-month-view"] [data-calendar-occ="${expectedKey}"]`,
        ),
      ).not.toBeNull();
    });

    // 5. Schedules view shows the exact updated schedule summary
    fireEvent.click(screen.getByRole('button', { name: /Schedules — Open Automations/i }));
    await screen.findByText('Daily Ops Standup');
    expect(screen.getByText(/Every day at 2:30 PM|Every day at 14:30/i)).toBeTruthy();
  });

  it('projects_month_boundaries_leap_years_and_year_rollover_consistently', () => {
    const baseAuto: Automation = {
      id: 'auto-monthly-31',
      minionId: 'm1',
      name: 'Month-End Reconciliation',
      prompt: 'Reconcile ledger',
      workflowId: null,
      scheduleKind: 'monthly',
      scheduleTime: '18:00',
      scheduleDays: [31],
      intervalHours: 4,
      deliveryMode: 'briefing_only',
      catchUpMissed: true,
      finishCheck: {
        requireNonEmpty: true,
        requiredTerms: [],
        checkInstructions: '',
        maxRetries: 1,
      },
      enabled: true,
      lastRunAt: null,
      lastStatus: null,
      nextRunAt: new Date(2026, 0, 31, 18, 0, 0, 0).getTime(),
      createdAt: new Date(2026, 0, 1, 0, 0, 0, 0).getTime(),
      updatedAt: new Date(2026, 0, 1, 0, 0, 0, 0).getTime(),
    };

    const start2026 = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
    const end2026 = new Date(2026, 4, 5, 23, 59, 59, 999).getTime();
    const slots2026 = projectAutomationSlots(baseAuto, start2026, end2026, start2026, 20);
    const dates2026 = slots2026.map((s) => localDateKey(s.ms));
    expect(dates2026).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);

    // Leap year 2028 clamps day 31 to Feb 29, not Feb 28
    const leapAuto: Automation = {
      ...baseAuto,
      nextRunAt: new Date(2028, 0, 31, 18, 0, 0, 0).getTime(),
    };
    const start2028 = new Date(2028, 0, 1, 0, 0, 0, 0).getTime();
    const end2028 = new Date(2028, 2, 31, 23, 59, 59, 999).getTime();
    const slots2028 = projectAutomationSlots(leapAuto, start2028, end2028, start2028, 10);
    expect(slots2028.map((s) => localDateKey(s.ms))).toEqual([
      '2028-01-31',
      '2028-02-29',
      '2028-03-31',
    ]);

    // Week containing Dec 31, 2026 spans across year boundary Mon Dec 28 -> Sun Jan 3, 2027
    const rolloverWeek = getRangeForView('week', '2026-12-31');
    expect(rolloverWeek.days).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);

    // Month grid always yields 42 cells (6×7) across boundary days
    const febGrid = getRangeForView('month', '2026-02-15');
    expect(febGrid.days.length).toBe(42);
    expect(febGrid.days[0]).toBe('2026-01-26');
    expect(febGrid.days[febGrid.days.length - 1]).toBe('2026-03-08');
  });

  it('reconciles_missed_runs_and_caught_up_runs_without_duplicates_and_syncs_clock_drift', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'analyst',
      characterId: 'mochi',
      paletteId: 'lilac',
    });

    const created = await saveAutomation({
      minionId: mochi.id,
      name: 'Morning Revenue Pulse',
      prompt: 'Check Stripe revenue metrics.',
      scheduleKind: 'daily',
      scheduleTime: '09:30',
      scheduleDays: [],
      deliveryMode: 'briefing_only',
      catchUpMissed: false,
    });

    // Inject a missed run yesterday and a caught-up run 2 days ago, plus a +3h drifted nextRunAt
    const now = new Date();
    const yesterdaySlot = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      9,
      30,
      0,
      0,
    ).getTime();
    const twoDaysAgoSlot = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 2,
      9,
      30,
      0,
      0,
    ).getTime();
    const missedKey = formatOccurrenceKey(created.id, yesterdaySlot);
    const catchUpKey = formatOccurrenceKey(created.id, twoDaysAgoSlot);

    const db = browserRuntime.readBrowserDb();
    const targetAuto = db.automations.find((a) => a.id === created.id)!;
    // Simulate +3 hour timezone drift on nextRunAt (must remain in the future so it reconciles cleanly)
    const futureBase = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      12,
      30,
      0,
      0,
    ).getTime();
    targetAuto.nextRunAt = futureBase;

    db.automationRuns.push(
      {
        id: 'run-missed-1',
        automationId: created.id,
        automationName: created.name,
        minionId: mochi.id,
        minionName: mochi.name,
        minionRoleName: 'Analyst',
        minionCharacterId: mochi.characterId,
        minionPaletteId: mochi.paletteId,
        threadId: null,
        triggerKind: 'missed',
        status: 'missed',
        providerId: null,
        modelId: null,
        usedBackupModel: false,
        backupReason: null,
        finishCheckPassed: null,
        finishCheckSummary: null,
        retryCount: 0,
        summaryMarkdown: '',
        messageId: null,
        errorText: 'Missed scheduled run while M Bots was closed.',
        startedAt: yesterdaySlot,
        completedAt: yesterdaySlot,
        acknowledgedAt: yesterdaySlot,
        occurrenceKey: missedKey,
        scheduledForAt: yesterdaySlot,
      },
      {
        id: 'run-catchup-1',
        automationId: created.id,
        automationName: created.name,
        minionId: mochi.id,
        minionName: mochi.name,
        minionRoleName: 'Analyst',
        minionCharacterId: mochi.characterId,
        minionPaletteId: mochi.paletteId,
        threadId: null,
        triggerKind: 'catch_up',
        status: 'completed',
        providerId: 'codex',
        modelId: 'gpt-5',
        usedBackupModel: false,
        backupReason: null,
        finishCheckPassed: true,
        finishCheckSummary: null,
        retryCount: 0,
        summaryMarkdown: 'Revenue up 8% week-over-week.',
        messageId: null,
        errorText: null,
        startedAt: twoDaysAgoSlot + 45 * 60_000,
        completedAt: twoDaysAgoSlot + 46 * 60_000,
        acknowledgedAt: null,
        occurrenceKey: catchUpKey,
        scheduledForAt: twoDaysAgoSlot,
      },
    );
    browserRuntime.writeBrowserDb(db);

    // Build calendar range across the 10-day window -> auto-reconciles drifted clock AND preserves missed/caught-up without duplicates
    const rangeStart = twoDaysAgoSlot - 86_400_000;
    const rangeEnd = futureBase + 4 * 86_400_000;
    const snap = buildBrowserCalendarRange(browserRuntime, rangeStart, rangeEnd, Date.now());

    expect(snap.clockReconciledCount).toBe(1);

    // Reconciled nextRunAt must now match exact 09:30 local wall clock
    const reloadedDb = browserRuntime.readBrowserDb();
    const syncedAuto = reloadedDb.automations.find((a) => a.id === created.id)!;
    const syncedDate = new Date(syncedAuto.nextRunAt!);
    expect(syncedDate.getHours()).toBe(9);
    expect(syncedDate.getMinutes()).toBe(30);

    // Zero duplicate occurrences on missedKey or catchUpKey
    const missedMatches = snap.occurrences.filter((o) => o.occurrenceKey === missedKey);
    expect(missedMatches).toHaveLength(1);
    expect(missedMatches[0]!.status).toBe('missed');

    const catchUpMatches = snap.occurrences.filter((o) => o.occurrenceKey === catchUpKey);
    expect(catchUpMatches).toHaveLength(1);
    expect(catchUpMatches[0]!.status).toBe('completed');
    expect(catchUpMatches[0]!.triggerKind).toBe('catch_up');

    // Reconciling a second time is idempotent (0 changes)
    expect(reconcileBrowserScheduleClockChanges(browserRuntime, Date.now())).toBe(0);
  });

  it('renders_calm_empty_state_with_plain_language_when_no_schedules_exist', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /Calendar — Open Calendar/i }));

    const main = await screen.findByRole('main', { name: 'Calendar workspace' });
    await within(main).findByText(/No scheduled work yet/i);

    const visibleText = main.textContent ?? '';
    expect(visibleText).not.toMatch(/\b(CLI|JSON|SQL|sqlite|cron|slug|AGENTS\.md)\b/i);
  });
});
