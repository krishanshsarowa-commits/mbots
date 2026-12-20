import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ModelPickerTrigger } from './components/ModelPickerTrigger';
import { setModelPickerLoaderForTest } from './lib/modelPickerLoader';
import {
  browserRuntime,
  clearBrowserDbMemoryCacheForTests,
  createProviderAccount,
  resetBrowserApiState,
  setBrowserMockProviders,
  setMinionProviderAccount,
  type CliProviderStatus,
} from './lib/api';
import {
  browserDeleteProviderAccount,
  browserStartAccountSignIn,
} from './lib/browserProviders';
import { getSetting } from './lib/tauri';
import { useChatStore } from './stores/chatStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';

describe('B.07.5 custom account, model, and effort picker (Task 5)', () => {
  beforeEach(() => {
    resetBrowserApiState();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('opens_from_chat_hire_and_profile and persists staged edits only on Apply', async () => {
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
        id: 'opencode',
        name: 'OpenCode',
        binaryPath: '/usr/local/bin/opencode',
        installed: true,
        signedIn: true,
        ready: true,
        version: '2.5.1',
        statusNote: 'Ready',
        models: [
          'opencode/big-pickle',
          'opencode/deepseek-v4.1-flash-free#high',
          'opencode/deepseek-v4.1-flash-free#max',
        ],
        installHint: '',
        loginCommand: 'opencode auth login',
      },
    ]);

    const workCodex = await createProviderAccount({
      providerId: 'codex',
      name: 'Codex Work',
      defaultModel: 'gpt-5',
    });
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(composer, { target: { value: 'Keep this draft safe' } });

    // 1. Chat header custom button (no native combobox!)
    const chatTrigger = await screen.findByRole('button', { name: 'AI account for Bramble' });
    await waitFor(() => expect(chatTrigger).not.toBeDisabled());
    expect(screen.queryByRole('combobox', { name: 'AI account for Bramble' })).toBeNull();
    expect(chatTrigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(chatTrigger);

    const dialog = await screen.findByRole('dialog', { name: /choose ai account, model, and effort/i });
    expect(chatTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(chatTrigger.getAttribute('aria-controls')).toBe(dialog.id);
    const search = within(dialog).getByRole('searchbox', { name: /search models/i });
    expect(document.activeElement).toBe(search);

    // Select OpenCode account on the left rail, filter models, pick verified Max effort, Apply
    fireEvent.click(within(dialog).getByRole('button', { name: /^OpenCode \(System\)$/i }));
    fireEvent.change(search, { target: { value: 'deepseek' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: /deepseek-v4\.1-flash-free/i }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Max$/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply$/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /choose ai account, model, and effort/i })).toBeNull();
    });

    const updated = useMinionsStore.getState().minions.find((m) => m.name === 'Bramble');
    expect(updated?.providerAccountId).toBe('sys-opencode');
    expect(updated?.modelId).toBe('opencode/deepseek-v4.1-flash-free');
    expect(updated?.reasoningEffort).toBe('max');
    // Unsent chat draft stayed intact
    expect((screen.getByRole('textbox', { name: /message bramble/i }) as HTMLTextAreaElement).value).toBe(
      'Keep this draft safe',
    );

    // 2. Profile primary + backup pickers
    fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
    const primaryProfileTrigger = await screen.findByRole('button', {
      name: /^ai account and model for bramble$/i,
    });
    fireEvent.click(primaryProfileTrigger);
    const profDialog = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    fireEvent.click(within(profDialog).getByRole('button', { name: /codex work/i }));
    fireEvent.click(within(profDialog).getByRole('radio', { name: /^gpt-5$/i }));
    fireEvent.click(within(profDialog).getByRole('radio', { name: /^High$/i }));
    fireEvent.click(within(profDialog).getByRole('button', { name: /^Apply$/i }));

    await waitFor(() => {
      const m = useMinionsStore.getState().minions.find((b) => b.name === 'Bramble');
      expect(m?.providerAccountId).toBe(workCodex.id);
      expect(m?.reasoningEffort).toBe('high');
    });

    // 3. Hire Step 3 picker creates bot with explicit account, model, and effort
    fireEvent.click(screen.getByRole('button', { name: /hire a minion/i }));
    const hireDialog = await screen.findByRole('dialog', { name: /hire a minion/i });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));
    fireEvent.change(within(hireDialog).getByLabelText(/minion name/i), {
      target: { value: 'Nova' },
    });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));

    const hirePickerBtn = await within(hireDialog).findByRole('button', {
      name: /ai account and model for nova/i,
    });
    fireEvent.click(hirePickerBtn);
    const hirePopover = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    fireEvent.click(within(hirePopover).getByRole('button', { name: /codex work/i }));
    fireEvent.click(within(hirePopover).getByRole('radio', { name: /^gpt-5\.4-mini$/i }));
    fireEvent.click(within(hirePopover).getByRole('radio', { name: /^Low$/i }));
    fireEvent.click(within(hirePopover).getByRole('button', { name: /^Apply$/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /choose ai account, model, and effort/i })).toBeNull();
    });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /create agent/i }));

    await waitFor(() => {
      const nova = useMinionsStore.getState().minions.find((m) => m.name === 'Nova');
      expect(nova?.providerAccountId).toBe(workCodex.id);
      expect(nova?.modelId).toBe('gpt-5.4-mini');
      expect(nova?.reasoningEffort).toBe('low');
    });
  });

  it('escape_closes_only_top_layer inside Hire modal and restores focus to trigger', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    fireEvent.click(screen.getByRole('button', { name: /hire a minion/i }));
    const hireDialog = await screen.findByRole('dialog', { name: /hire a minion/i });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));
    fireEvent.change(within(hireDialog).getByLabelText(/minion name/i), {
      target: { value: 'Kestrel' },
    });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));

    const hirePickerBtn = await within(hireDialog).findByRole('button', {
      name: /ai account and model for kestrel/i,
    });
    fireEvent.click(hirePickerBtn);
    await screen.findByRole('dialog', { name: /choose ai account, model, and effort/i });

    // First Escape closes ONLY the picker popover; Hire modal stays open and focus returns to trigger
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /choose ai account, model, and effort/i })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: /hire a minion/i })).toBeTruthy();
    expect(document.activeElement).toBe(hirePickerBtn);
  });

  it('late_save_does_not_change_new_bot when switching bots mid-save', async () => {
    await useRolesStore.getState().loadRoles();
    const botA = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const botB = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });

    let resolveSave!: () => void;
    const realSetProviderAccount = useMinionsStore.getState().setProviderAccount;
    const delayed = vi.spyOn(useMinionsStore.getState(), 'setProviderAccount').mockImplementation(
      async (id, accountId, modelId, effort) => {
        await new Promise<void>((r) => {
          resolveSave = r;
        });
        return realSetProviderAccount(id, accountId, modelId, effort);
      },
    );

    render(<App />);
    act(() => {
      useMinionsStore.getState().selectMinion(botA.id);
    });
    const chatTrigger = await screen.findByRole('button', { name: 'AI account for Bramble' });
    await waitFor(() => expect(chatTrigger).not.toBeDisabled());
    fireEvent.click(chatTrigger);
    const dialog = await screen.findByRole('dialog', { name: /choose ai account, model, and effort/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Codex \(System\)$/i }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /^High$/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply$/i }));

    // Switch active bot to Mochi BEFORE Bramble's save resolves
    act(() => {
      useMinionsStore.getState().selectMinion(botB.id);
    });
    await screen.findByRole('button', { name: 'AI account for Mochi' });

    resolveSave();
    await waitFor(() => {
      expect(delayed).toHaveBeenCalledWith(botA.id, 'sys-codex', null, 'high');
    });

    // Bot B (Mochi) MUST stay untouched on App default, while Bot A (Bramble) received its save!
    const refreshedB = useMinionsStore.getState().minions.find((m) => m.id === botB.id);
    const refreshedA = useMinionsStore.getState().minions.find((m) => m.id === botA.id);
    expect(refreshedB?.providerAccountId ?? null).toBeNull();
    expect(refreshedB?.reasoningEffort ?? null).toBeNull();
    expect(refreshedA?.providerAccountId).toBe('sys-codex');
    expect(refreshedA?.reasoningEffort).toBe('high');

    // Clean verification that direct API helper still works
    const resetA = await setMinionProviderAccount(botA.id, null, null, null);
    expect(resetA.reasoningEffort).toBeNull();
  });

  it('preserves Hire draft across Back and Manage AI accounts, blocks search Enter submission, and retries inline on save failure', async () => {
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
        id: 'opencode',
        name: 'OpenCode',
        binaryPath: '/usr/local/bin/opencode',
        installed: true,
        signedIn: true,
        ready: true,
        version: '2.5.1',
        statusNote: 'Ready',
        models: ['opencode/big-pickle'],
        verifiedFreeModels: ['opencode/big-pickle'],
        installHint: '',
        loginCommand: 'opencode auth login',
      },
    ]);

    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    // Open Hire modal -> advance to Step 3 -> open picker -> pick custom explicit OpenCode variant
    fireEvent.click(screen.getByRole('button', { name: /hire a minion/i }));
    const hireDialog = await screen.findByRole('dialog', { name: /hire a minion/i });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));
    fireEvent.change(within(hireDialog).getByLabelText(/minion name/i), {
      target: { value: 'Pip' },
    });
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));

    const hirePickerBtn = await within(hireDialog).findByRole('button', {
      name: /ai account and model for pip/i,
    });
    fireEvent.click(hirePickerBtn);
    const popover = await screen.findByRole('dialog', { name: /choose ai account, model, and effort/i });
    fireEvent.click(within(popover).getByRole('button', { name: /^OpenCode \(System\)$/i }));
    // Verified FREE badge appears only for verified metadata
    expect(within(popover).getByText('FREE')).toBeTruthy();

    // Pressing Enter in Search models must NOT submit Hire modal
    const search = within(popover).getByRole('searchbox', { name: /search models/i });
    fireEvent.change(search, { target: { value: 'nonexistent-model' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.getByRole('dialog', { name: /hire a minion/i })).toBeTruthy();
    expect(useMinionsStore.getState().minions.some((m) => m.name === 'Pip')).toBe(false);
    fireEvent.click(within(popover).getByRole('button', { name: /clear search/i }));

    // Enter explicit #variant model -> locks Effort on Default with clear explanation
    fireEvent.click(within(popover).getByRole('button', { name: /enter custom model id/i }));
    const customInput = within(popover).getByRole('textbox', { name: /custom model id/i });
    fireEvent.change(customInput, { target: { value: 'vendor/m#fast' } });
    fireEvent.click(within(popover).getByRole('button', { name: /^Set$/i }));
    expect(within(popover).getByText(/explicit variant/i)).toBeTruthy();
    fireEvent.click(within(popover).getByRole('button', { name: /^Apply$/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /choose ai account, model, and effort/i })).toBeNull();
    });
    expect(hirePickerBtn.textContent).toMatch(/m#fast/i);

    // Go Back to Step 2 and Next to Step 3 -> choice draft survives!
    fireEvent.click(within(hireDialog).getByRole('button', { name: /back/i }));
    fireEvent.click(within(hireDialog).getByRole('button', { name: /next/i }));
    expect(
      within(hireDialog).getByRole('button', { name: /ai account and model for pip/i }).textContent,
    ).toMatch(/m#fast/i);

    // Open Manage AI accounts from inside Hire picker -> Providers modal opens on top, Hire stays open with draft!
    fireEvent.click(within(hireDialog).getByRole('button', { name: /ai account and model for pip/i }));
    const popover2 = await screen.findByRole('dialog', { name: /choose ai account, model, and effort/i });
    fireEvent.click(within(popover2).getByRole('button', { name: /^Manage AI accounts$/i }));
    const provModal = await screen.findByRole('dialog', { name: 'AI Providers' });
    fireEvent.click(within(provModal).getByRole('button', { name: /close modal/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'AI Providers' })).toBeNull();
    });
    expect(
      within(hireDialog).getByRole('button', { name: /ai account and model for pip/i }).textContent,
    ).toMatch(/m#fast/i);

    // Cancel Hire -> creates NO bot
    fireEvent.click(within(hireDialog).getByRole('button', { name: /close modal/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /hire a minion/i })).toBeNull();
    });
    expect(useMinionsStore.getState().minions.some((m) => m.name === 'Pip')).toBe(false);

    // Inline error retry in chat preserves prior selection on failure and succeeds on retry
    const chatTrigger = await screen.findByRole('button', { name: 'AI account for Bramble' });
    await waitFor(() => expect(chatTrigger).not.toBeDisabled());
    const realSave = useMinionsStore.getState().setProviderAccount;
    const failOnce = vi
      .spyOn(useMinionsStore.getState(), 'setProviderAccount')
      .mockRejectedValueOnce(new Error('Simulated save failure'))
      .mockImplementation(realSave);

    fireEvent.click(chatTrigger);
    const chatPopover = await screen.findByRole('dialog', { name: /choose ai account, model, and effort/i });
    fireEvent.click(within(chatPopover).getByRole('button', { name: /^Codex \(System\)$/i }));
    fireEvent.click(within(chatPopover).getByRole('radio', { name: /^Medium$/i }));
    fireEvent.click(within(chatPopover).getByRole('button', { name: /^Apply$/i }));

    expect(await within(chatPopover).findByRole('alert')).toHaveTextContent(/Simulated save failure/i);
    expect(useMinionsStore.getState().minions.find((m) => m.name === 'Bramble')?.reasoningEffort ?? null).toBeNull();

    // Retry succeeds cleanly
    fireEvent.click(within(chatPopover).getByRole('button', { name: /^Apply$/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /choose ai account, model, and effort/i })).toBeNull();
    });
    expect(failOnce).toHaveBeenCalledTimes(2);
    expect(useMinionsStore.getState().minions.find((m) => m.name === 'Bramble')?.reasoningEffort).toBe('medium');
  });

  it('isolates OpenCode capabilities per account, enforces exact-model effort on Hire and reassignment, clears Zustand effort on delete, enforces strict persistence, and blocks Profile switch during streaming', async () => {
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
        models: ['gpt-5'],
        installHint: '',
        loginCommand: 'codex login',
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
        models: ['vendor/m#high', 'opencode/big-pickle'],
        verifiedFreeModels: ['opencode/big-pickle'],
        installHint: '',
        loginCommand: 'opencode auth login',
      },
    ]);

    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().recheckAccounts();

    // Create a second isolated OpenCode account -> must NOT inherit sys-opencode's variants or FREE metadata!
    const isolatedOc = await useProvidersStore.getState().createAccount({
      providerId: 'opencode',
      name: 'OpenCode · Work',
    });
    const refreshedAccounts = await useProvidersStore.getState().recheckAccounts();
    const sysOc = refreshedAccounts.find((a) => a.id === 'sys-opencode')!;
    const workOc = refreshedAccounts.find((a) => a.id === isolatedOc.id)!;
    expect(sysOc.modelVariants?.['vendor/m']).toEqual(['high']);
    expect(sysOc.verifiedFreeModels).toEqual(['opencode/big-pickle']);
    expect(workOc.modelVariants?.['vendor/m']).toBeUndefined();
    expect(workOc.verifiedFreeModels).toBeUndefined();

    // Hire and reassignment MUST enforce exact-account, exact-model OpenCode evidence:
    await expect(
      useMinionsStore.getState().hireMinion({
        name: 'BadEffortHire',
        roleId: 'sales',
        characterId: 'bramble',
        paletteId: 'sky',
        choice: {
          accountId: 'sys-opencode',
          modelId: 'vendor/other',
          reasoningEffort: 'max',
        },
      }),
    ).rejects.toThrow(/not verified/i);

    await expect(
      useMinionsStore.getState().hireMinion({
        name: 'CrossAcctHire',
        roleId: 'sales',
        characterId: 'bramble',
        paletteId: 'sky',
        choice: {
          accountId: isolatedOc.id,
          modelId: 'vendor/m',
          reasoningEffort: 'high',
        },
      }),
    ).rejects.toThrow(/not verified/i);

    // Valid exact-account, exact-model OpenCode hire succeeds!
    const validBot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
      choice: {
        accountId: 'sys-opencode',
        modelId: 'vendor/m',
        reasoningEffort: 'high',
      },
    });
    expect(validBot.reasoningEffort).toBe('high');

    // Reassignment to unverified model/effort is rejected!
    await expect(
      setMinionProviderAccount(validBot.id, 'sys-opencode', 'vendor/other', 'max'),
    ).rejects.toThrow(/not verified/i);

    // Account deletion clears reasoningEffort IMMEDIATELY in Zustand without reloading!
    const workCodex = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Temp',
    });
    await useMinionsStore
      .getState()
      .setProviderAccount(validBot.id, workCodex.id, 'gpt-5', 'high');
    expect(
      useMinionsStore.getState().minions.find((m) => m.id === validBot.id)?.reasoningEffort,
    ).toBe('high');

    await useProvidersStore.getState().deleteAccount(workCodex.id, false);
    const afterDelete = useMinionsStore.getState().minions.find((m) => m.id === validBot.id)!;
    expect(afterDelete.providerAccountId).toBeNull();
    expect(afterDelete.modelId).toBeNull();
    expect(afterDelete.reasoningEffort).toBeNull();

    // Strict persistence: injected localStorage failure MUST reject backup saves & account removal (no silent success)!
    const tempCodex2 = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Backup',
    });
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    try {
      await expect(
        useMinionsStore.getState().setBackupProviderAccount(validBot.id, tempCodex2.id, 'gpt-5'),
      ).rejects.toThrow(/could not save|storage/i);
      await expect(
        useProvidersStore.getState().deleteAccount(tempCodex2.id, false),
      ).rejects.toThrow(/could not save|storage/i);
    } finally {
      setItemSpy.mockRestore();
    }

    // Profile active-turn guard: when any thread for Bramble is streaming, Profile disables primary picker!
    await useChatStore.getState().loadThreads(validBot.id);
    const mainThread = useChatStore.getState().threadsByMinionId[validBot.id]![0]!;
    useChatStore.setState((s) => ({
      streamingByThreadId: {
        ...s.streamingByThreadId,
        [mainThread.id]: {
          messageId: 'msg-streaming',
          minionId: validBot.id,
          text: 'Working...',
          thinking: '',
          toolEvents: [],
        },
      },
    }));

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
    const profilePrimaryBtn = await screen.findByRole('button', {
      name: /^AI account and model for Bramble$/i,
    });
    expect(profilePrimaryBtn).toBeDisabled();
  });

  it('blocks Chat primary account switch when a secondary thread for the same bot is streaming (Review #2 High #2)', async () => {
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
        models: ['gpt-5'],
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
        version: '2.1.0',
        statusNote: 'Ready',
        models: ['claude-sonnet-4'],
        installHint: '',
        loginCommand: 'claude login',
      },
    ]);

    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().recheckAccounts();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
      choice: { accountId: 'sys-codex', modelId: 'gpt-5', reasoningEffort: 'medium' },
    });

    await useChatStore.getState().loadThreads(bot.id);
    const mainThread = useChatStore.getState().threadsByMinionId[bot.id]![0]!;
    const sideThread = await useChatStore.getState().createThread(bot.id, 'Side research');
    // Return to Main chat while Side research is actively streaming!
    await useChatStore.getState().selectThread(bot.id, mainThread.id);
    useChatStore.setState((s) => ({
      streamingByThreadId: {
        ...s.streamingByThreadId,
        [sideThread.id]: {
          messageId: 'msg-side-streaming',
          minionId: bot.id,
          text: 'Still working on side thread...',
          thinking: '',
          toolEvents: [],
        },
      },
    }));

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });
    const chatPickerBtn = await screen.findByRole('button', { name: /^AI account for Bramble$/i });
    expect(chatPickerBtn).toBeDisabled();

    // Once the side thread stops streaming, Chat picker re-enables cleanly.
    act(() => {
      useChatStore.setState({ streamingByThreadId: {} });
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^AI account for Bramble$/i })).not.toBeDisabled();
    });

    // Race check: open popover while idle, then start streaming on the side thread before clicking Apply!
    fireEvent.click(screen.getByRole('button', { name: /^AI account for Bramble$/i }));
    const popover = await screen.findByRole('dialog', {
      name: /choose ai account, model, and effort/i,
    });
    fireEvent.click(within(popover).getByRole('button', { name: /^Claude Code \(System\)$/i }));
    act(() => {
      useChatStore.setState({
        streamingByThreadId: {
          [sideThread.id]: {
            messageId: 'msg-side-streaming-2',
            minionId: bot.id,
            text: 'Streaming resumed...',
            thinking: '',
            toolEvents: [],
          },
        },
      });
    });
    fireEvent.click(within(popover).getByRole('button', { name: /^Apply$/i }));
    expect(await within(popover).findByRole('alert')).toHaveTextContent(/active reply to finish/i);
    expect(
      useMinionsStore.getState().minions.find((m) => m.id === bot.id)?.providerAccountId,
    ).toBe('sys-codex');
  });

  it('recreates the lazy ModelPickerPopover loader on Retry after an initial dynamic import rejection (Review #2 Medium #4)', async () => {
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
        models: ['gpt-5'],
        installHint: '',
        loginCommand: 'codex login',
      },
    ]);
    await useProvidersStore.getState().recheckAccounts();

    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    setModelPickerLoaderForTest(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Chunk load failed');
      }
      const mod = await import('./components/ModelPickerPopover');
      return { default: mod.ModelPickerPopover };
    });

    try {
      render(
        <ModelPickerTrigger
          value={{ accountId: 'sys-codex', modelId: 'gpt-5', reasoningEffort: null }}
          mode="primary"
          ariaLabel="AI account for RetryTest"
          onApply={async () => {}}
          onManage={() => {}}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'AI account for RetryTest' }));
      const errAlert = await screen.findByRole('alert');
      expect(errAlert).toHaveTextContent(/Could not load model picker/i);
      expect(attempts).toBe(1);

      // Clicking Retry must invoke a fresh loader (attempt #2) and open the real popover!
      fireEvent.click(within(errAlert).getByRole('button', { name: /^Retry$/i }));
      const popover = await screen.findByRole('dialog', {
        name: /choose ai account, model, and effort/i,
      });
      expect(popover).toBeTruthy();
      expect(attempts).toBe(2);
    } finally {
      setModelPickerLoaderForTest(null);
      consoleErrSpy.mockRestore();
    }
  });

  it('enforces strict persistence for global default and backup account settings in browser preview (Review #2 Medium #5)', async () => {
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
        models: ['gpt-5'],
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
        version: '2.1.0',
        statusNote: 'Ready',
        models: ['claude-sonnet-4'],
        installHint: '',
        loginCommand: 'claude login',
      },
    ]);

    await useProvidersStore.getState().recheckAccounts();
    await useProvidersStore.getState().setDefaultAccount('sys-codex');
    await useProvidersStore.getState().setBackupAccount('sys-claude', 'claude-sonnet-4');
    expect(useProvidersStore.getState().defaultAccountId).toBe('sys-codex');
    expect(useProvidersStore.getState().backupAccountId).toBe('sys-claude');
    expect(await getSetting('default_provider_account_id')).toBe('sys-codex');
    expect(await getSetting('backup_provider_account_id')).toBe('sys-claude');

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    try {
      await expect(
        useProvidersStore.getState().setDefaultAccount('sys-claude'),
      ).rejects.toThrow(/Quota exceeded/i);
      await expect(
        useProvidersStore.getState().setBackupAccount('sys-codex', 'gpt-5'),
      ).rejects.toThrow(/Quota exceeded/i);
      await expect(
        useProvidersStore.getState().setBackupAccount(null, null),
      ).rejects.toThrow(/Quota exceeded/i);
    } finally {
      setItemSpy.mockRestore();
    }

    // Both visible Zustand state AND durable localStorage MUST remain on the last committed selections!
    expect(useProvidersStore.getState().defaultAccountId).toBe('sys-codex');
    expect(useProvidersStore.getState().defaultProviderId).toBe('codex');
    expect(useProvidersStore.getState().backupAccountId).toBe('sys-claude');
    expect(useProvidersStore.getState().backupProviderId).toBe('claude');
    expect(await getSetting('default_provider_account_id')).toBe('sys-codex');
    expect(await getSetting('default_provider')).toBe('codex');
    expect(await getSetting('backup_provider_account_id')).toBe('sys-claude');
    expect(await getSetting('backup_provider')).toBe('claude');
  });

  it('rolls back partial writes cleanly under genuine quota exhaustion and propagates setDefaultModel failures (Review #3 Medium #2)', async () => {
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
        models: ['gpt-5'],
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
        version: '2.1.0',
        statusNote: 'Ready',
        models: ['claude-sonnet-4'],
        installHint: '',
        loginCommand: 'claude login',
      },
    ]);

    await useProvidersStore.getState().recheckAccounts();
    await useProvidersStore.getState().setDefaultAccount('sys-codex');
    await useProvidersStore.getState().setDefaultModel('codex', 'gpt-5');
    await useProvidersStore.getState().setBackupAccount('sys-claude', 'claude-sonnet-4');

    // Measure current localStorage size (keys + values) and build a capacity-limited proxy
    // that lets shorter writes ('sys-codex'/'codex') + the new account-model key succeed,
    // then throws QuotaExceededError on the final legacy backup_model:codex key!
    const currentStorageSize = () => {
      let total = 0;
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i)!;
        total += k.length + (window.localStorage.getItem(k)?.length ?? 0);
      }
      return total;
    };
    const origSetItem = Storage.prototype.setItem;
    const newModel = 'gpt-5-preview-extended';
    // Switching sys-claude->sys-codex (-1) & claude->codex (-1) frees 2 chars;
    // creating mbots:setting:backup_model_account:sys-codex + newModel consumes (45 + 22 = 67) chars.
    // Set ceiling to initial + 67 so writes 0, 1, 2 succeed and write 3 (backup_model:codex) hits QuotaExceededError!
    const initialSize = currentStorageSize();
    const acctModelKey = 'mbots:setting:backup_model_account:sys-codex';
    const quotaLimit = initialSize - 2 + acctModelKey.length + newModel.length;
    let intermediateWritesSucceeded = 0;

    const capacitySpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      const prev = this.getItem(key);
      const delta =
        prev === null ? key.length + value.length : value.length - prev.length;
      if (currentStorageSize() + delta > quotaLimit) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      intermediateWritesSucceeded += 1;
      origSetItem.call(this, key, value);
    });

    try {
      await expect(
        useProvidersStore.getState().setBackupAccount('sys-codex', newModel),
      ).rejects.toThrow(/Quota exceeded/i);
      // Confirm intermediate writes genuinely succeeded before hitting the ceiling (not a mock-all rejection!).
      expect(intermediateWritesSucceeded).toBeGreaterThanOrEqual(3);
    } finally {
      capacitySpy.mockRestore();
    }

    // Every affected setting key AND visible Zustand state MUST be fully restored to sys-claude!
    expect(useProvidersStore.getState().backupAccountId).toBe('sys-claude');
    expect(useProvidersStore.getState().backupProviderId).toBe('claude');
    expect(useProvidersStore.getState().backupModelsByAccountId['sys-claude']).toBe('claude-sonnet-4');
    expect(useProvidersStore.getState().backupModelsByAccountId['sys-codex']).toBeUndefined();
    expect(await getSetting('backup_provider_account_id')).toBe('sys-claude');
    expect(await getSetting('backup_provider')).toBe('claude');
    expect(await getSetting('backup_model_account:sys-claude')).toBe('claude-sonnet-4');
    expect(await getSetting('backup_model:claude')).toBe('claude-sonnet-4');
    expect(await getSetting('backup_model_account:sys-codex')).toBeNull();
    expect(await getSetting('backup_model:codex')).toBeNull();

    // Verify full durable reload consistency after invalidating in-memory browser DB cache!
    clearBrowserDbMemoryCacheForTests();
    useProvidersStore.getState().reset();
    await useProvidersStore.getState().hydrateProviders();
    expect(useProvidersStore.getState().backupAccountId).toBe('sys-claude');
    expect(useProvidersStore.getState().backupProviderId).toBe('claude');
    expect(useProvidersStore.getState().backupModelsByAccountId['sys-claude']).toBe('claude-sonnet-4');

    // Also verify setDefaultModel: ALLOW the first growing DB write (mbots:browser-db:v2) to succeed,
    // fail the second legacy-setting write (mbots:setting:default_model:codex), and prove DB rollback
    // holds in BOTH raw serialized localStorage AND cache-cleared durable reload!
    const longerModel = 'gpt-5-much-longer-model';
    const modelGrowth = longerModel.length - 'gpt-5'.length;
    // Allow DB write (+modelGrowth, plus minor timestamp digits headroom) to succeed,
    // while failing the subsequent legacy setting write (+modelGrowth again)!
    const dbThenSettingLimit = currentStorageSize() + modelGrowth + 4;
    let dbWriteSucceeded = 0;
    let settingWriteFailed = 0;
    const defaultModelSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      const prev = this.getItem(key);
      const delta =
        prev === null ? key.length + value.length : value.length - prev.length;
      if (currentStorageSize() + delta > dbThenSettingLimit) {
        if (key === 'mbots:setting:default_model:codex') {
          settingWriteFailed += 1;
        }
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      if (key === 'mbots:browser-db:v2' && value.includes(longerModel)) {
        dbWriteSucceeded += 1;
      }
      origSetItem.call(this, key, value);
    });
    try {
      await expect(
        useProvidersStore.getState().setDefaultModel('codex', longerModel),
      ).rejects.toThrow(/quota exceeded/i);
      expect(dbWriteSucceeded).toBe(1);
      expect(settingWriteFailed).toBe(1);
    } finally {
      defaultModelSpy.mockRestore();
    }

    // Verify rolled-back durable JSON in localStorage directly (no memoryFallback mask!).
    const rawAfterRollback = JSON.parse(
      window.localStorage.getItem('mbots:browser-db:v2')!,
    ) as { providerAccounts?: Array<{ id: string; defaultModel: string | null }> };
    expect(
      rawAfterRollback.providerAccounts?.find((a) => a.id === 'sys-codex')?.defaultModel,
    ).toBe('gpt-5');
    expect(useProvidersStore.getState().defaultModels.codex).toBe('gpt-5');
    expect(
      useProvidersStore.getState().accounts.find((a) => a.id === 'sys-codex')?.defaultModel,
    ).toBe('gpt-5');
    expect(await getSetting('default_model:codex')).toBe('gpt-5');

    clearBrowserDbMemoryCacheForTests();
    useProvidersStore.getState().reset();
    await useProvidersStore.getState().hydrateProviders();
    expect(useProvidersStore.getState().defaultModels.codex).toBe('gpt-5');
    expect(
      useProvidersStore.getState().accounts.find((a) => a.id === 'sys-codex')?.defaultModel,
    ).toBe('gpt-5');
  });

  it('commits concurrent deletions and mixed sign-in + deletion without overwriting or resurrecting accounts (Review #3 Medium #3 & Review #4 Medium #1)', async () => {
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
        models: ['gpt-5'],
        installHint: '',
        loginCommand: 'codex login',
      },
    ]);

    await useProvidersStore.getState().recheckAccounts();
    const acctA = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Concurrent A',
    });
    const acctB = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Concurrent B',
    });
    expect(useProvidersStore.getState().accounts.some((a) => a.id === acctA.id)).toBe(true);
    expect(useProvidersStore.getState().accounts.some((a) => a.id === acctB.id)).toBe(true);

    // 1. Overlapping deletions of two distinct accounts.
    await Promise.all([
      useProvidersStore.getState().deleteAccount(acctA.id, false),
      useProvidersStore.getState().deleteAccount(acctB.id, false),
    ]);

    expect(useProvidersStore.getState().accounts.some((a) => a.id === acctA.id)).toBe(false);
    expect(useProvidersStore.getState().accounts.some((a) => a.id === acctB.id)).toBe(false);
    const rawAfterDeletes = JSON.parse(
      window.localStorage.getItem('mbots:browser-db:v2')!,
    ) as { providerAccounts?: Array<{ id: string }> };
    expect(rawAfterDeletes.providerAccounts?.some((a) => a.id === acctA.id)).toBe(false);
    expect(rawAfterDeletes.providerAccounts?.some((a) => a.id === acctB.id)).toBe(false);

    clearBrowserDbMemoryCacheForTests();
    useProvidersStore.getState().reset();
    const reloadedAfterDeletes = await useProvidersStore.getState().recheckAccounts();
    expect(reloadedAfterDeletes.some((a) => a.id === acctA.id)).toBe(false);
    expect(reloadedAfterDeletes.some((a) => a.id === acctB.id)).toBe(false);
    expect(reloadedAfterDeletes.some((a) => a.id === 'sys-codex')).toBe(true);

    // 2. Mixed sign-in on A overlapping with deletion of sibling B during detectCliProviders await!
    const signInAcct = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · SignIn A',
    });
    const deleteSibling = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Delete Sibling B',
    });

    let resolveDetect!: (providers: CliProviderStatus[]) => void;
    let markDetectStarted!: () => void;
    const detectStarted = new Promise<void>((resolve) => {
      markDetectStarted = resolve;
    });
    const realProviders = await browserRuntime.detectCliProviders();
    const detectSpy = vi.spyOn(browserRuntime, 'detectCliProviders').mockImplementationOnce(
      () => {
        markDetectStarted();
        return new Promise<CliProviderStatus[]>((resolve) => {
          resolveDetect = resolve;
        });
      },
    );

    const signInPromise = useProvidersStore.getState().signInAccount(signInAcct.id);
    // Deterministically wait until sign-in is paused inside detectCliProviders, then delete sibling B!
    await detectStarted;
    await useProvidersStore.getState().deleteAccount(deleteSibling.id, false);
    resolveDetect(realProviders);
    const signInResult = await signInPromise;
    detectSpy.mockRestore();

    expect(signInResult.completed).toBe(true);
    expect(signInResult.status.signedIn).toBe(true);
    expect(useProvidersStore.getState().accounts.find((a) => a.id === signInAcct.id)?.signedIn).toBe(true);
    expect(useProvidersStore.getState().accounts.some((a) => a.id === deleteSibling.id)).toBe(false);

    // Assert directly against serialized durable localStorage AND cache-cleared reload:
    // A MUST stay signed in and B MUST stay deleted (never resurrected)!
    const rawAfterMixed = JSON.parse(
      window.localStorage.getItem('mbots:browser-db:v2')!,
    ) as { providerAccounts?: Array<{ id: string; simulatedSignedIn?: boolean }> };
    expect(rawAfterMixed.providerAccounts?.find((a) => a.id === signInAcct.id)?.simulatedSignedIn).toBe(true);
    expect(rawAfterMixed.providerAccounts?.some((a) => a.id === deleteSibling.id)).toBe(false);

    clearBrowserDbMemoryCacheForTests();
    useProvidersStore.getState().reset();
    const reloadedMixed = await useProvidersStore.getState().recheckAccounts();
    expect(reloadedMixed.find((a) => a.id === signInAcct.id)?.signedIn).toBe(true);
    expect(reloadedMixed.some((a) => a.id === deleteSibling.id)).toBe(false);

    // 3. Same-account deletion while browserStartAccountSignIn is paused in detectCliProviders MUST NOT resurrect it.
    const doomedAcct = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Doomed SignIn',
    });
    let resolveDoomedDetect!: (providers: CliProviderStatus[]) => void;
    let markDoomedDetectStarted!: () => void;
    const doomedDetectStarted = new Promise<void>((resolve) => {
      markDoomedDetectStarted = resolve;
    });
    const doomedSpy = vi.spyOn(browserRuntime, 'detectCliProviders').mockImplementationOnce(
      () => {
        markDoomedDetectStarted();
        return new Promise<CliProviderStatus[]>((resolve) => {
          resolveDoomedDetect = resolve;
        });
      },
    );
    const doomedSignIn = browserStartAccountSignIn(browserRuntime, doomedAcct.id);
    await doomedDetectStarted;
    await browserDeleteProviderAccount(browserRuntime, doomedAcct.id);
    resolveDoomedDetect(realProviders);
    await expect(doomedSignIn).rejects.toThrow(/was not found/i);
    doomedSpy.mockRestore();

    const rawAfterDoomed = JSON.parse(
      window.localStorage.getItem('mbots:browser-db:v2')!,
    ) as { providerAccounts?: Array<{ id: string }> };
    expect(rawAfterDoomed.providerAccounts?.some((a) => a.id === doomedAcct.id)).toBe(false);

    clearBrowserDbMemoryCacheForTests();
    useProvidersStore.getState().reset();
    const reloadedDoomed = await useProvidersStore.getState().recheckAccounts();
    expect(reloadedDoomed.some((a) => a.id === doomedAcct.id)).toBe(false);
  });
});
