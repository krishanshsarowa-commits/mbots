import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  clearBrowserDbMemoryCacheForTests,
  createProviderAccount,
  getBrowserSimulatedExternalActionCount,
  previewAutoModelSelection,
  resetBrowserApiState,
  runAutomationNow,
  saveAutomation,
  setBrowserMockProviders,
  setBrowserSimulatedTurnFailure,
  setMinionBackupProviderAccount,
  setMinionProviderAccount,
  setProviderAccountAutoEligible,
} from './lib/api';
import { browserStartAccountSignIn } from './lib/browserProviders';
import { getSetting } from './lib/tauri';
import { browserGetUsageDashboard, recordBrowserUsageAttempt } from './lib/browserUsage';
import { useAutomationsStore } from './stores/automationsStore';
import { useChatStore } from './stores/chatStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';
import { useUsageStore } from './stores/usageStore';

const PRIVACY_SENTINEL = 'SECRET_PROMPT_B08_NEVER_LEAK';

function seedTwoReadyProviders() {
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
    {
      id: 'claude',
      name: 'Claude Code',
      binaryPath: '/usr/local/bin/claude',
      installed: true,
      signedIn: true,
      ready: true,
      version: '2.1.79',
      statusNote: 'Ready',
      models: ['opus', 'sonnet', 'haiku'],
      installHint: '',
      loginCommand: 'claude auth login',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      binaryPath: '/usr/local/bin/opencode',
      installed: true,
      signedIn: true,
      ready: true,
      version: '2.5.1',
      statusNote: 'Ready',
      models: ['opencode/big-pickle'],
      installHint: '',
      loginCommand: 'opencode auth login',
    },
  ]);
}

describe('B.08 Automatic model selection and safe fallback', () => {
  beforeEach(() => {
    resetBrowserApiState();
    window.localStorage.clear();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useUsageStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('switches_between_auto_and_fixed_across_chat_hire_and_profile_and_persists_reload', async () => {
    seedTwoReadyProviders();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    // Existing/default bots stay strictly fixed.
    expect(useMinionsStore.getState().minions[0]?.modelSelectionMode ?? 'fixed').toBe('fixed');

    render(<App />);
    const chatTrigger = await screen.findByRole('button', { name: 'AI account for Bramble' });
    await waitFor(() => expect(chatTrigger).not.toBeDisabled());
    fireEvent.click(chatTrigger);

    const dialog = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    const autoBtn = within(dialog).getByRole('button', { name: /^Auto$/i });
    fireEvent.click(autoBtn);

    // Live Auto preview explains the pick & locks Effort to Default.
    await within(dialog).findByText(/Automatic selection \(Auto\)/i);
    await within(dialog).findByText(/Current pick:/i);
    expect(within(dialog).getByText(/Auto always uses Default effort/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply$/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /choose ai account, model, and effort/i })).toBeNull();
    });

    // Trigger reflects Auto and persists across browser DB reload.
    expect(screen.getByRole('button', { name: 'AI account for Bramble' })).toHaveTextContent(/Auto/);
    expect(useMinionsStore.getState().minions.find((m) => m.name === 'Bramble')?.modelSelectionMode).toBe(
      'auto',
    );
    clearBrowserDbMemoryCacheForTests();
    await useMinionsStore.getState().loadMinions();
    expect(useMinionsStore.getState().minions.find((m) => m.name === 'Bramble')?.modelSelectionMode).toBe(
      'auto',
    );

    // Profile primary shows Auto; Backup picker NEVER offers Auto.
    fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
    const backupTrigger = await screen.findByRole('button', {
      name: /backup ai account/i,
    });
    fireEvent.click(backupTrigger);
    const backupDialog = await screen.findByRole('dialog', {
      name: /choose backup ai account and model/i,
    });
    expect(within(backupDialog).queryByRole('button', { name: /^Auto$/i })).toBeNull();
    fireEvent.click(within(backupDialog).getByRole('button', { name: /^Cancel$/i }));

    // Hire Step 3 supports picking Auto.
    fireEvent.click(screen.getByRole('button', { name: /hire a minion/i }));
    const hireDialog = await screen.findByRole('dialog', { name: /hire a minion/i });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));
    fireEvent.change(within(hireDialog).getByLabelText(/minion name/i), {
      target: { value: 'Nova' },
    });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));
    const hirePicker = await within(hireDialog).findByRole('button', {
      name: /ai account and model for nova/i,
    });
    fireEvent.click(hirePicker);
    const hirePopover = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    fireEvent.click(within(hirePopover).getByRole('button', { name: /^Auto$/i }));
    fireEvent.click(within(hirePopover).getByRole('button', { name: /^Apply$/i }));
    await waitFor(() => {
      expect(within(hireDialog).getByRole('button', { name: /ai account and model for nova/i })).toHaveTextContent(
        /Auto/,
      );
    });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /create minion|hire/i }));
    await waitFor(() => {
      const nova = useMinionsStore.getState().minions.find((m) => m.name === 'Nova');
      expect(nova?.modelSelectionMode).toBe('auto');
      expect(nova?.providerAccountId).toBeNull();
    });
  });

  it('respects_cost_preference_allow_in_auto_shared_limits_and_manual_pin_override', async () => {
    seedTwoReadyProviders();
    const codexWork = await createProviderAccount({
      providerId: 'codex',
      name: 'Codex Work',
      defaultModel: 'gpt-5',
    });
    await browserStartAccountSignIn(browserRuntime, codexWork.id);

    await useRolesStore.getState().loadRoles();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });

    render(<App />);
    // Open Settings -> AI Providers
    fireEvent.click(await screen.findByRole('button', { name: /settings/i }));
    const providersMenu = await screen.findByRole('menuitem', { name: /ai providers/i });
    fireEvent.click(providersMenu);

    const costGroup = await screen.findByRole('radiogroup', { name: /auto cost preference/i });
    const balancedRadio = within(costGroup).getByRole('radio', { name: /balanced/i });
    const saveCostRadio = within(costGroup).getByRole('radio', { name: /save cost/i });
    const bestQualityRadio = within(costGroup).getByRole('radio', { name: /best quality/i });
    expect(balancedRadio).toHaveAttribute('aria-checked', 'true');

    // Switch to Save cost -> persists and chooses economical model with honest "limit unknown".
    fireEvent.click(saveCostRadio);
    await waitFor(async () => {
      expect(await getSetting('auto_cost_preference')).toBe('save_cost');
    });
    const savePreview = await previewAutoModelSelection({ roleId: 'cfo', turnKind: 'chat' });
    expect(savePreview.available).toBe(true);
    expect(savePreview.costPreference).toBe('save_cost');
    expect(savePreview.selectionReason).toContain('Save cost');
    expect(savePreview.selectionReason).toContain('limit unknown');

    // Switch to Best quality -> favors frontier model.
    fireEvent.click(bestQualityRadio);
    await waitFor(async () => {
      expect(await getSetting('auto_cost_preference')).toBe('best_quality');
    });
    const qualityPreview = await previewAutoModelSelection({ roleId: 'cfo', turnKind: 'briefing_digest' });
    expect(qualityPreview.costPreference).toBe('best_quality');
    expect(qualityPreview.selectionReason).toContain('Best quality');

    // Turn off Allow in Auto on Codex Work -> shows "Manual only", excludes from Auto,
    // while manual fixed pinning STILL succeeds!
    const allowSwitch = screen.getByRole('switch', { name: /allow codex work in auto/i });
    expect(allowSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(allowSwitch);
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: /allow codex work in auto/i })).toHaveAttribute(
        'aria-checked',
        'false',
      );
    });
    expect(screen.getByText('Manual only')).toBeInTheDocument();

    const pinned = await setMinionProviderAccount(bot.id, codexWork.id, 'gpt-5', null, 'fixed');
    expect(pinned.providerAccountId).toBe(codexWork.id);
    expect(pinned.modelSelectionMode).toBe('fixed');

    // Exclude ALL accounts from Auto -> Auto preview reports actionable error.
    await setProviderAccountAutoEligible('sys-codex', false);
    await setProviderAccountAutoEligible('sys-claude', false);
    await setProviderAccountAutoEligible('sys-opencode', false);
    const nonePreview = await previewAutoModelSelection({ roleId: 'cfo', turnKind: 'chat' });
    expect(nonePreview.available).toBe(false);
    expect(nonePreview.selectionReason).toMatch(/allow in auto/i);

    // Re-enable Codex + Claude and verify shared-subscription 99% exhaustion skips BOTH Codex accounts!
    await setProviderAccountAutoEligible('sys-codex', true);
    await setProviderAccountAutoEligible(codexWork.id, true);
    await setProviderAccountAutoEligible('sys-claude', true);
    const sharedFp = `sha256:${'a'.repeat(64)}`;
    const now = Date.now();
    const db = browserRuntime.readBrowserDb();
    browserRuntime.writeBrowserDbStrict({
      ...db,
      usageState: {
        records: db.usageState?.records ?? [],
        consentByAccountId: db.usageState?.consentByAccountId ?? {},
        budgets: db.usageState?.budgets ?? [],
        budgetAlerts: db.usageState?.budgetAlerts ?? [],
        quotaByAccountId: {
          'sys-codex': [
            {
              id: 'q-shared-1',
              computerId: 'local',
              accountId: 'sys-codex',
              providerId: 'codex',
              vendorAccountFingerprint: sharedFp,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 99,
              resetsAt: now + 3_600_000,
              status: 'available',
              note: null,
              capturedAt: now,
            },
          ],
          [codexWork.id]: [
            {
              id: 'q-shared-2',
              computerId: 'local',
              accountId: codexWork.id,
              providerId: 'codex',
              vendorAccountFingerprint: sharedFp,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 15,
              resetsAt: now + 3_600_000,
              status: 'available',
              note: null,
              capturedAt: now - 5_000,
            },
          ],
        },
      },
    });
    const skippedPreview = await previewAutoModelSelection({ roleId: 'cfo', turnKind: 'chat' });
    expect(skippedPreview.available).toBe(true);
    expect(skippedPreview.accountId).toBe('sys-claude');
    expect(skippedPreview.selectionReason).toContain('limit reached');
    expect(skippedPreview.selectionReason).not.toContain('sha256:');
  });

  it('falls_back_safely_before_side_effects_and_records_both_attempts_separately', async () => {
    seedTwoReadyProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
      choice: { selectionMode: 'auto', accountId: null, modelId: null, reasoningEffort: null },
    });

    // Determine which account Auto ranks #1, and simulate a clean pre-action failure on it!
    const topPick = await previewAutoModelSelection({ minionId: bramble.id, turnKind: 'chat' });
    expect(topPick.available).toBe(true);
    expect(topPick.accountId).toBeTruthy();
    await setBrowserSimulatedTurnFailure(topPick.accountId!, 'clean_before_action');

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(composer, { target: { value: `Quick Q4 check ${PRIVACY_SENTINEL}` } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    // Auto fallback succeeds, renders Auto + Auto fallback badges & plain-English reasons, and NEVER leaks prompt text into reason!
    await screen.findAllByText(/Auto fallback/i);
    await screen.findByText(/was unavailable before any action/i);
    const autoReasonNodes = screen.getAllByText(/Auto chose/i);
    expect(autoReasonNodes.length).toBeGreaterThan(0);
    for (const node of autoReasonNodes) {
      expect(node.textContent).not.toContain(PRIVACY_SENTINEL);
    }

    // Both attempts are recorded separately in Usage ledger & failoverCount increments!
    await waitFor(async () => {
      const dash = await browserGetUsageDashboard(browserRuntime, {
        range: '7d',
        filters: {
          providerIds: [],
          accountIds: [],
          modelIds: [],
          minionIds: [],
          computerIds: [],
          sources: ['mbots'],
        },
      });
      expect(dash.totals.failoverCount).toBe(1);
      expect(dash.records.length).toBeGreaterThanOrEqual(2);
      expect(dash.records.some((r) => r.attemptKind === 'chat' && r.status === 'error')).toBe(true);
      expect(
        dash.records.some(
          (r) =>
            r.attemptKind === 'chat_failover' &&
            r.status === 'completed' &&
            r.fallbackState === 'used_auto_fallback',
        ),
      ).toBe(true);
      for (const r of dash.records) {
        expect(r.selectionReason ?? '').not.toContain(PRIVACY_SENTINEL);
      }
    });

    // Fixed bot WITHOUT explicit backup does NOT silently fall back!
    const fixedBot = await useMinionsStore.getState().hireMinion({
      name: 'Kestrel',
      roleId: 'ops',
      characterId: 'cobalt',
      paletteId: 'amber',
      choice: { selectionMode: 'fixed', accountId: 'sys-codex', modelId: 'gpt-5', reasoningEffort: null },
    });
    await setBrowserSimulatedTurnFailure('sys-codex', 'clean_before_action');
    useMinionsStore.getState().selectMinion(fixedBot.id);
    const kestrelBox = await screen.findByRole('textbox', { name: /message kestrel/i });
    fireEvent.change(kestrelBox, { target: { value: 'Status check' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    await screen.findByText(/no fallback account is configured/i);

    // Adding an explicit backup allows Fixed bot to use ONLY that explicit backup.
    await setMinionBackupProviderAccount(fixedBot.id, 'sys-claude', 'sonnet');
    await useMinionsStore.getState().loadMinions();
    fireEvent.change(kestrelBox, { target: { value: 'Try again with explicit backup' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    await screen.findByText(/Used backup/i);
  });

  it('blocks_automatic_fallback_after_external_action_with_zero_duplicate_actions_and_persists', async () => {
    seedTwoReadyProviders();
    await useRolesStore.getState().loadRoles();
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
      choice: { selectionMode: 'auto', accountId: null, modelId: null, reasoningEffort: null },
    });
    await setMinionBackupProviderAccount(mochi.id, 'sys-claude', 'sonnet');
    const topPick = await previewAutoModelSelection({ minionId: mochi.id, turnKind: 'chat' });
    await setBrowserSimulatedTurnFailure(
      topPick.accountId!,
      'after_external_action',
      'Create Invoice via Stripe',
    );

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message mochi/i });
    fireEvent.change(composer, { target: { value: 'Create invoice for Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    // Chat shows high-contrast Stopped — no automatic retry notice & external action ran ONCE (zero duplicates).
    await screen.findAllByText(/Stopped — no automatic retry/i);
    await screen.findByText(/did not retry automatically to avoid running it twice/i);
    expect(await getBrowserSimulatedExternalActionCount()).toBe(1);

    // Scheduled automation on the same bot also stops after action with zero duplicate run and persists across reload!
    const auto = await saveAutomation({
      minionId: mochi.id,
      name: 'Billing sync',
      prompt: 'Process billing update.',
      scheduleKind: 'daily',
      scheduleTime: '08:00',
    });
    const startedRun = await runAutomationNow(auto.id);
    await waitFor(async () => {
      const db = browserRuntime.readBrowserDb();
      const finished = db.automationRuns.find((r) => r.id === startedRun.id);
      expect(finished?.status).toBe('failed');
      expect(finished?.fallbackState).toBe('blocked_after_action');
      expect(finished?.usedBackupModel).toBe(false);
    });
    expect(await getBrowserSimulatedExternalActionCount()).toBe(2);

    // Persist across browser DB cache clear + reload!
    clearBrowserDbMemoryCacheForTests();
    const reloadedRun = browserRuntime
      .readBrowserDb()
      .automationRuns.find((r) => r.id === startedRun.id);
    expect(reloadedRun?.fallbackState).toBe('blocked_after_action');
    expect(reloadedRun?.fallbackReason).toContain('did not retry automatically');

    // Verify Morning Briefing shows the No automatic retry badge + explanation.
    fireEvent.click(screen.getByRole('button', { name: /briefing/i }));
    await screen.findAllByText(/No automatic retry/i);
    await screen.findByText(/Create Invoice via Stripe/i);

    // Verify Usage Activity ledger displays Auto + No automatic retry badge!
    recordBrowserUsageAttempt(browserRuntime, {
      providerId: 'codex',
      accountId: 'sys-codex',
      accountName: 'Codex (System)',
      modelId: 'gpt-5',
      attemptKind: 'chat',
      attemptNumber: 1,
      status: 'error',
      minionId: mochi.id,
      minionName: mochi.name,
      selectionMode: 'auto',
      selectionReason: 'Auto chose Codex (System) · gpt-5 — action task, Balanced cost, limit unknown.',
      fallbackState: 'blocked_after_action',
    });
    fireEvent.click(screen.getByRole('button', { name: /usage/i }));
    const activityToggle = await screen.findByRole('button', { name: /activity/i });
    fireEvent.click(activityToggle);
    await screen.findAllByText(/No automatic retry/i);
  });
});
