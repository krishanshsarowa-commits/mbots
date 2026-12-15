import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as api from './lib/api';
import {
  listThreads,
  resetBrowserApiState,
  setBrowserMockProviders,
  setBrowserSimulatedAccountIssue,
} from './lib/api';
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

function resetAll() {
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
  useToastStore.setState({ toasts: [] });
}

describe('B.05 AI Providers by computer and named account', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens full AI Providers workspace from Settings, filters/searches accounts, and preserves draft & keyboard focus on Escape', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(composer, { target: { value: 'Prepare Q4 board deck' } });
    expect(composer).toHaveValue('Prepare Q4 board deck');

    // Open full AI Providers workspace from Settings
    const settingsBtn = screen.getByRole('button', { name: /open profile and theme menu/i });
    fireEvent.click(settingsBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: /ai providers/i }));

    const providersMain = await screen.findByRole('main', { name: /ai providers/i });
    expect(screen.queryByRole('dialog', { name: /ai providers/i })).not.toBeInTheDocument();

    // Computer selector shows This computer and ready count (default browser mock has Codex & OpenCode ready)
    const filtersAside = screen.getByRole('complementary', { name: /provider filters/i });
    expect(within(filtersAside).getByText('This computer')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(filtersAside).getByText(/2 accounts ready/i)).toBeInTheDocument();
    });

    // All four providers detected on This computer
    expect(within(providersMain).getByRole('heading', { name: 'Codex (System)' })).toBeInTheDocument();
    expect(within(providersMain).getByRole('heading', { name: 'Claude Code (System)' })).toBeInTheDocument();
    expect(within(providersMain).getByRole('heading', { name: 'OpenCode (System)' })).toBeInTheDocument();
    expect(within(providersMain).getByRole('heading', { name: 'Antigravity (System)' })).toBeInTheDocument();

    expect(within(providersMain).getByText(/signed out · public models available/i)).toBeVisible();
    expect(within(providersMain).getByRole('button', { name: 'Sign in to OpenCode (System)' })).toBeEnabled();

    // Search filters by account/provider name and never matches hidden paths
    const search = within(providersMain).getByRole('searchbox', { name: /search accounts/i });
    fireEvent.change(search, { target: { value: '  claude  ' } });
    expect(within(providersMain).getByRole('heading', { name: 'Claude Code (System)' })).toBeInTheDocument();
    expect(within(providersMain).queryByRole('heading', { name: 'Codex (System)' })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: '/usr/local/bin/codex' } });
    expect(within(providersMain).getByText(/no accounts match this filter/i)).toBeInTheDocument();

    // Clear search and press Escape -> returns to chat with draft & focus restored
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.keyDown(window, { key: 'Escape' });

    const returnedComposer = await screen.findByRole('textbox', { name: /message bramble/i });
    expect(returnedComposer).toHaveValue('Prepare Q4 board deck');
    await waitFor(() => expect(settingsBtn).toHaveFocus());
  });

  it('supports isolated multi-account lifecycle, simulated failure & repair, safe manual sign-in fallback, and honest Antigravity guidance', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'lilac',
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /message mochi/i });

    // Open full AI Providers workspace
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /ai providers/i }));
    const main = await screen.findByRole('main', { name: /ai providers/i });

    // 1. Attempt to add second account on Antigravity -> honest single-account recovery guidance (never fakes an account)
    fireEvent.click(within(main).getByRole('button', { name: /switch account guide/i }));
    const addDialog = await screen.findByRole('dialog', { name: /add ai account/i });
    expect(within(addDialog).getByText(/multiple isolated accounts are not supported for antigravity/i)).toBeInTheDocument();
    expect(within(addDialog).getByText('agy logout')).toBeInTheDocument();
    expect(within(addDialog).getByText('agy login')).toBeInTheDocument();
    expect(within(addDialog).queryByRole('button', { name: /create account/i })).not.toBeInTheDocument();

    // 2. Switch to Codex inside Add account modal and create isolated "Codex · Work"
    fireEvent.click(within(addDialog).getByRole('radio', { name: /codex/i }));
    fireEvent.change(within(addDialog).getByLabelText(/account name/i), {
      target: { value: 'Codex · Work' },
    });
    fireEvent.change(within(addDialog).getByLabelText(/default model/i), {
      target: { value: 'gpt-5.4-mini' },
    });
    fireEvent.click(within(addDialog).getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /add ai account/i })).not.toBeInTheDocument();
    });

    const workAcct = useProvidersStore.getState().accounts.find((a) => a.name === 'Codex · Work')!;
    expect(workAcct).toBeDefined();
    expect(workAcct.profileKind).toBe('isolated');
    expect(workAcct.state).toBe('needs_sign_in');

    const workCard = main.querySelector(`[data-account-card="${workAcct.id}"]`) as HTMLElement;
    expect(workCard).not.toBeNull();
    expect(within(workCard).getByText('Isolated')).toBeInTheDocument();
    expect(within(workCard).getByText('Needs sign-in')).toBeInTheDocument();
    expect(within(workCard).getByText('gpt-5.4-mini')).toBeInTheDocument();

    // 3. Sign-in requiring interactive terminal falls back safely without fabricating auth
    const signInSpy = vi.spyOn(api, 'startAccountSignIn').mockResolvedValueOnce({
      accountId: workAcct.id,
      started: true,
      completed: false,
      requiresTerminal: true,
      unsupported: false,
      message: 'Finish signing in from your terminal, then select Re-check.',
      manualCommand: workAcct.manualLoginCommand,
      recoverySteps: ['Run the command in your terminal.', 'Click Re-check when done.'],
      status: workAcct,
    });
    fireEvent.click(within(workCard).getByRole('button', { name: /sign in to codex · work/i }));
    expect(await within(workCard).findByText(/finish signing in from your terminal/i)).toBeInTheDocument();
    expect(within(workCard).getByRole('button', { name: /copy command/i })).toBeInTheDocument();
    expect(useProvidersStore.getState().accounts.find((a) => a.id === workAcct.id)?.ready).toBe(false);
    signInSpy.mockRestore();

    // 4. Real sign-in succeeds -> Codex · Work becomes Ready independently
    fireEvent.click(within(workCard).getByRole('button', { name: /sign in to codex · work/i }));
    await waitFor(() => {
      expect(within(workCard).getByText('Ready')).toBeInTheDocument();
    });

    // 5. Simulate expired session -> Test surfaces diagnostics & recovery -> Sign in repairs it -> Test passes
    await setBrowserSimulatedAccountIssue(workAcct.id, 'expired');
    fireEvent.click(within(workCard).getByRole('button', { name: /test codex · work/i }));
    await waitFor(() => {
      expect(within(workCard).getAllByText(/session expired/i).length).toBeGreaterThanOrEqual(1);
    });
    expect(within(workCard).getByText('Needs sign-in')).toBeInTheDocument();

    fireEvent.click(within(workCard).getByRole('button', { name: /sign in to codex · work/i }));
    await waitFor(() => {
      expect(within(workCard).getByText('Ready')).toBeInTheDocument();
    });
    fireEvent.click(within(workCard).getByRole('button', { name: /test codex · work/i }));
    expect(await within(workCard).findByText(/is connected and ready/i)).toBeInTheDocument();

    // 6. Configure modal -> rename, change default model, expand collapsed Advanced setup
    fireEvent.click(within(workCard).getByRole('button', { name: /configure codex · work/i }));
    const cfgDialog = await screen.findByRole('dialog', { name: /configure codex · work/i });
    expect(within(cfgDialog).getByRole('button', { name: /advanced setup/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    fireEvent.click(within(cfgDialog).getByRole('button', { name: /advanced setup/i }));
    expect(within(cfgDialog).getByLabelText(/custom program path/i)).toBeInTheDocument();
    expect(
      within(cfgDialog).getAllByText(/provider-accounts\/codex\//i).length,
    ).toBeGreaterThanOrEqual(1);

    fireEvent.change(within(cfgDialog).getByLabelText(/account name/i), {
      target: { value: 'Codex · Sales' },
    });
    fireEvent.change(within(cfgDialog).getByLabelText(/default model/i), {
      target: { value: 'gpt-5.4' },
    });
    fireEvent.click(within(cfgDialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /configure/i })).not.toBeInTheDocument();
    });
    expect(within(main).getByRole('heading', { name: 'Codex · Sales' })).toBeInTheDocument();
    expect(within(main).getByText('gpt-5.4')).toBeInTheDocument();

    // 7. No forbidden jargon or secret file names in Providers workspace
    expect(main.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|\b(?:CLI|JSON|slug)\b/i);
  });

  it('switches a bot between Account A and Account B with separate sessions, blocks disabled accounts without silent fallback, and names affected bots on removal', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await useProvidersStore.getState().hydrateProviders();
    const work = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Work',
      defaultModel: 'gpt-5.4',
    });
    await useProvidersStore.getState().signInAccount(work.id);

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    // 1. Open Profile and assign Bramble to Codex · Work via the custom model picker
    fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
    const profileMain = await screen.findByRole('main', { name: /bramble profile/i });
    fireEvent.click(
      within(profileMain).getByRole('button', { name: /^ai account and model for bramble$/i }),
    );
    const profilePicker = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    fireEvent.click(within(profilePicker).getByRole('button', { name: /^Codex · Work$/i }));
    fireEvent.click(within(profilePicker).getByRole('button', { name: /^Apply$/i }));
    expect(await screen.findByText(/Bramble now uses Codex · Work/i)).toBeInTheDocument();

    // Return to chat -> header/footer displays Codex · Work -> send message on Account B
    fireEvent.click(within(profileMain).getByRole('button', { name: /back to chat/i }));
    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    expect(screen.getByText(/Codex · Work · gpt-5\.4/i)).toBeInTheDocument();

    fireEvent.change(composer, { target: { value: 'Hello on Work account' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    await screen.findByText(/Here is my Sales Executive take/i);
    // Wait for streaming reply to finish before switching accounts and sending the second message
    await screen.findByRole('button', { name: /send message/i });

    const threadsAfterWork = await listThreads(bramble.id);
    const workThread = threadsAfterWork.find((t) => t.isMain)!;
    expect(workThread.cliAccountId).toBe(work.id);
    const workSessionId = workThread.cliSessionId;
    expect(workSessionId).toBeTruthy();

    // 2. Switch Bramble to Codex (System) -> next message rotates session ID (never resumes Work's session!)
    const composer2 = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(composer2, { target: { value: 'Hello on System account' } });
    const accountPicker = screen.getByRole('button', { name: 'AI account for Bramble' });
    expect(accountPicker).toHaveTextContent(/gpt-5\.4/i);
    fireEvent.click(accountPicker);
    const chatPicker = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    fireEvent.click(within(chatPicker).getByRole('button', { name: /^Codex \(System\)$/i }));
    fireEvent.click(within(chatPicker).getByRole('button', { name: /^Apply$/i }));
    await waitFor(() =>
      expect(
        useMinionsStore.getState().minions.find((m) => m.id === bramble.id)?.providerAccountId,
      ).toBe('sys-codex'),
    );
    expect(composer2).toHaveValue('Hello on System account');
    fireEvent.click(await screen.findByRole('button', { name: /send message/i }));
    await waitFor(async () => {
      const threadsAfterSys = await listThreads(bramble.id);
      const sysThread = threadsAfterSys.find((t) => t.isMain)!;
      expect(sysThread.cliAccountId).toBe('sys-codex');
      expect(sysThread.cliSessionId).toBeTruthy();
      expect(sysThread.cliSessionId).not.toBe(workSessionId);
    });
    await screen.findByRole('button', { name: /send message/i });

    // 3. Reassign Bramble to Codex · Work, then disable Codex · Work -> NEVER silently falls back to Codex (System)!
    await act(async () => {
      await useMinionsStore.getState().setProviderAccount(bramble.id, work.id, null);
      await useProvidersStore.getState().setAccountEnabled(work.id, false);
    });

    // Chat banner warns that Codex · Work is disabled and opens contextual ProvidersModal to repair
    expect(await screen.findByText(/Codex · Work is disabled/i)).toBeInTheDocument();
    await expect(
      api.sendMessage(workThread.id, 'Should not run on system account', 'sys-codex'),
    ).rejects.toThrow(/disabled/i);

    const fixBtn = screen.getByRole('button', { name: /fix in ai providers/i });
    fixBtn.focus();
    fireEvent.click(fixBtn);
    const modal = await screen.findByRole('dialog', { name: 'AI Providers' });
    expect(modal.textContent).not.toMatch(/\b(?:CLI|JSON|slug)\b/i);

    // The repair link must expose Enable immediately, without a second dialog.
    expect(within(modal).getByRole('searchbox')).toHaveValue(work.name);
    expect(within(modal).getByRole('button', { name: /enable codex · work/i })).toBeEnabled();
    expect(screen.queryByRole('dialog', { name: /configure codex · work/i })).toBeNull();
    fireEvent.click(within(modal).getByRole('button', { name: /configure codex · work/i }));
    const cfgModal = await screen.findByRole('dialog', { name: /configure codex · work/i });
    fireEvent.click(within(cfgModal).getByRole('button', { name: /advanced setup/i }));
    fireEvent.click(within(cfgModal).getByRole('button', { name: /remove account/i }));

    const confirmModal = await screen.findByRole('dialog', { name: /remove codex · work/i });
    expect(confirmModal).toHaveTextContent(/Bramble/);
    expect(confirmModal).toHaveTextContent(/Primary/);

    // Cancel preserves account & assignment
    fireEvent.click(within(confirmModal).getByRole('button', { name: /^cancel$/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /remove codex · work/i })).not.toBeInTheDocument();
    });
    expect(useProvidersStore.getState().accounts.some((a) => a.id === work.id)).toBe(true);

    // Confirm remove deletes account and clears Bramble's assignment cleanly
    fireEvent.click(within(cfgModal).getByRole('button', { name: /remove account/i }));
    const confirmModal2 = await screen.findByRole('dialog', { name: /remove codex · work/i });
    fireEvent.click(within(confirmModal2).getByRole('button', { name: /confirm remove/i }));
    await waitFor(() => {
      expect(useProvidersStore.getState().accounts.some((a) => a.id === work.id)).toBe(false);
    });
    expect(
      useMinionsStore.getState().minions.find((m) => m.id === bramble.id)?.providerAccountId,
    ).toBeNull();
  });

  it('excludes disabled accounts from backup picker, supports isolated backup failover in Schedules, and exposes named accounts in Team Architect', async () => {
    await useRolesStore.getState().loadRoles();
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    await useProvidersStore.getState().hydrateProviders();
    const work = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Backup',
      defaultModel: 'gpt-5.4-mini',
    });
    await useProvidersStore.getState().signInAccount(work.id);
    await useProvidersStore.getState().setAccountEnabled('sys-opencode', false);

    render(<App />);
    await screen.findByRole('textbox', { name: /message mochi/i });

    // Open AI Providers workspace -> Backup dropdown excludes disabled OpenCode (System) and includes Codex · Backup
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /ai providers/i }));
    const main = await screen.findByRole('main', { name: /ai providers/i });

    const backupSelect = within(main).getByLabelText(/backup ai account/i) as HTMLSelectElement;
    const optionTexts = Array.from(backupSelect.options).map((o) => o.text);
    expect(optionTexts).toContain('Codex · Backup');
    expect(optionTexts.some((t) => /OpenCode/i.test(t))).toBe(false);

    // Selecting Codex · Backup when Codex (System) is default -> NO duplicate warning
    fireEvent.change(backupSelect, { target: { value: work.id } });
    await waitFor(() => {
      expect(useProvidersStore.getState().backupAccountId).toBe(work.id);
    });
    expect(within(main).queryByText(/matches your default account/i)).not.toBeInTheDocument();

    // Selecting Codex (System) matching default -> shows duplicate warning
    fireEvent.change(backupSelect, { target: { value: 'sys-codex' } });
    expect(await within(main).findByText(/matches your default account/i)).toBeInTheDocument();

    // Switch backup back to Codex · Backup and test scheduled automation failover between two Codex accounts
    fireEvent.change(backupSelect, { target: { value: work.id } });
    await waitFor(() => {
      expect(useProvidersStore.getState().backupAccountId).toBe(work.id);
    });

    let auto!: api.Automation;
    let run!: api.AutomationRun;
    await act(async () => {
      auto = await useAutomationsStore.getState().saveAutomationItem({
        minionId: mochi.id,
        name: 'Morning cash failover test',
        prompt: 'Prepare morning cash brief with backup failover.',
        scheduleKind: 'daily',
        scheduleTime: '08:00',
        scheduleDays: [],
        intervalHours: 4,
        deliveryMode: 'briefing_only',
        workflowId: null,
        finishCheck: {
          requireNonEmpty: true,
          requiredTerms: [],
          checkInstructions: '',
          maxRetries: 1,
        },
        enabled: true,
      });
      run = await useAutomationsStore.getState().triggerRunNow(auto.id, 'sys-codex');
    });
    await waitFor(() => {
      const done = useAutomationsStore.getState().runs.find((r) => r.id === run.id);
      expect(done?.status).toBe('completed');
      expect(done?.usedBackupModel).toBe(true);
      expect(done?.backupReason).toMatch(/Codex \(System\).*Codex · Backup/);
    });

    // Team Architect lists named ready account "Codex · Backup" and passes accountId
    const proposeSpy = vi.spyOn(api, 'proposeArchitectTeam');
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /team architect/i }));
    const archDialog = await screen.findByRole('dialog', { name: /team architect/i });
    const designSelect = within(archDialog).getByLabelText(/design with/i) as HTMLSelectElement;
    expect(Array.from(designSelect.options).map((o) => o.text)).toContain('Codex · Backup');
    fireEvent.change(designSelect, { target: { value: work.id } });
    fireEvent.click(within(archDialog).getByText('Software'));
    fireEvent.click(within(archDialog).getByRole('button', { name: /design my team/i }));
    await waitFor(() => {
      expect(proposeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: work.id,
          providerId: 'codex',
        }),
      );
    });
    expect(await within(archDialog).findByText('Codex · Backup')).toBeInTheDocument();
  });

  it('opens contextual ProvidersModal from EmptyState on fresh install with zero ready providers', async () => {
    setBrowserMockProviders([
      {
        id: 'codex',
        name: 'Codex',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Codex',
        loginCommand: 'codex login',
      },
      {
        id: 'claude',
        name: 'Claude Code',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: ['sonnet', 'opus', 'haiku'],
        installHint: 'Install Claude Code',
        loginCommand: 'claude auth login',
      },
      {
        id: 'opencode',
        name: 'OpenCode',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install OpenCode',
        loginCommand: 'opencode auth login',
      },
      {
        id: 'antigravity',
        name: 'Antigravity',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Antigravity',
        loginCommand: 'agy login',
      },
    ]);

    render(<App />);
    const connectBtn = await screen.findByRole('button', {
      name: /connect an ai tool to start chatting/i,
    });
    connectBtn.focus();
    fireEvent.click(connectBtn);

    const dialog = await screen.findByRole('dialog', { name: 'AI Providers' });
    expect(within(dialog).getByText(/no ai tool is ready yet/i)).toBeInTheDocument();
    expect(within(dialog).getByText('This computer')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'AI Providers' })).not.toBeInTheDocument();
    });
    expect(connectBtn).toHaveFocus();
  });
});
