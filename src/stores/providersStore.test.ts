import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import {
  resetBrowserApiState,
  setBrowserMockProviders,
  setBrowserSimulatedAccountIssue,
} from '../lib/api';
import { useMinionsStore } from './minionsStore';
import { resolveEffectiveAccount, useProvidersStore } from './providersStore';
import { useRolesStore } from './rolesStore';

describe('providersStore (B.05 multi-account & isolation)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetBrowserApiState();
    useProvidersStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates 4 system accounts, capabilities, and projects legacy providers', async () => {
    await useProvidersStore.getState().hydrateProviders();
    const state = useProvidersStore.getState();

    expect(state.loaded).toBe(true);
    expect(state.selectedComputerId).toBe('local');
    expect(state.accounts).toHaveLength(4);
    expect(state.capabilities).toHaveLength(4);
    expect(state.accounts.map((a) => a.id)).toEqual([
      'sys-codex',
      'sys-claude',
      'sys-opencode',
      'sys-antigravity',
    ]);
    expect(state.capabilities.find((c) => c.providerId === 'codex')?.supportsIsolatedAccounts).toBe(
      true,
    );
    expect(
      state.capabilities.find((c) => c.providerId === 'antigravity')?.supportsIsolatedAccounts,
    ).toBe(false);
    expect(state.defaultAccountId).toBe('sys-codex');
    expect(state.defaultProviderId).toBe('codex');
    expect(state.providers).toHaveLength(4);
  });

  it('supports isolated multi-account lifecycle, simulated repair, and honest Antigravity rejection', async () => {
    await useProvidersStore.getState().hydrateProviders();

    // Create isolated second Codex account -> starts signed out, isolated from System
    const work = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Work',
      defaultModel: 'gpt-5.4-mini',
    });
    expect(work.profileKind).toBe('isolated');
    expect(work.profileDir).toContain('provider-accounts/codex/');
    expect(work.manualLoginCommand).toContain('CODEX_HOME=');
    expect(work.signedIn).toBe(false);
    expect(work.state).toBe('needs_sign_in');

    // System Codex remains ready while Work needs sign-in
    const sysCodex = useProvidersStore.getState().accounts.find((a) => a.id === 'sys-codex');
    expect(sysCodex?.ready).toBe(true);

    // Antigravity rejects isolated account creation with clear recovery guidance
    await expect(
      useProvidersStore.getState().createAccount({
        providerId: 'antigravity',
        name: 'Antigravity · Work',
      }),
    ).rejects.toThrow(/single active login/i);

    // Sign in to Work -> becomes ready independently
    const signInRes = await useProvidersStore.getState().signInAccount(work.id);
    expect(signInRes.completed).toBe(true);
    expect(signInRes.status.ready).toBe(true);

    // Simulate expired session -> test reports failure with recovery steps -> sign-in repairs it
    await setBrowserSimulatedAccountIssue(work.id, 'expired');
    const failedTest = await useProvidersStore.getState().testAccount(work.id);
    expect(failedTest.ok).toBe(false);
    expect(failedTest.state).toBe('needs_sign_in');
    expect(failedTest.recoverySteps.length).toBeGreaterThan(0);

    const repaired = await useProvidersStore.getState().signInAccount(work.id);
    expect(repaired.completed).toBe(true);
    const passedTest = await useProvidersStore.getState().testAccount(work.id);
    expect(passedTest.ok).toBe(true);

    // Rename and change default model
    const renamed = await useProvidersStore.getState().updateAccount({
      id: work.id,
      name: 'Codex · Sales Team',
      defaultModel: 'gpt-5.4',
      binaryOverride: null,
    });
    expect(renamed.name).toBe('Codex · Sales Team');
    expect(renamed.defaultModel).toBe('gpt-5.4');

    // Set as default & set backup to another account
    await useProvidersStore.getState().setDefaultAccount(work.id);
    await useProvidersStore.getState().setBackupAccount('sys-opencode', 'opencode/big-pickle');
    expect(useProvidersStore.getState().defaultAccountId).toBe(work.id);
    expect(useProvidersStore.getState().backupAccountId).toBe('sys-opencode');

    // Disabling backup account clears global backup automatically
    await useProvidersStore.getState().setAccountEnabled('sys-opencode', false);
    expect(useProvidersStore.getState().backupAccountId).toBeNull();
    expect(useProvidersStore.getState().backupProviderId).toBeNull();

    // Built-in system account cannot be deleted
    await expect(useProvidersStore.getState().deleteAccount('sys-codex')).rejects.toThrow(
      /cannot be removed/i,
    );

    // Deleting current default isolated account falls back to sys-codex cleanly
    await useProvidersStore.getState().deleteAccount(work.id);
    expect(useProvidersStore.getState().accounts.some((a) => a.id === work.id)).toBe(false);
    expect(useProvidersStore.getState().defaultAccountId).toBe('sys-codex');
  });

  it('resolves minion-assigned named account and flags disabled accounts without silent fallback', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const minion = await useMinionsStore.getState().hireMinion({
      name: 'Vesper',
      roleId: 'cfo',
      characterId: 'cobalt',
      paletteId: 'amber',
    });

    const work = await useProvidersStore.getState().createAccount({
      providerId: 'claude',
      name: 'Claude · Finance',
      defaultModel: 'opus',
    });
    await useProvidersStore.getState().signInAccount(work.id);

    const updatedMinion = await useMinionsStore
      .getState()
      .setProviderAccount(minion.id, work.id, null);
    expect(updatedMinion.providerAccountId).toBe(work.id);
    expect(updatedMinion.providerId).toBe('claude');

    const s1 = useProvidersStore.getState();
    const eff1 = resolveEffectiveAccount(
      updatedMinion,
      s1.accounts,
      s1.defaultAccountId,
      s1.providers,
      s1.defaultProviderId,
      s1.defaultModels,
    );
    expect(eff1.accountId).toBe(work.id);
    expect(eff1.accountName).toBe('Claude · Finance');
    expect(eff1.modelId).toBe('opus');
    expect(eff1.ready).toBe(true);
    expect(eff1.disabled).toBe(false);

    // Disable account -> bot resolution reports disabled & NOT ready (never silently falls back!)
    await useProvidersStore.getState().setAccountEnabled(work.id, false);
    const s2 = useProvidersStore.getState();
    const eff2 = resolveEffectiveAccount(
      updatedMinion,
      s2.accounts,
      s2.defaultAccountId,
      s2.providers,
      s2.defaultProviderId,
      s2.defaultModels,
    );
    expect(eff2.accountId).toBe(work.id);
    expect(eff2.disabled).toBe(true);
    expect(eff2.ready).toBe(false);

    // Assigning a disabled account is rejected
    await expect(
      useMinionsStore.getState().setProviderAccount(minion.id, work.id, null),
    ).rejects.toThrow(/disabled/i);
  });

  it('handles fresh install with zero ready providers cleanly', async () => {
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
        installHint: 'Install Codex CLI',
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

    await useProvidersStore.getState().hydrateProviders();
    const state = useProvidersStore.getState();
    expect(state.accounts.every((a) => a.state === 'not_installed' && !a.ready)).toBe(true);
    expect(state.defaultAccountId).toBeNull();
    expect(state.defaultProviderId).toBeNull();
  });

  it('keeps a successful sign-in if an older inventory arrives last', async () => {
    const store = useProvidersStore.getState;
    await store().hydrateProviders();
    const work = await store().createAccount({ providerId: 'codex', name: 'Work' });
    expect(work.signedIn).toBe(false);
    const snapshot = store().accounts;
    let finish!: (rows: api.ProviderAccountStatus[]) => void;
    vi.spyOn(api, 'detectProviderAccounts').mockReturnValueOnce(
      new Promise(resolve => { finish = resolve; }),
    );
    const pending = store().recheckAccounts();
    await store().signInAccount(work.id);
    finish(snapshot);
    const result = await pending;
    expect(result.find(a => a.id === work.id)?.signedIn).toBe(true);
    expect(store().accounts.find(a => a.id === work.id)?.ready).toBe(true);
    expect(store().loading).toBe(false);
  });

  it('allows rechecking after a failed inventory overlapped an account edit', async () => {
    const store = useProvidersStore.getState;
    await store().hydrateProviders();
    let fail!: (error: Error) => void;
    vi.spyOn(api, 'detectProviderAccounts').mockReturnValueOnce(
      new Promise((_, reject) => { fail = reject; }),
    );
    const pending = store().recheckAccounts();
    await store().setAccountEnabled('sys-codex', false);
    fail(new Error('Provider check timed out'));
    await expect(pending).rejects.toThrow(/timed out/);
    expect(store().loading).toBe(false);
    const result = await store().recheckAccounts();
    expect(result.find(a => a.id === 'sys-codex')?.enabled).toBe(false);
  });

  it('ignores stale full-list refreshes after account deletion and never silently falls back on missing explicit account', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const work = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · Stale Check',
    });
    const minion = await useMinionsStore.getState().hireMinion({
      name: 'Wren',
      roleId: 'ops',
      characterId: 'wren',
      paletteId: 'amber',
    });
    await useMinionsStore.getState().setProviderAccount(minion.id, work.id, null);

    // Start a slow recheck that returns the pre-delete snapshot AFTER deleteAccount finishes
    const staleSnapshot = [...useProvidersStore.getState().accounts];
    let resolveStale!: (val: api.ProviderAccountStatus[]) => void;
    const stalePromise = new Promise<api.ProviderAccountStatus[]>((resolve) => {
      resolveStale = resolve;
    });
    const detectSpy = vi.spyOn(api, 'detectProviderAccounts').mockReturnValueOnce(stalePromise);

    const recheckPromise = useProvidersStore.getState().recheckAccounts();
    await useProvidersStore.getState().deleteAccount(work.id);

    // Minion reference is cleared immediately in store
    expect(
      useMinionsStore.getState().minions.find((m) => m.id === minion.id)?.providerAccountId,
    ).toBeNull();

    resolveStale(staleSnapshot);
    await recheckPromise;
    detectSpy.mockRestore();

    // Deleted account must NOT be resurrected by the stale refresh
    expect(useProvidersStore.getState().accounts.some((a) => a.id === work.id)).toBe(false);

    // Missing explicit account on a minion must NEVER silently fall back to an unintended provider
    const state = useProvidersStore.getState();
    const missingResolution = resolveEffectiveAccount(
      { providerId: 'codex', providerAccountId: 'acct-deleted-999', modelId: null },
      state.accounts,
      state.defaultAccountId,
      state.providers,
      state.defaultProviderId,
      state.defaultModels,
    );
    expect(missingResolution.accountId).toBe('acct-deleted-999');
    expect(missingResolution.ready).toBe(false);
    expect(missingResolution.state).toBe('needs_attention');
  });

  it('serializes per-account operations independently so sibling tests do not cancel each other', async () => {
    await useProvidersStore.getState().hydrateProviders();
    const acctA = await useProvidersStore.getState().createAccount({
      providerId: 'codex',
      name: 'Codex · A',
    });
    const acctB = await useProvidersStore.getState().createAccount({
      providerId: 'claude',
      name: 'Claude · B',
    });

    const [resA, resB] = await Promise.all([
      useProvidersStore.getState().testAccount(acctA.id),
      useProvidersStore.getState().testAccount(acctB.id),
    ]);
    expect(resA.accountId).toBe(acctA.id);
    expect(resB.accountId).toBe(acctB.id);
    expect(useProvidersStore.getState().testResultsByAccountId[acctA.id]?.accountId).toBe(acctA.id);
    expect(useProvidersStore.getState().testResultsByAccountId[acctB.id]?.accountId).toBe(acctB.id);
  });
});
