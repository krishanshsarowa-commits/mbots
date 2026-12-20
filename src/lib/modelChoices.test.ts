import { describe, expect, it } from 'vitest';
import type { ProviderAccountStatus } from './api';
import {
  formatEffortLabel,
  getEffortSupportState,
  isVerifiedFreeModel,
  supportedEfforts,
  validateOpencodeModelAndEffort,
} from './modelChoices';

function makeAccount(
  providerId: ProviderAccountStatus['providerId'],
  overrides: Partial<ProviderAccountStatus> = {},
): ProviderAccountStatus {
  return {
    id: `sys-${providerId}`,
    computerId: 'local',
    providerId,
    providerName: providerId,
    name: `${providerId} (System)`,
    profileKind: 'system',
    profileDir: null,
    binaryOverride: null,
    defaultModel: null,
    enabled: true,
    binaryPath: `/usr/local/bin/${providerId}`,
    installed: true,
    signedIn: true,
    ready: true,
    state: 'ready',
    version: '1.0.0',
    statusNote: 'Ready',
    models: [],
    modelVariants: {},
    installHint: '',
    loginCommand: '',
    manualLoginCommand: '',
    supportsIsolatedAccounts: true,
    affectedMinionCount: 0,
    ...overrides,
  };
}

describe('modelChoices effort support matrix (B.07.5 Task 3)', () => {
  it('returns exact supported non-default levels for Codex, Claude, Antigravity, and unverified/verified OpenCode', () => {
    expect(supportedEfforts(null, null)).toEqual([]);
    expect(supportedEfforts(makeAccount('codex'), 'gpt-5')).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ]);
    expect(supportedEfforts(makeAccount('claude'), 'sonnet')).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(supportedEfforts(makeAccount('antigravity'), 'gemini-4-neon')).toEqual([
      'none',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);

    // OpenCode without verified variants exposes NO invented effort overrides
    const ocPlain = makeAccount('opencode', {
      models: ['opencode/big-pickle'],
      modelVariants: {},
    });
    expect(supportedEfforts(ocPlain, 'opencode/big-pickle')).toEqual([]);
    expect(supportedEfforts(ocPlain, null)).toEqual([]);

    // OpenCode WITH verified variants for an exact base exposes ONLY those verified variants
    const ocVerified = makeAccount('opencode', {
      models: ['opencode/deepseek-v4.1-flash-free'],
      modelVariants: {
        'opencode/deepseek-v4.1-flash-free': ['high', 'max'],
      },
    });
    expect(supportedEfforts(ocVerified, 'opencode/deepseek-v4.1-flash-free')).toEqual([
      'high',
      'max',
    ]);
    // Another model on the same OpenCode account does NOT inherit variants
    expect(supportedEfforts(ocVerified, 'opencode/big-pickle')).toEqual([]);
    // Prototype-key model names like 'constructor' / 'toString' must never crash
    expect(supportedEfforts(ocVerified, 'constructor')).toEqual([]);
    expect(supportedEfforts(ocVerified, 'toString')).toEqual([]);
    expect(getEffortSupportState(ocVerified, 'constructor', null).supported).toEqual([]);
    // Explicit #variant model locks Effort on Default
    expect(supportedEfforts(ocVerified, 'opencode/deepseek-v4.1-flash-free#fast')).toEqual([]);
    const lockedState = getEffortSupportState(
      ocVerified,
      'opencode/deepseek-v4.1-flash-free#fast',
      null,
    );
    expect(lockedState.lockedByExplicitVariant).toBe(true);
    expect(lockedState.note).toMatch(/explicit variant/i);
  });

  it('flags stale saved efforts honestly and validates OpenCode variant composition rules', () => {
    const ocUnverified = makeAccount('opencode', {
      models: ['vendor/m'],
      modelVariants: {},
    });
    const stale = getEffortSupportState(ocUnverified, 'vendor/m', 'high');
    expect(stale.staleSavedEffort).toBe(true);
    expect(stale.note).toMatch(/no longer verified|default only/i);

    expect(validateOpencodeModelAndEffort('vendor/m', null)).toEqual({
      ok: true,
      composedModel: 'vendor/m',
    });
    expect(validateOpencodeModelAndEffort('vendor/m#fast', null)).toEqual({
      ok: true,
      composedModel: 'vendor/m#fast',
    });
    expect(validateOpencodeModelAndEffort('vendor/m#fast', 'high').ok).toBe(false);
    expect(validateOpencodeModelAndEffort('vendor/m#a#b', null).ok).toBe(false);
    expect(validateOpencodeModelAndEffort('vendor/m#', null).ok).toBe(false);
    expect(validateOpencodeModelAndEffort('vendor/m#-bad', null).ok).toBe(false);
    expect(formatEffortLabel(null)).toBe('Default');
    expect(formatEffortLabel('xhigh')).toBe('Extra High');

    // Never infer FREE pricing from model names; require explicit verified metadata.
    const ocNamedFree = makeAccount('opencode', {
      models: ['opencode/deepseek-v4.1-flash-free', 'opencode/big-pickle'],
    });
    expect(isVerifiedFreeModel(ocNamedFree, 'opencode/deepseek-v4.1-flash-free')).toBe(false);
    expect(isVerifiedFreeModel(ocNamedFree, 'opencode/big-pickle')).toBe(false);
    const ocVerifiedFree = makeAccount('opencode', {
      models: ['opencode/deepseek-v4.1-flash-free', 'opencode/big-pickle'],
      verifiedFreeModels: ['opencode/deepseek-v4.1-flash-free'],
    });
    expect(isVerifiedFreeModel(ocVerifiedFree, 'opencode/deepseek-v4.1-flash-free')).toBe(true);
    expect(isVerifiedFreeModel(ocVerifiedFree, 'opencode/big-pickle')).toBe(false);
  });
});
