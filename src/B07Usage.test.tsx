import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { browserRuntime, resetBrowserApiState } from './lib/api';
import { resetAppReadyForTests } from './lib/appReady';
import { recordBrowserUsageAttempt } from './lib/browserUsage';
import * as usageApi from './lib/usageApi';
import { useAppsStore } from './stores/appsStore';
import {
  teardownAutomationEventSubscription,
  useAutomationsStore,
} from './stores/automationsStore';
import { useBotActivityStore } from './stores/botActivityStore';
import { useBrowserStore } from './stores/browserStore';
import { useChannelsStore } from './stores/channelsStore';
import { useChatStore } from './stores/chatStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';
import { useToastStore } from './stores/toastStore';
import { useUsageStore } from './stores/usageStore';

function resetAll() {
  resetAppReadyForTests();
  teardownAutomationEventSubscription();
  resetBrowserApiState();
  window.localStorage.clear();
  useBotActivityStore.getState().reset();
  useRolesStore.getState().reset();
  useMinionsStore.getState().reset();
  useChatStore.getState().reset();
  useChannelsStore.getState().reset();
  useAppsStore.getState().reset();
  useBrowserStore.getState().reset();
  useAutomationsStore.getState().reset();
  useProvidersStore.getState().reset();
  useUsageStore.getState().reset();
  useToastStore.setState({ toasts: [] });
}

describe('B.07 Usage dashboard, budgets and alerts', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never calls usage dashboard or budget APIs when opening Team', async () => {
    const dashSpy = vi.spyOn(usageApi, 'getUsageDashboard');
    const budgetsSpy = vi.spyOn(usageApi, 'listUsageBudgets');
    const alertsSpy = vi.spyOn(usageApi, 'listUsageBudgetAlerts');

    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    useMinionsStore.getState().selectMinion(bot.id);

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    expect(dashSpy).not.toHaveBeenCalled();
    expect(budgetsSpy).not.toHaveBeenCalled();
    expect(alertsSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('figure', { name: /daily usage trend/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /budgets and warnings/i })).not.toBeInTheDocument();
  });

  it('supports ranges, multi-select filters, chart keyboard & table parity, breakdowns, budget warning, Briefing handoff and focus/draft recovery', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();

    const sales = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const ops = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'ops',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    useMinionsStore.getState().selectMinion(sales.id);

    const now = Date.now();
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      status: 'completed',
      minionId: sales.id,
      minionName: 'Bramble',
      uncachedInputTokens: 300,
      cacheReadTokens: 100,
      outputTokens: 100,
      startedAt: now - 3_600_000,
      completedAt: now - 3_595_000,
    });
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'claude',
      accountId: 'sys-claude',
      accountName: 'Claude (System)',
      modelId: 'claude-sonnet-4',
      attemptKind: 'chat',
      status: 'completed',
      minionId: ops.id,
      minionName: 'Mochi',
      uncachedInputTokens: 200,
      cacheReadTokens: 50,
      outputTokens: 150,
      reportedCostUsd: 0.45,
      startedAt: now - 2 * 86_400_000,
      completedAt: now - 2 * 86_400_000 + 2000,
    });

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    const teamDraft = 'Hold this Q4 pricing draft during usage & briefing review.';
    fireEvent.change(composer, { target: { value: teamDraft } });

    // Open Usage from left rail.
    fireEvent.click(screen.getByRole('button', { name: /usage — open usage and history/i }));
    const usageMain = await screen.findByRole('main', { name: 'Usage' });

    // Wait for dashboard + lazy trend chart on the default Tokens tab.
    await within(usageMain).findByRole('figure', { name: /daily usage trend/i });

    // Switch ranges (Past 24h shows 1 attempt, 7 days shows 2 attempts).
    fireEvent.click(within(usageMain).getByRole('button', { name: 'Past 24h' }));
    await waitFor(() => {
      expect(within(usageMain).getByRole('button', { name: 'Past 24h' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(within(usageMain).getByText('M Bots 1 · Imported 0')).toBeInTheDocument();
    });
    fireEvent.click(within(usageMain).getByRole('button', { name: '7 days' }));
    await waitFor(() => {
      expect(within(usageMain).getByText('M Bots 2 · Imported 0')).toBeInTheDocument();
    });

    // Switch to Cost tab & navigate keyboard day listbox + Escape clears active day.
    const usageTabs = within(usageMain).getByRole('tablist', { name: /usage sections/i });
    fireEvent.click(within(usageTabs).getByRole('tab', { name: 'Cost' }));
    expect(within(usageMain).getAllByText(/Estimated USD/i).length).toBeGreaterThan(0);
    expect(within(usageMain).getAllByText(/Reported USD/i).length).toBeGreaterThan(0);

    const dayListbox = within(usageMain).getByRole('listbox', { name: /inspect daily usage/i });
    fireEvent.keyDown(dayListbox, { key: 'End' });
    fireEvent.keyDown(dayListbox, { key: 'Enter' });
    await waitFor(() => {
      expect(within(usageMain).getByRole('button', { name: /remove day:/i })).toBeInTheDocument();
    });
    fireEvent.keyDown(dayListbox, { key: 'Escape' });
    await waitFor(() => {
      expect(within(usageMain).queryByRole('button', { name: /remove day:/i })).not.toBeInTheDocument();
    });
    // Usage view must stay open after Escape closed the active chart day!
    expect(screen.getByRole('main', { name: 'Usage' })).toBeInTheDocument();

    // Multi-select filter by Providers = Codex, test Escape closes only dropdown (M8), verify removable chip and Clear all.
    const providerTrigger = within(usageMain).getByRole('button', { name: /^Filter by Providers$/i });
    fireEvent.click(providerTrigger);
    const providerMenu = within(usageMain).getByRole('region', { name: /providers filter options/i });
    fireEvent.keyDown(providerMenu, { key: 'Escape' });
    expect(within(usageMain).queryByRole('region', { name: /providers filter options/i })).not.toBeInTheDocument();
    expect(screen.getByRole('main', { name: 'Usage' })).toBeInTheDocument();

    fireEvent.click(providerTrigger);
    const reopenedMenu = within(usageMain).getByRole('region', { name: /providers filter options/i });
    fireEvent.click(within(reopenedMenu).getByLabelText(/codex/i));
    await waitFor(() => {
      expect(within(usageMain).getByRole('button', { name: /remove provider: codex/i })).toBeInTheDocument();
      expect(within(usageMain).getByText('M Bots 1 · Imported 0')).toBeInTheDocument();
    });
    fireEvent.click(within(usageMain).getByRole('button', { name: /clear all/i }));
    await waitFor(() => {
      expect(within(usageMain).getByText('M Bots 2 · Imported 0')).toBeInTheDocument();
    });

    // Open equivalent HTML day table and verify Coverage column exists (M8).
    fireEvent.click(within(usageMain).getByText(/daily values table/i));
    expect(within(usageMain).getByRole('columnheader', { name: 'Coverage' })).toBeInTheDocument();

    // Breakdown tabs & drill-down by Bot.
    fireEvent.click(within(usageMain).getByRole('tab', { name: 'Bot' }));
    const breakdownsSection = within(usageMain).getByRole('region', { name: /usage breakdown/i });
    const drillBtn = await within(breakdownsSection).findByRole('button', { name: /bramble/i });
    fireEvent.click(drillBtn);
    await waitFor(() => {
      expect(within(usageMain).getByRole('button', { name: /remove bot: bramble/i })).toBeInTheDocument();
    });
    fireEvent.click(within(usageMain).getByRole('button', { name: /clear all/i }));

    // Open Limits tab before creating a warn-only monthly token budget (limit 400 @ 80% = 320 tokens)
    fireEvent.click(within(usageTabs).getByRole('tab', { name: 'Limits' }));
    const addBudgetBtn = await within(usageMain).findByRole('button', { name: /add budget/i });
    fireEvent.click(addBudgetBtn);
    const modal = await screen.findByRole('dialog');

    fireEvent.change(within(modal).getByLabelText(/budget measurement/i), {
      target: { value: 'tokens' },
    });
    // Verify inline validation on invalid input before saving.
    const limitInput = within(modal).getByLabelText(/token limit/i);
    fireEvent.change(limitInput, { target: { value: '0' } });
    fireEvent.click(within(modal).getByRole('button', { name: /save budget/i }));
    expect(within(modal).getByRole('alert')).toBeInTheDocument();

    // Enter valid 400 tokens limit and save.
    fireEvent.change(limitInput, { target: { value: '400' } });
    fireEvent.click(within(modal).getByRole('button', { name: /save budget/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(within(usageMain).getByRole('status')).toHaveTextContent(/1 budget warning/i);
    });

    // Open Morning Briefing -> verify UsageWarningLink appears and only fetches alerts (not full dashboard).
    fireEvent.click(screen.getByRole('button', { name: /briefing — open morning briefing/i }));
    const briefingMain = await screen.findByRole('main', { name: /morning business briefing/i });
    const reviewLink = await within(briefingMain).findByRole('button', {
      name: /review in usage/i,
    });
    expect(within(briefingMain).getByText(/1 budget warning/i)).toBeInTheDocument();

    // Click "Review in Usage" -> jumps to Usage budgets section.
    fireEvent.click(reviewLink);
    const usageFromBriefing = await screen.findByRole('main', { name: 'Usage' });
    const statusBanner = await within(usageFromBriefing).findByRole('status');
    expect(statusBanner).toHaveTextContent(/1 budget warning/i);

    // Dismiss warning in Usage -> banner disappears.
    fireEvent.click(within(statusBanner).getByRole('button', { name: /dismiss warning/i }));
    await waitFor(() => {
      expect(within(usageFromBriefing).queryByRole('status')).not.toBeInTheDocument();
    });

    // Press Escape -> returns to Morning Briefing with warning link gone & focus restored to Briefing heading!
    fireEvent.keyDown(window, { key: 'Escape' });
    const returnedBriefing = await screen.findByRole('main', { name: /morning business briefing/i });
    await waitFor(() => {
      expect(within(returnedBriefing).queryByRole('button', { name: /review in usage/i })).not.toBeInTheDocument();
      const heading = returnedBriefing.querySelector('[data-briefing-heading="true"]');
      expect(document.activeElement).toBe(heading);
    });

    // Switch back to Team -> unsent draft is completely preserved!
    fireEvent.click(screen.getByRole('button', { name: /^Team$/ }));
    const restoredComposer = await screen.findByRole('textbox', { name: /message bramble/i });
    expect(restoredComposer).toHaveValue(teamDraft);
  });

  it('recovers cleanly from a failed dashboard refresh via Retry without flashing zero', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    useMinionsStore.getState().selectMinion(bot.id);

    const realGetDash = usageApi.getUsageDashboard;
    const spy = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockRejectedValueOnce(new Error('Usage database temporarily busy.'))
      .mockImplementation((q) => realGetDash(q));

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.click(screen.getByRole('button', { name: /usage — open usage and history/i }));
    const usageMain = await screen.findByRole('main', { name: 'Usage' });

    const retryBtn = await within(usageMain).findByRole('button', { name: /^Retry$/i });
    expect(within(usageMain).getByText(/usage database temporarily busy/i)).toBeInTheDocument();
    // KPI cards must NOT flash "0" while dashboard is unloaded!
    const totalsSection = within(usageMain).getByRole('region', { name: /usage totals/i });
    expect(within(totalsSection).getAllByText('—').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(within(usageMain).queryByText(/usage database temporarily busy/i)).not.toBeInTheDocument();
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('renders undated quota uncertainty notes and closes the budget modal cleanly when post-save alert refresh fails (M4 & M5)', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    useMinionsStore.getState().selectMinion(bot.id);

    // Seed an undated available quota snapshot (capturedAt: 0) with an uncertainty note.
    const db = browserRuntime.readBrowserDb();
    browserRuntime.writeBrowserDb({
      ...db,
      usageState: {
        records: [],
        consentByAccountId: {},
        quotaByAccountId: {
          'sys-codex': [
            {
              id: 'q-undated',
              computerId: 'local',
              providerId: 'codex',
              accountId: 'sys-codex',
              vendorAccountFingerprint: null,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 42,
              resetsAt: Date.now() + 3600_000,
              status: 'available',
              note: 'Limit observation time unavailable — refresh quota to verify.',
              capturedAt: 0,
            },
          ],
        },
        budgets: [],
        budgetAlerts: [],
      },
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.click(screen.getByRole('button', { name: /usage — open usage and history/i }));
    const usageMain = await screen.findByRole('main', { name: 'Usage' });

    // Open Limits tab before checking Subscription limits and Budgets.
    const tablist = await within(usageMain).findByRole('tablist', { name: /usage sections/i });
    fireEvent.click(within(tablist).getByRole('tab', { name: 'Limits' }));

    // Medium #5: undated available reading shows percentage AND observation time unavailable + note.
    const limits = await within(usageMain).findByRole('region', { name: /subscription limits/i });
    expect(within(limits).getByText(/42% used.*observation time unavailable/i)).toBeInTheDocument();
    expect(
      within(limits).getByText(/Limit observation time unavailable — refresh quota to verify/i),
    ).toBeInTheDocument();

    // Medium #4: if alert refresh fails after budget creation commits, modal STILL closes,
    // budget appears in list, alertsError banner renders stably across live refresh events,
    // and Retry clears the error once reads recover without creating duplicate budgets.
    const realListAlerts = usageApi.listUsageBudgetAlerts;
    const alertsSpy = vi
      .spyOn(usageApi, 'listUsageBudgetAlerts')
      .mockRejectedValue(new Error('Budget check unavailable.'));

    fireEvent.click(await within(usageMain).findByRole('button', { name: /add budget/i }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(/budget limit \(usd\)/i), {
      target: { value: '15.00' },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: /save budget/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await within(usageMain).findByText(/Budget check unavailable/i)).toBeInTheDocument();
    expect(useUsageStore.getState().budgets).toHaveLength(1);

    alertsSpy.mockImplementation(() => realListAlerts());
    fireEvent.click(within(usageMain).getByRole('button', { name: /^Retry$/i }));
    await waitFor(() => {
      expect(within(usageMain).queryByText(/Budget check unavailable/i)).not.toBeInTheDocument();
    });
    expect(useUsageStore.getState().budgets).toHaveLength(1);
  });
});
