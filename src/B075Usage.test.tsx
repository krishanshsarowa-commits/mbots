import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { LedMeter } from './ui';
import { browserRuntime, resetBrowserApiState } from './lib/api';
import * as usageApi from './lib/usageApi';
import { resetAppReadyForTests } from './lib/appReady';
import {
  browserCreateUsageBudget,
  browserSetProviderHistoryAccess,
  recordBrowserUsageAttempt,
} from './lib/browserUsage';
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

describe('B.07.5 3-tab Usage, Limits, LED meters & Briefing handoff (Task 7)', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('three_tabs_keep_filters_and_open_matching_ledger without the old Usage side rail', async () => {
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
      reportedCostUsd: null,
      startedAt: now - 3_600_000,
      completedAt: now - 3_595_000,
    });
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'claude',
      accountId: 'sys-claude',
      accountName: 'Claude Code (System)',
      modelId: 'claude-sonnet-4',
      attemptKind: 'chat',
      status: 'completed',
      minionId: ops.id,
      minionName: 'Mochi',
      uncachedInputTokens: 200,
      cacheReadTokens: 0,
      outputTokens: 100,
      reportedCostUsd: 1.25,
      startedAt: now - 2 * 86_400_000,
      completedAt: now - 2 * 86_400_000 + 1000,
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    fireEvent.click(screen.getByRole('button', { name: /usage — open usage and history/i }));
    const usageMain = await screen.findByRole('main', { name: 'Usage' });

    // Old Usage-only side rail must be gone!
    expect(screen.queryByRole('complementary', { name: /usage filters/i })).toBeNull();

    // Strict 3-tab tablist: Cost | Tokens | Limits, defaulting to Tokens & 7 days
    const tablist = await within(usageMain).findByRole('tablist', { name: /usage sections/i });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Cost', 'Tokens', 'Limits']);
    expect(within(tablist).getByRole('tab', { name: 'Tokens' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(usageMain).getByRole('button', { name: '7 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Switch range to 30 days and filter Providers -> Codex
    fireEvent.click(within(usageMain).getByRole('button', { name: '30 days' }));
    await waitFor(() =>
      expect(within(usageMain).getByRole('button', { name: '30 days' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    fireEvent.click(within(usageMain).getByRole('button', { name: /filter by providers/i }));
    const provRegion = within(usageMain).getByRole('region', { name: /providers filter options/i });
    fireEvent.click(within(provRegion).getByRole('checkbox', { name: /codex/i }));
    await waitFor(() =>
      expect(within(usageMain).getByRole('button', { name: /remove provider: codex/i })).toBeTruthy(),
    );

    // Switch to Cost tab -> preserves 30 days & Provider: Codex filter, shows Estimated USD and Reported USD separately
    fireEvent.click(within(tablist).getByRole('tab', { name: 'Cost' }));
    expect(within(tablist).getByRole('tab', { name: 'Cost' })).toHaveAttribute('aria-selected', 'true');
    expect(within(usageMain).getByRole('button', { name: '30 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(usageMain).getByRole('button', { name: /remove provider: codex/i })).toBeTruthy();
    expect(within(usageMain).getAllByText(/estimated usd/i).length).toBeGreaterThan(0);
    expect(within(usageMain).getAllByText(/reported usd/i).length).toBeGreaterThan(0);

    // Activity ledger starts collapsed; clicking a breakdown row expands it & shows matching records
    const ledgerToggle = within(usageMain).getByRole('button', { name: /activity ledger/i });
    expect(ledgerToggle).toHaveAttribute('aria-expanded', 'false');
    const breakdownSection = within(usageMain).getByRole('region', { name: /usage breakdown/i });
    fireEvent.click(within(breakdownSection).getByRole('button', { name: /gpt-5/i }));

    await waitFor(() => {
      expect(within(usageMain).getByRole('button', { name: /activity ledger/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
    const ledgerSection = within(usageMain).getByRole('region', { name: /activity ledger/i });
    expect(within(ledgerSection).getByText('Bramble')).toBeTruthy();
    expect(within(ledgerSection).queryByText('Mochi')).toBeNull();
  });

  it('unknown_quota_has_no_meter_value on Limits tab and exposes named meter only for known values', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: /usage — open usage and history/i }));
    const usageMain = await screen.findByRole('main', { name: 'Usage' });

    const tablist = await within(usageMain).findByRole('tablist', { name: /usage sections/i });
    fireEvent.click(within(tablist).getByRole('tab', { name: 'Limits' }));

    // Limits tab hides irrelevant date range buttons and shows Subscription limits + Budgets
    expect(within(usageMain).queryByRole('group', { name: /date range/i })).toBeNull();
    const limitsSection = await within(usageMain).findByRole('region', {
      name: /subscription limits/i,
    });

    // Initially all unrefreshed quotas are Unknown -> ZERO role="meter" elements!
    expect(within(limitsSection).queryAllByRole('meter')).toHaveLength(0);
    expect(within(limitsSection).getAllByText(/unknown/i).length).toBeGreaterThan(0);

    // Enable consent for Codex and manually refresh Codex quota -> known remaining % renders a named role="meter"
    await browserSetProviderHistoryAccess(browserRuntime, 'sys-codex', true);
    fireEvent.click(
      within(limitsSection).getByRole('button', { name: /refresh quota for codex \(system\)/i }),
    );
    await waitFor(() => {
      expect(within(limitsSection).getAllByRole('meter').length).toBeGreaterThan(0);
    });
  });

  it('briefing_opens_limits_before_focusing_budgets and dismisses once for the period', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    useMinionsStore.getState().selectMinion(bot.id);

    // Seed exact $40.00 estimated spend (gpt-5 output = $10/M -> 4M output tokens = $40.00)
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      status: 'completed',
      minionId: bot.id,
      minionName: 'Bramble',
      uncachedInputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 4_000_000,
      startedAt: Date.now() - 60_000,
    });
    await browserCreateUsageBudget(browserRuntime, {
      scopeKind: 'workspace',
      scopeId: '',
      sourceMode: 'mbots',
      metric: 'estimated_usd',
      period: 'month',
      limitUnits: 50_000_000,
      warningPercent: 80,
      enabled: true,
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    // Open Morning Briefing -> click Review in Usage
    fireEvent.click(screen.getByRole('button', { name: /briefing — open morning briefing/i }));
    const reviewBtn = await screen.findByRole('button', { name: /review in usage/i });
    fireEvent.click(reviewBtn);

    // Usage MUST switch to Limits tab automatically and focus the Budgets & warnings section!
    const usageMain = await screen.findByRole('main', { name: 'Usage' });
    const tablist = await within(usageMain).findByRole('tablist', { name: /usage sections/i });
    await waitFor(() => {
      expect(within(tablist).getByRole('tab', { name: 'Limits' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
    const budgetsRegion = await within(usageMain).findByRole('region', {
      name: /budgets and warnings/i,
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(budgetsRegion);
    });

    // Dismiss the warning once -> alert clears and budget meter still reflects $40 / $50 used (80%)
    const dismissBtn = await within(usageMain).findByRole('button', {
      name: /dismiss warning for all workspace usage/i,
    });
    fireEvent.click(dismissBtn);
    await waitFor(() => {
      expect(within(usageMain).queryByRole('region', { name: /active budget warnings/i })).toBeNull();
    });
    const budgetMeter = within(budgetsRegion).getByRole('meter');
    expect(budgetMeter).toHaveAttribute('aria-valuenow', '80');
  });

  it('LedMeter handles 0%, 1%, 77%, 100%, over-100%, expired, and null cleanly', () => {
    const { rerender } = render(
      <LedMeter label="Quota" percent={0} valueText="0% left" tone="alert" />,
    );
    expect(screen.getByRole('meter', { name: 'Quota' })).toHaveAttribute('aria-valuenow', '0');

    rerender(<LedMeter label="Quota" percent={1} valueText="1% left" />);
    expect(screen.getByRole('meter', { name: 'Quota' })).toHaveAttribute('aria-valuenow', '1');

    rerender(<LedMeter label="Quota" percent={77} valueText="77% left" />);
    expect(screen.getByRole('meter', { name: 'Quota' })).toHaveAttribute('aria-valuenow', '77');

    rerender(<LedMeter label="Quota" percent={100} valueText="100% left" />);
    expect(screen.getByRole('meter', { name: 'Quota' })).toHaveAttribute('aria-valuenow', '100');

    // Over 100%: keeps WAI-ARIA numeric range valid (0..100) while preserving exact >100% overage in aria-valuetext!
    rerender(
      <LedMeter
        label="Monthly budget"
        percent={124.5}
        valueText="124.5% used ($62.25 of $50.00)"
        thresholdPercent={80}
        tone="alert"
      />,
    );
    const overMeter = screen.getByRole('meter', { name: 'Monthly budget' });
    expect(overMeter).toHaveAttribute('aria-valuemin', '0');
    expect(overMeter).toHaveAttribute('aria-valuemax', '100');
    expect(overMeter).toHaveAttribute('aria-valuenow', '100');
    expect(overMeter).toHaveAttribute('aria-valuetext', '124.5% used ($62.25 of $50.00)');

    // Expired / Unknown (null): MUST NOT render role="meter"!
    rerender(<LedMeter label="Quota" percent={null} valueText="Expired — refresh quota" />);
    expect(screen.queryByRole('meter')).toBeNull();
    expect(screen.getByText(/expired — refresh quota/i)).toBeTruthy();
  });

  it('hides stale Model rows when switching Breakdown to Account is delayed or fails (Review #2 Medium #3)', async () => {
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
      cacheReadTokens: 100,
      outputTokens: 150,
      startedAt: Date.now() - 1_800_000,
    });
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().recheckAccounts();

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /usage — open usage and history/i }));
    const usageMain = await screen.findByRole('main', { name: 'Usage' });
    const breakdownTablist = await within(usageMain).findByRole('tablist', {
      name: /breakdown dimension/i,
    });

    // Wait for Model breakdown row 'gpt-5' to appear
    await within(usageMain).findByRole('button', { name: /gpt-5/i });

    // Inject failure on Account breakdown switch -> 'gpt-5' MUST disappear and NOT stay clickable under Account!
    const failAccount = vi
      .spyOn(usageApi, 'getUsageDashboard')
      .mockRejectedValueOnce(new Error('Account breakdown temporarily unavailable'));
    fireEvent.click(within(breakdownTablist).getByRole('tab', { name: /^Account$/i }));

    await waitFor(() => {
      expect(within(usageMain).queryByRole('button', { name: /gpt-5/i })).toBeNull();
    });
    expect(await within(usageMain).findByText(/Could not load breakdown/i)).toBeTruthy();
    expect(useUsageStore.getState().query.filters.accountIds).toEqual([]);
    failAccount.mockRestore();
  });
});
