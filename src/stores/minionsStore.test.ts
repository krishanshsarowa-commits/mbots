import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProviderAccount,
  deleteProviderAccount,
  listMinions,
  resetBrowserApiState,
  setBrowserMockProviders,
  setMinionBackupProviderAccount,
  setMinionProvider,
  setProviderAccountEnabled,
  type BotChoice,
} from '../lib/api';
import { useMinionsStore } from './minionsStore';

describe('minionsStore primary choice persistence (B.07.5 Task 2)', () => {
  beforeEach(() => {
    resetBrowserApiState();
    useMinionsStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('persists explicit account, model, and effort across hire, reload, and two same-provider accounts', async () => {
    const work = await createProviderAccount({
      providerId: 'codex',
      name: 'Codex Work',
      defaultModel: 'gpt-5',
    });
    const personal = await createProviderAccount({
      providerId: 'codex',
      name: 'Codex Personal',
      defaultModel: 'gpt-5.4-mini',
    });

    const choice: BotChoice = {
      accountId: work.id,
      modelId: 'gpt-5',
      reasoningEffort: 'high',
    };
    const hired = await useMinionsStore.getState().hireMinion({
      name: 'Atlas',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
      choice,
    });

    expect(hired.providerAccountId).toBe(work.id);
    expect(hired.providerId).toBe('codex');
    expect(hired.modelId).toBe('gpt-5');
    expect(hired.reasoningEffort).toBe('high');

    // Reload from browser storage (fresh store)
    useMinionsStore.getState().reset();
    const loaded = await useMinionsStore.getState().loadMinions();
    const reloaded = loaded.find((m) => m.id === hired.id);
    expect(reloaded?.providerAccountId).toBe(work.id);
    expect(reloaded?.modelId).toBe('gpt-5');
    expect(reloaded?.reasoningEffort).toBe('high');

    // Configure an independent backup account
    await setMinionBackupProviderAccount(hired.id, personal.id, 'gpt-5.4-mini');

    // Switch primary to second same-provider account with new effort; backup stays intact
    const switched = await useMinionsStore
      .getState()
      .setProviderAccount(hired.id, personal.id, 'gpt-5.4-mini', 'medium');
    expect(switched.providerAccountId).toBe(personal.id);
    expect(switched.modelId).toBe('gpt-5.4-mini');
    expect(switched.reasoningEffort).toBe('medium');
    expect(switched.backupProviderAccountId).toBe(personal.id);

    // Deleting the account clears primary account, model, AND effort
    await deleteProviderAccount(personal.id);
    const afterDelete = (await listMinions()).find((m) => m.id === hired.id);
    expect(afterDelete?.providerAccountId).toBeNull();
    expect(afterDelete?.modelId).toBeNull();
    expect(afterDelete?.reasoningEffort).toBeNull();
  });

  it('allows no-provider hire on App default, clears stale effort on legacy setter, and rejects disabled/invalid choices', async () => {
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
        installHint: '',
        loginCommand: '',
      },
    ]);

    const appDefaultBot = await useMinionsStore.getState().hireMinion({
      name: 'Scout',
      roleId: 'sales',
      characterId: 'mochi',
      paletteId: 'amber',
      choice: { accountId: null, modelId: null, reasoningEffort: null },
    });
    expect(appDefaultBot.providerAccountId).toBeNull();
    expect(appDefaultBot.reasoningEffort).toBeNull();

    // App default with explicit non-default effort must be rejected
    await expect(
      useMinionsStore.getState().hireMinion({
        name: 'BadDefault',
        roleId: 'sales',
        characterId: 'mochi',
        paletteId: 'amber',
        choice: { accountId: null, modelId: null, reasoningEffort: 'high' },
      }),
    ).rejects.toThrow(/account/i);

    // Disabled account must be rejected without mutating store
    const disabled = await createProviderAccount({ providerId: 'codex', name: 'Disabled Codex' });
    await setProviderAccountEnabled(disabled.id, false);
    const countBefore = useMinionsStore.getState().minions.length;
    await expect(
      useMinionsStore.getState().hireMinion({
        name: 'BadDisabled',
        roleId: 'sales',
        characterId: 'mochi',
        paletteId: 'amber',
        choice: { accountId: disabled.id, modelId: null, reasoningEffort: 'low' },
      }),
    ).rejects.toThrow(/disabled/i);
    expect(useMinionsStore.getState().minions.length).toBe(countBefore);

    // Unsupported effort for Codex ('max' / 'none') must be rejected
    await setProviderAccountEnabled(disabled.id, true);
    await expect(
      useMinionsStore
        .getState()
        .setProviderAccount(appDefaultBot.id, disabled.id, 'gpt-5', 'max'),
    ).rejects.toThrow(/not supported/i);

    // Valid assignment followed by legacy setMinionProvider clears stale effort
    await useMinionsStore
      .getState()
      .setProviderAccount(appDefaultBot.id, disabled.id, 'gpt-5', 'high');
    const afterLegacy = await setMinionProvider(appDefaultBot.id, 'codex', null);
    expect(afterLegacy.reasoningEffort).toBeNull();
  });

  it('rolls back cleanly on failed browser storage write without mutating Zustand', async () => {
    const work = await createProviderAccount({ providerId: 'codex', name: 'Codex Fail' });
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Keeper',
      roleId: 'cfo',
      characterId: 'cobalt',
      paletteId: 'indigo',
    });

    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });

    await expect(
      useMinionsStore.getState().setProviderAccount(bot.id, work.id, 'gpt-5', 'high'),
    ).rejects.toThrow();

    expect(useMinionsStore.getState().minions.find((m) => m.id === bot.id)?.providerAccountId).toBeNull();
    expect(useMinionsStore.getState().minions.find((m) => m.id === bot.id)?.reasoningEffort).toBeNull();

    await expect(
      useMinionsStore.getState().hireMinion({
        name: 'LostOnFail',
        roleId: 'cfo',
        characterId: 'cobalt',
        paletteId: 'indigo',
      }),
    ).rejects.toThrow();

    expect(useMinionsStore.getState().minions.some((m) => m.name === 'LostOnFail')).toBe(false);
    spy.mockRestore();
  });
});
