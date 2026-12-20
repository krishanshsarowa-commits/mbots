import type {
  AccountSignInResult,
  AccountTestResult,
  BrowserRuntime,
  CliProviderId,
  CliProviderStatus,
  CreateProviderAccountInput,
  Minion,
  ModelSelectionMode,
  ProviderAccount,
  ProviderAccountStatus,
  ProviderCapabilities,
  ReasoningEffort,
  UpdateProviderAccountInput,
} from './api';
import {
  getBrowserSettingSync,
  getSetting,
  setBrowserSettingsStrictAtomicSync,
} from './tauri';

export const LOCAL_COMPUTER_ID = 'local';

export interface BrowserProviderAccountRecord extends ProviderAccount {
  simulatedSignedIn?: boolean;
  simulatedIssue?: 'expired' | 'broken_binary' | null;
  simulatedVersion?: string | null;
  simulatedModels?: string[];
  simulatedModelVariants?: Record<string, ReasoningEffort[]>;
  simulatedVerifiedFreeModels?: string[];
}

interface BrowserOpencodeCapabilitySnapshot {
  binaryOverride: string | null;
  variantsByBase: Record<string, ReasoningEffort[]>;
}

const browserOpencodeCapsByAccountId = new Map<string, BrowserOpencodeCapabilitySnapshot>();
let lastBrowserResetEpoch = 0;

function syncBrowserResetEpoch(): void {
  const cur = (globalThis as { __mbotsBrowserResetEpoch?: number }).__mbotsBrowserResetEpoch ?? 0;
  if (cur !== lastBrowserResetEpoch) {
    lastBrowserResetEpoch = cur;
    browserOpencodeCapsByAccountId.clear();
  }
}

export function resetBrowserProviderCapabilities(): void {
  browserOpencodeCapsByAccountId.clear();
}

function parseOpencodeModelsAndVariants(
  rawModels: readonly string[],
  explicitVariants?: Record<string, ReasoningEffort[]>,
): { models: string[]; modelVariants: Record<string, ReasoningEffort[]> } {
  const allowed = new Set<ReasoningEffort>(PROVIDER_EFFORT_ALLOWLIST.opencode);
  const cleanModels: string[] = [];
  const parsedVariants: Record<string, ReasoningEffort[]> = Object.create(null) as Record<
    string,
    ReasoningEffort[]
  >;
  if (explicitVariants) {
    for (const [base, list] of Object.entries(explicitVariants)) {
      if (!Array.isArray(list)) continue;
      const filtered = list.filter((lvl) => allowed.has(lvl));
      if (filtered.length > 0) {
        parsedVariants[base] = [...new Set(filtered)];
      }
    }
  }
  for (const raw of rawModels) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const hashIdx = trimmed.indexOf('#');
    if (hashIdx > 0 && trimmed.indexOf('#', hashIdx + 1) === -1) {
      const base = trimmed.slice(0, hashIdx);
      const variant = trimmed.slice(hashIdx + 1).toLowerCase() as ReasoningEffort;
      if (!cleanModels.includes(base)) cleanModels.push(base);
      if (allowed.has(variant)) {
        const list = Object.prototype.hasOwnProperty.call(parsedVariants, base)
          ? [...parsedVariants[base]!]
          : [];
        if (!list.includes(variant)) list.push(variant);
        parsedVariants[base] = list;
      }
    } else if (!cleanModels.includes(trimmed)) {
      cleanModels.push(trimmed);
    }
  }
  return { models: cleanModels, modelVariants: parsedVariants };
}

const PROVIDER_ORDER: readonly CliProviderId[] = ['codex', 'claude', 'opencode', 'antigravity'];

const PROVIDER_META: Record<
  CliProviderId,
  {
    name: string;
    systemName: string;
    binaryName: string;
    defaultBinaryPath: string;
    defaultVersion: string;
    defaultModels: string[];
    supportsIsolatedAccounts: boolean;
    isolationMechanism: string | null;
    unsupportedReason: string | null;
    supportsKnowledgeIsolation: boolean;
    knowledgeIsolationMechanism: string | null;
    knowledgeIsolationUnsupportedReason: string | null;
    recoveryHint: string;
    installHint: string;
    loginCommand: string;
    logoutCommand: string;
  }
> = {
  codex: {
    name: 'Codex',
    systemName: 'Codex (System)',
    binaryName: 'codex',
    defaultBinaryPath: '/usr/local/bin/codex',
    defaultVersion: 'codex-cli 0.118.0',
    defaultModels: [],
    supportsIsolatedAccounts: true,
    isolationMechanism: 'CODEX_HOME',
    unsupportedReason: null,
    supportsKnowledgeIsolation: false,
    knowledgeIsolationMechanism: null,
    knowledgeIsolationUnsupportedReason:
      'Codex CLI retains local file and shell tools without a verified MCP-only isolation flag, so M Bots blocks it on protected company knowledge.',
    recoveryHint:
      'Sign in with `codex login` (or `codex logout` then `codex login` to switch), then click Re-check.',
    installHint: 'Install OpenAI Codex (`npm i -g @openai/codex`), then run `codex login`.',
    loginCommand: 'codex login',
    logoutCommand: 'codex logout',
  },
  claude: {
    name: 'Claude Code',
    systemName: 'Claude Code (System)',
    binaryName: 'claude',
    defaultBinaryPath: '/usr/local/bin/claude',
    defaultVersion: '2.1.79 (Claude Code)',
    defaultModels: ['sonnet', 'opus', 'haiku'],
    supportsIsolatedAccounts: true,
    isolationMechanism: 'CLAUDE_CONFIG_DIR',
    unsupportedReason: null,
    supportsKnowledgeIsolation: true,
    knowledgeIsolationMechanism:
      'Isolated empty scratch directory + --tools "" + --strict-mcp-config + --disable-slash-commands + --setting-sources ""',
    knowledgeIsolationUnsupportedReason: null,
    recoveryHint:
      'Sign in with `claude auth login` (or `claude auth logout` then `claude auth login`), then click Re-check.',
    installHint: 'Install Claude Code from claude.ai/code, then run `claude auth login`.',
    loginCommand: 'claude auth login',
    logoutCommand: 'claude auth logout',
  },
  opencode: {
    name: 'OpenCode',
    systemName: 'OpenCode (System)',
    binaryName: 'opencode',
    defaultBinaryPath: '/usr/local/bin/opencode',
    defaultVersion: '1.3.2',
    defaultModels: ['opencode/big-pickle', 'opencode/gpt-5-nano'],
    supportsIsolatedAccounts: true,
    isolationMechanism: 'XDG_DATA_HOME / XDG_CONFIG_HOME / XDG_STATE_HOME + --standalone',
    unsupportedReason: null,
    supportsKnowledgeIsolation: true,
    knowledgeIsolationMechanism:
      'Isolated empty scratch directory + --agent mbots-knowledge-isolated (OPENCODE_CONFIG_CONTENT deny * / allow mbots_apps*)',
    knowledgeIsolationUnsupportedReason: null,
    recoveryHint:
      'Connect or switch credentials with `opencode auth logout` then `opencode auth login`, then click Re-check.',
    installHint:
      'Install OpenCode from opencode.ai, then run `opencode auth login` (or use built-in free models).',
    loginCommand: 'opencode auth login',
    logoutCommand: 'opencode auth logout',
  },
  antigravity: {
    name: 'Antigravity',
    systemName: 'Antigravity (System)',
    binaryName: 'agy',
    defaultBinaryPath: '/usr/local/bin/agy',
    defaultVersion: '1.5',
    defaultModels: [],
    supportsIsolatedAccounts: false,
    isolationMechanism: null,
    unsupportedReason:
      'Antigravity stores a single active login on this computer and does not provide an isolated profile folder setting.',
    supportsKnowledgeIsolation: false,
    knowledgeIsolationMechanism: null,
    knowledgeIsolationUnsupportedReason:
      'Antigravity CLI does not expose a verified MCP-only tool-removal flag to block sibling file reads, so M Bots blocks it on protected company knowledge.',
    recoveryHint:
      'Switch accounts on this computer with `agy logout` followed by `agy login`, then click Re-check.',
    installHint: 'Install Antigravity (`agy`), then run `agy login`.',
    loginCommand: 'agy login',
    logoutCommand: 'agy logout',
  },
};

export function systemAccountId(providerId: CliProviderId): string {
  return `sys-${providerId}`;
}

export function browserListProviderCapabilities(): ProviderCapabilities[] {
  return PROVIDER_ORDER.map((providerId) => {
    const meta = PROVIDER_META[providerId];
    return {
      providerId,
      name: meta.name,
      supportsIsolatedAccounts: meta.supportsIsolatedAccounts,
      isolationMechanism: meta.isolationMechanism,
      unsupportedReason: meta.unsupportedReason,
      supportsKnowledgeIsolation: meta.supportsKnowledgeIsolation,
      knowledgeIsolationMechanism: meta.knowledgeIsolationMechanism,
      knowledgeIsolationUnsupportedReason: meta.knowledgeIsolationUnsupportedReason,
      recoveryHint: meta.recoveryHint,
      installHint: meta.installHint,
      loginCommand: meta.loginCommand,
      logoutCommand: meta.logoutCommand,
    };
  });
}

function validateAccountName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new Error('Account name is required.');
  if (/[\r\n\t\0]/.test(clean)) throw new Error('Keep the account name on one line.');
  if (clean.length > 48) throw new Error('Account name must be 48 characters or fewer.');
  return clean;
}

function validateOptionalModel(model: string | null | undefined): string | null {
  const clean = model?.trim() ?? '';
  if (!clean) return null;
  if (clean.length > 120) throw new Error('Model name must be 120 characters or fewer.');
  if (clean.startsWith('-') || !/^[A-Za-z0-9._:/@+#-]+$/.test(clean)) {
    throw new Error('Enter a valid model name.');
  }
  return clean;
}

function validateOptionalBinaryOverride(path: string | null | undefined): string | null {
  const clean = path?.trim() ?? '';
  if (!clean) return null;
  if (clean.length > 512) throw new Error('Custom program path is too long.');
  if (/[\r\n\t\0;|&`$<>'"]/.test(clean) || clean.startsWith('-')) {
    throw new Error('Enter an absolute path to the program without shell characters.');
  }
  const isAbs = clean.startsWith('/') || /^[A-Za-z]:[\\/]/.test(clean);
  if (!isAbs) throw new Error('Custom program path must be an absolute file path.');
  if (clean.split(/[\\/]/).includes('..')) {
    throw new Error("Custom program path cannot contain '..' segments.");
  }
  return clean;
}

function slugifyAccount(name: string, idSuffix: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  return base ? `${base}-${idSuffix}` : `acct-${idSuffix}`;
}

export function createSeedBrowserProviderAccounts(now = Date.now()): BrowserProviderAccountRecord[] {
  return PROVIDER_ORDER.map((providerId, idx) => ({
    id: systemAccountId(providerId),
    computerId: LOCAL_COMPUTER_ID,
    providerId,
    name: PROVIDER_META[providerId].systemName,
    profileKind: 'system',
    profileSlug: null,
    binaryOverride: null,
    defaultModel: null,
    enabled: true,
    autoEligible: true,
    createdAt: now + idx,
    updatedAt: now + idx,
  }));
}

function ensureAccounts(runtime: BrowserRuntime): BrowserProviderAccountRecord[] {
  const db = runtime.readBrowserDb();
  if (db.providerAccounts && db.providerAccounts.length >= 4) {
    return db.providerAccounts;
  }
  const seeded = createSeedBrowserProviderAccounts();
  runtime.writeBrowserDb({ ...db, providerAccounts: seeded });
  return seeded;
}

function buildManualLoginCommand(
  providerId: CliProviderId,
  profileDir: string | null,
  binaryOverride: string | null,
): string {
  const meta = PROVIDER_META[providerId];
  const baseCmd = binaryOverride
    ? `"${binaryOverride}" ${meta.loginCommand.split(' ').slice(1).join(' ')}`
    : meta.loginCommand;
  if (!profileDir) return baseCmd;
  if (providerId === 'codex') return `CODEX_HOME="${profileDir}" ${baseCmd}`;
  if (providerId === 'claude') return `CLAUDE_CONFIG_DIR="${profileDir}" ${baseCmd}`;
  if (providerId === 'opencode') {
    return `XDG_DATA_HOME="${profileDir}/data" XDG_CONFIG_HOME="${profileDir}/config" XDG_STATE_HOME="${profileDir}/state" ${baseCmd}`;
  }
  return baseCmd;
}

function countAffectedMinions(minions: Minion[], accountId: string): number {
  let count = 0;
  for (const m of minions) {
    if (m.providerAccountId === accountId || m.backupProviderAccountId === accountId) {
      count += 1;
    }
  }
  return count;
}

function toAccountStatus(
  account: BrowserProviderAccountRecord,
  baseProviders: CliProviderStatus[],
  minions: Minion[],
): ProviderAccountStatus {
  syncBrowserResetEpoch();
  const providerId = account.providerId as CliProviderId;
  const meta = PROVIDER_META[providerId];
  const baseStatus = baseProviders.find((p) => p.id === providerId);
  const profileDir =
    account.profileKind === 'isolated' && account.profileSlug
      ? `~/.local/share/com.mbots.desktop/provider-accounts/${providerId}/${account.profileSlug}`
      : null;
  const manualLoginCommand = buildManualLoginCommand(
    providerId,
    profileDir,
    account.binaryOverride,
  );
  const affectedMinionCount = countAffectedMinions(minions, account.id);

  if (!account.enabled) {
    if (providerId === 'opencode') browserOpencodeCapsByAccountId.delete(account.id);
    return {
      id: account.id,
      computerId: account.computerId,
      providerId,
      providerName: meta.name,
      name: account.name,
      profileKind: account.profileKind,
      profileDir,
      binaryOverride: account.binaryOverride,
      defaultModel: account.defaultModel,
      enabled: false,
      autoEligible: account.autoEligible ?? true,
      binaryPath: null,
      installed: false,
      signedIn: false,
      ready: false,
      state: 'disabled',
      version: null,
      statusNote: 'Disabled — enable to use with bots or schedules.',
      models: baseStatus?.models ?? meta.defaultModels,
      installHint: meta.installHint,
      loginCommand: meta.loginCommand,
      manualLoginCommand,
      supportsIsolatedAccounts: meta.supportsIsolatedAccounts,
      supportsKnowledgeIsolation: meta.supportsKnowledgeIsolation,
      affectedMinionCount,
    };
  }

  const brokenOverride =
    account.simulatedIssue === 'broken_binary' ||
    Boolean(
      account.binaryOverride &&
        /(missing|broken|invalid|nonexistent)/i.test(account.binaryOverride),
    );
  if (brokenOverride) {
    if (providerId === 'opencode') browserOpencodeCapsByAccountId.delete(account.id);
    return {
      id: account.id,
      computerId: account.computerId,
      providerId,
      providerName: meta.name,
      name: account.name,
      profileKind: account.profileKind,
      profileDir,
      binaryOverride: account.binaryOverride,
      defaultModel: account.defaultModel,
      enabled: true,
      autoEligible: account.autoEligible ?? true,
      binaryPath: null,
      installed: false,
      signedIn: false,
      ready: false,
      state: 'needs_attention',
      version: null,
      statusNote: 'Custom program path does not exist on this computer.',
      models: baseStatus?.models ?? meta.defaultModels,
      installHint: meta.installHint,
      loginCommand: meta.loginCommand,
      manualLoginCommand,
      supportsIsolatedAccounts: meta.supportsIsolatedAccounts,
      supportsKnowledgeIsolation: meta.supportsKnowledgeIsolation,
      affectedMinionCount,
    };
  }

  const installed = account.binaryOverride ? true : (baseStatus?.installed ?? false);
  if (!installed) {
    if (providerId === 'opencode') browserOpencodeCapsByAccountId.delete(account.id);
    return {
      id: account.id,
      computerId: account.computerId,
      providerId,
      providerName: meta.name,
      name: account.name,
      profileKind: account.profileKind,
      profileDir,
      binaryOverride: account.binaryOverride,
      defaultModel: account.defaultModel,
      enabled: true,
      autoEligible: account.autoEligible ?? true,
      binaryPath: null,
      installed: false,
      signedIn: false,
      ready: false,
      state: 'not_installed',
      version: null,
      statusNote: 'Not installed on this computer.',
      models: meta.defaultModels,
      installHint: meta.installHint,
      loginCommand: meta.loginCommand,
      manualLoginCommand,
      supportsIsolatedAccounts: meta.supportsIsolatedAccounts,
      supportsKnowledgeIsolation: meta.supportsKnowledgeIsolation,
      affectedMinionCount,
    };
  }

  // Isolate per-account capability metadata: isolated profiles NEVER inherit provider-wide
  // modelVariants or verifiedFreeModels, and isolated OpenCode profiles never inherit
  // provider-wide model/variant lists from the System profile.
  const isSystemAccount = account.profileKind === 'system';
  const rawModels =
    account.simulatedModels ??
    (providerId === 'opencode' && !isSystemAccount
      ? meta.defaultModels
      : (baseStatus?.models ?? meta.defaultModels));
  const rawExplicitVariants =
    account.simulatedModelVariants ?? (isSystemAccount ? baseStatus?.modelVariants : undefined);
  const verifiedFreeModels =
    account.simulatedVerifiedFreeModels ?? (isSystemAccount ? baseStatus?.verifiedFreeModels : undefined);

  let models = [...rawModels];
  let modelVariants: Record<string, ReasoningEffort[]> | undefined = rawExplicitVariants
    ? { ...rawExplicitVariants }
    : undefined;
  if (providerId === 'opencode') {
    const parsed = parseOpencodeModelsAndVariants(rawModels, rawExplicitVariants);
    models = parsed.models;
    modelVariants = parsed.modelVariants;
    browserOpencodeCapsByAccountId.set(account.id, {
      binaryOverride: account.binaryOverride ?? null,
      variantsByBase: parsed.modelVariants,
    });
  }
  let signedIn: boolean;
  let ready: boolean;
  let statusNote: string;

  if (account.simulatedIssue === 'expired') {
    signedIn = false;
    ready = false;
    statusNote = 'Session expired — sign in again to reconnect.';
  } else if (account.simulatedSignedIn !== undefined) {
    signedIn = account.simulatedSignedIn;
    ready = signedIn || (providerId === 'opencode' && models.length > 0);
    statusNote = signedIn
      ? 'Signed in and ready'
      : ready
        ? `Ready (${models.length} models available)`
        : 'Installed — sign in to use this account';
  } else if (account.profileKind === 'isolated') {
    // New isolated profiles start cleanly signed out so credentials never leak from System.
    signedIn = false;
    ready = providerId === 'opencode' && models.length > 0;
    statusNote = ready
      ? `Ready (${models.length} standalone models available)`
      : 'Isolated profile ready — sign in to connect this account';
  } else {
    signedIn = baseStatus?.signedIn ?? false;
    ready = baseStatus?.ready ?? false;
    statusNote =
      baseStatus?.statusNote ??
      (ready ? 'Signed in and ready' : 'Installed — sign in to use this account');
  }

  return {
    id: account.id,
    computerId: account.computerId,
    providerId,
    providerName: meta.name,
    name: account.name,
    profileKind: account.profileKind,
    profileDir,
    binaryOverride: account.binaryOverride,
    defaultModel: account.defaultModel,
    enabled: true,
    autoEligible: account.autoEligible ?? true,
    binaryPath: account.binaryOverride ?? baseStatus?.binaryPath ?? meta.defaultBinaryPath,
    installed: true,
    signedIn,
    ready,
    state: ready ? 'ready' : 'needs_sign_in',
    version: account.simulatedVersion ?? baseStatus?.version ?? meta.defaultVersion,
    statusNote,
    models,
    modelVariants,
    verifiedFreeModels,
    installHint: meta.installHint,
    loginCommand: meta.loginCommand,
    manualLoginCommand,
    supportsIsolatedAccounts: meta.supportsIsolatedAccounts,
    supportsKnowledgeIsolation: meta.supportsKnowledgeIsolation,
    affectedMinionCount,
  };
}

export async function browserDetectProviderAccounts(
  runtime: BrowserRuntime,
  computerId = LOCAL_COMPUTER_ID,
): Promise<ProviderAccountStatus[]> {
  const baseProviders = await runtime.detectCliProviders();
  const accounts = ensureAccounts(runtime).filter((a) => a.computerId === computerId);
  const db = runtime.readBrowserDb();
  return accounts
    .sort((a, b) => {
      const pi =
        PROVIDER_ORDER.indexOf(a.providerId as CliProviderId) -
        PROVIDER_ORDER.indexOf(b.providerId as CliProviderId);
      if (pi !== 0) return pi;
      if (a.profileKind !== b.profileKind) return a.profileKind === 'system' ? -1 : 1;
      return a.createdAt - b.createdAt;
    })
    .map((acct) => toAccountStatus(acct, baseProviders, db.minions));
}

export async function browserCreateProviderAccount(
  runtime: BrowserRuntime,
  input: CreateProviderAccountInput,
): Promise<ProviderAccountStatus> {
  const providerId = input.providerId;
  const meta = PROVIDER_META[providerId];
  if (!meta) throw new Error(`Unsupported AI provider '${providerId}'.`);
  if (!meta.supportsIsolatedAccounts) {
    throw new Error(`${meta.unsupportedReason} ${meta.recoveryHint}`);
  }
  const cleanName = validateAccountName(input.name);
  const cleanModel = validateOptionalModel(input.defaultModel);
  const cleanBinary = validateOptionalBinaryOverride(input.binaryOverride);
  if (cleanBinary && /(missing|broken|invalid|nonexistent)/i.test(cleanBinary)) {
    throw new Error('Custom program path does not exist on this computer.');
  }
  const computerId = input.computerId?.trim() || LOCAL_COMPUTER_ID;
  const accounts = ensureAccounts(runtime);
  if (
    accounts.some(
      (a) =>
        a.computerId === computerId && a.name.toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    throw new Error(`An account named '${cleanName}' already exists on this computer.`);
  }

  const now = Date.now();
  const hex = runtime.randomHexId();
  const created: BrowserProviderAccountRecord = {
    id: `acct-${hex}`,
    computerId,
    providerId,
    name: cleanName,
    profileKind: 'isolated',
    profileSlug: slugifyAccount(cleanName, hex.slice(0, 8)),
    binaryOverride: cleanBinary,
    defaultModel: cleanModel,
    enabled: true,
    autoEligible: true,
    createdAt: now,
    updatedAt: now,
    simulatedSignedIn: false,
    simulatedIssue: null,
  };
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDbStrict({ ...db, providerAccounts: [...accounts, created] });
  const baseProviders = await runtime.detectCliProviders();
  return toAccountStatus(created, baseProviders, db.minions);
}

export async function browserUpdateProviderAccount(
  runtime: BrowserRuntime,
  input: UpdateProviderAccountInput,
): Promise<ProviderAccountStatus> {
  const cleanName = validateAccountName(input.name);
  const cleanModel = validateOptionalModel(input.defaultModel);
  const cleanBinary = validateOptionalBinaryOverride(input.binaryOverride);
  const accounts = ensureAccounts(runtime);
  const existing = accounts.find((a) => a.id === input.id);
  if (!existing) throw new Error(`AI provider account '${input.id}' was not found.`);
  if (
    accounts.some(
      (a) =>
        a.id !== existing.id &&
        a.computerId === existing.computerId &&
        a.name.toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    throw new Error(`An account named '${cleanName}' already exists on this computer.`);
  }
  const nextRecord: BrowserProviderAccountRecord = {
    ...existing,
    name: cleanName,
    defaultModel: cleanModel,
    binaryOverride: cleanBinary,
    simulatedIssue:
      cleanBinary === null && existing.simulatedIssue === 'broken_binary'
        ? null
        : existing.simulatedIssue,
    updatedAt: Date.now(),
  };
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDbStrict({
    ...db,
    providerAccounts: accounts.map((a) => (a.id === nextRecord.id ? nextRecord : a)),
  });
  if (nextRecord.profileKind === 'system') {
    try {
      setBrowserSettingsStrictAtomicSync([[`default_model:${nextRecord.providerId}`, cleanModel ?? '']]);
    } catch (err) {
      try {
        runtime.writeBrowserDbStrict(db);
      } catch {
        // Best-effort rollback.
      }
      throw err;
    }
  }
  if (existing.providerId === 'opencode' && existing.binaryOverride !== cleanBinary) {
    browserOpencodeCapsByAccountId.delete(existing.id);
  }
  const baseProviders = await runtime.detectCliProviders();
  return toAccountStatus(nextRecord, baseProviders, db.minions);
}

export async function browserSetProviderAccountEnabled(
  runtime: BrowserRuntime,
  id: string,
  enabled: boolean,
): Promise<ProviderAccountStatus> {
  const accounts = ensureAccounts(runtime);
  const existing = accounts.find((a) => a.id === id);
  if (!existing) throw new Error(`AI provider account '${id}' was not found.`);
  const updated: BrowserProviderAccountRecord = {
    ...existing,
    enabled,
    updatedAt: Date.now(),
  };
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDbStrict({
    ...db,
    providerAccounts: accounts.map((a) => (a.id === id ? updated : a)),
  });
  if (!enabled) {
    const currentBackup = getBrowserSettingSync('backup_provider_account_id');
    if (currentBackup === id) {
      try {
        setBrowserSettingsStrictAtomicSync([
          ['backup_provider_account_id', ''],
          ['backup_provider', ''],
        ]);
      } catch (err) {
        try {
          runtime.writeBrowserDbStrict(db);
        } catch {
          // Best-effort rollback.
        }
        throw err;
      }
    }
  }
  if (existing.providerId === 'opencode' && existing.enabled !== enabled) {
    browserOpencodeCapsByAccountId.delete(id);
  }
  const baseProviders = await runtime.detectCliProviders();
  return toAccountStatus(updated, baseProviders, db.minions);
}

export async function browserSetProviderAccountAutoEligible(
  runtime: BrowserRuntime,
  id: string,
  autoEligible: boolean,
): Promise<ProviderAccountStatus> {
  const accounts = ensureAccounts(runtime);
  const existing = accounts.find((a) => a.id === id);
  if (!existing) throw new Error(`AI provider account '${id}' was not found.`);
  const updated: BrowserProviderAccountRecord = {
    ...existing,
    autoEligible,
    updatedAt: Date.now(),
  };
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDbStrict({
    ...db,
    providerAccounts: accounts.map((a) => (a.id === id ? updated : a)),
  });
  const baseProviders = await runtime.detectCliProviders();
  return toAccountStatus(updated, baseProviders, db.minions);
}

export async function browserDeleteProviderAccount(
  runtime: BrowserRuntime,
  id: string,
): Promise<void> {
  const accounts = ensureAccounts(runtime);
  const existing = accounts.find((a) => a.id === id);
  if (!existing) throw new Error(`AI provider account '${id}' was not found.`);
  if (existing.profileKind === 'system') {
    throw new Error(
      'Built-in system accounts cannot be removed. Disable the account instead.',
    );
  }
  const now = Date.now();
  const db = runtime.readBrowserDb();
  const nextMinions = db.minions.map((m) => {
    const clearPrimary = m.providerAccountId === id;
    const clearBackup = m.backupProviderAccountId === id;
    if (!clearPrimary && !clearBackup) return m;
    return {
      ...m,
      ...(clearPrimary
        ? { providerAccountId: null, providerId: null, modelId: null, reasoningEffort: null }
        : {}),
      ...(clearBackup
        ? { backupProviderAccountId: null, backupProviderId: null, backupModelId: null }
        : {}),
      updatedAt: now,
    };
  });
  const nextThreadsByMinion = { ...db.threadsByMinionId };
  for (const [mid, list] of Object.entries(nextThreadsByMinion)) {
    nextThreadsByMinion[mid] = list.map((t) =>
      t.cliAccountId === id
        ? { ...t, cliAccountId: null, cliProvider: null, cliSessionId: null }
        : t,
    );
  }
  const remaining = accounts.filter((a) => a.id !== id);
  const settingUpdates: Array<[string, string]> = [[`backup_model_account:${id}`, '']];
  const currentDefault = getBrowserSettingSync('default_provider_account_id');
  if (currentDefault === id) {
    const fallback =
      remaining.find((a) => a.id === systemAccountId(existing.providerId as CliProviderId) && a.enabled) ??
      remaining.find((a) => a.enabled);
    if (fallback) {
      settingUpdates.push(['default_provider_account_id', fallback.id]);
      settingUpdates.push(['default_provider', fallback.providerId]);
    } else {
      settingUpdates.push(['default_provider_account_id', '']);
      settingUpdates.push(['default_provider', '']);
    }
  }
  const currentBackup = getBrowserSettingSync('backup_provider_account_id');
  if (currentBackup === id) {
    settingUpdates.push(['backup_provider_account_id', '']);
    settingUpdates.push(['backup_provider', '']);
  }

  runtime.writeBrowserDbStrict({
    ...db,
    minions: nextMinions,
    threadsByMinionId: nextThreadsByMinion,
    providerAccounts: remaining,
  });
  try {
    setBrowserSettingsStrictAtomicSync(settingUpdates);
  } catch (err) {
    try {
      runtime.writeBrowserDbStrict(db);
    } catch {
      // Best-effort rollback.
    }
    throw err;
  }
  browserOpencodeCapsByAccountId.delete(id);
}

export async function browserSetDefaultProviderAccount(
  runtime: BrowserRuntime,
  accountId: string,
): Promise<ProviderAccount> {
  const accounts = ensureAccounts(runtime);
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) throw new Error(`AI provider account '${accountId}' was not found.`);
  if (!acct.enabled) {
    throw new Error(
      `'${acct.name}' is disabled. Re-enable it before making it the default account.`,
    );
  }
  setBrowserSettingsStrictAtomicSync([
    ['default_provider_account_id', acct.id],
    ['default_provider', acct.providerId],
  ]);
  return acct;
}

export async function browserSetBackupProviderAccount(
  runtime: BrowserRuntime,
  accountId: string | null,
  backupModel: string | null,
): Promise<ProviderAccount | null> {
  const cleanModel = validateOptionalModel(backupModel);
  if (!accountId?.trim()) {
    setBrowserSettingsStrictAtomicSync([
      ['backup_provider_account_id', ''],
      ['backup_provider', ''],
    ]);
    return null;
  }
  const accounts = ensureAccounts(runtime);
  const acct = accounts.find((a) => a.id === accountId);
  if (!acct) throw new Error(`AI provider account '${accountId}' was not found.`);
  if (!acct.enabled) {
    throw new Error(
      `'${acct.name}' is disabled. Re-enable it before using it as a backup account.`,
    );
  }
  const entries: Array<[string, string]> = [
    ['backup_provider_account_id', acct.id],
    ['backup_provider', acct.providerId],
    [`backup_model_account:${acct.id}`, cleanModel ?? ''],
  ];
  if (acct.profileKind === 'system') {
    entries.push([`backup_model:${acct.providerId}`, cleanModel ?? '']);
  }
  setBrowserSettingsStrictAtomicSync(entries);
  return acct;
}

export async function browserTestProviderAccount(
  runtime: BrowserRuntime,
  id: string,
): Promise<AccountTestResult> {
  const baseProviders = await runtime.detectCliProviders();
  const accounts = ensureAccounts(runtime);
  const acct = accounts.find((a) => a.id === id);
  if (!acct) throw new Error(`AI provider account '${id}' was not found.`);
  const db = runtime.readBrowserDb();
  const status = toAccountStatus(acct, baseProviders, db.minions);

  const diagnostics: string[] = [];
  const recoverySteps: string[] = [];

  if (status.state === 'disabled') {
    return {
      accountId: id,
      ok: false,
      state: status.state,
      summary: `${acct.name} is currently disabled.`,
      diagnostics: ['Account is turned off in M Bots.'],
      recoverySteps: ['Enable this account to run live checks and assign bots.'],
      status,
    };
  }

  if (status.state === 'needs_attention') {
    return {
      accountId: id,
      ok: false,
      state: status.state,
      summary: status.statusNote,
      diagnostics: [status.statusNote],
      recoverySteps: [
        'Open Configure → Advanced setup to fix or clear the custom program path.',
        'Click Test again once the path points to a valid executable.',
      ],
      status,
    };
  }

  if (!status.installed) {
    return {
      accountId: id,
      ok: false,
      state: status.state,
      summary: `${status.providerName} is not installed on this computer.`,
      diagnostics: [`Could not locate \`${PROVIDER_META[status.providerId].binaryName}\` on PATH.`],
      recoverySteps: [status.installHint, 'After installing, click Re-check or Test.'],
      status,
    };
  }

  if (status.version) diagnostics.push(`Version: ${status.version}`);
  if (status.profileDir) diagnostics.push(`Isolated profile: ${status.profileDir}`);
  diagnostics.push(
    status.signedIn
      ? 'Auth check: signed in and verified.'
      : acct.simulatedIssue === 'expired'
        ? 'Auth check: session expired or revoked.'
        : 'Auth check: not signed in.',
  );

  if (!status.ready) {
    recoverySteps.push(
      `Click Sign in or run this command in your terminal: ${status.manualLoginCommand}`,
    );
    recoverySteps.push('After signing in, click Test again to confirm.');
    if (!status.supportsIsolatedAccounts) {
      recoverySteps.push(PROVIDER_META[status.providerId].recoveryHint);
    }
  }

  return {
    accountId: id,
    ok: status.ready,
    state: status.state,
    summary: status.ready ? `${acct.name} is connected and ready.` : status.statusNote,
    diagnostics,
    recoverySteps,
    status,
  };
}

export async function browserStartAccountSignIn(
  runtime: BrowserRuntime,
  id: string,
): Promise<AccountSignInResult> {
  const baseProviders = await runtime.detectCliProviders();
  const accounts = ensureAccounts(runtime);
  const acct = accounts.find((a) => a.id === id);
  if (!acct) throw new Error(`AI provider account '${id}' was not found.`);
  const db = runtime.readBrowserDb();
  const before = toAccountStatus(acct, baseProviders, db.minions);

  if (!acct.enabled) {
    return {
      accountId: id,
      started: false,
      completed: false,
      requiresTerminal: false,
      unsupported: false,
      message: `Enable ${acct.name} before signing in.`,
      manualCommand: before.manualLoginCommand,
      recoverySteps: ['Enable the account, then click Sign in.'],
      status: before,
    };
  }

  if (before.state === 'needs_attention' || !before.installed) {
    return {
      accountId: id,
      started: false,
      completed: false,
      requiresTerminal: !before.installed,
      unsupported: false,
      message: before.statusNote,
      manualCommand: before.manualLoginCommand,
      recoverySteps: !before.installed
        ? [before.installHint, 'After installing, click Re-check.']
        : ['Fix or clear the custom binary path in Advanced setup, then try Sign in again.'],
      status: before,
    };
  }

  // Mark ONLY this account signed in & repaired against the latest account list (zero awaits before commit).
  const updated: BrowserProviderAccountRecord = {
    ...acct,
    simulatedSignedIn: true,
    simulatedIssue: null,
    updatedAt: Date.now(),
  };
  runtime.writeBrowserDbStrict({
    ...db,
    providerAccounts: accounts.map((a) => (a.id === id ? updated : a)),
  });
  const after = toAccountStatus(updated, baseProviders, db.minions);
  return {
    accountId: id,
    started: true,
    completed: true,
    requiresTerminal: false,
    unsupported: false,
    message: `${acct.name} is signed in and ready.`,
    manualCommand: after.manualLoginCommand,
    recoverySteps: [],
    status: after,
  };
}

export async function browserSignOutAccount(
  runtime: BrowserRuntime,
  id: string,
): Promise<ProviderAccountStatus> {
  const accounts = ensureAccounts(runtime);
  const acct = accounts.find((a) => a.id === id);
  if (!acct) throw new Error(`AI provider account '${id}' was not found.`);
  const updated: BrowserProviderAccountRecord = {
    ...acct,
    simulatedSignedIn: false,
    simulatedIssue: null,
    updatedAt: Date.now(),
  };
  const db = runtime.readBrowserDb();
  const nextThreadsByMinion = { ...db.threadsByMinionId };
  for (const [mid, list] of Object.entries(nextThreadsByMinion)) {
    nextThreadsByMinion[mid] = list.map((t) =>
      t.cliAccountId === id
        ? { ...t, cliAccountId: null, cliProvider: null, cliSessionId: null }
        : t,
    );
  }
  runtime.writeBrowserDbStrict({
    ...db,
    threadsByMinionId: nextThreadsByMinion,
    providerAccounts: accounts.map((a) => (a.id === id ? updated : a)),
  });
  const baseProviders = await runtime.detectCliProviders();
  return toAccountStatus(updated, baseProviders, db.minions);
}

export function browserSetSimulatedAccountIssue(
  runtime: BrowserRuntime,
  id: string,
  issue: 'expired' | 'broken_binary' | null,
): void {
  const accounts = ensureAccounts(runtime);
  const db = runtime.readBrowserDb();
  runtime.writeBrowserDb({
    ...db,
    providerAccounts: accounts.map((a) =>
      a.id === id
        ? {
            ...a,
            simulatedIssue: issue,
            ...(issue === 'expired' ? { simulatedSignedIn: false } : {}),
            updatedAt: Date.now(),
          }
        : a,
    ),
  });
}

const PROVIDER_EFFORT_ALLOWLIST: Record<CliProviderId, readonly ReasoningEffort[]> = {
  codex: ['low', 'medium', 'high', 'xhigh'],
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  opencode: ['low', 'medium', 'high', 'xhigh', 'max'],
  antigravity: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
};

function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function validateOpencodeModelSyntax(model: string): void {
  if (hasControlChar(model) || model.length > 120) {
    throw new Error('Enter a valid OpenCode model name.');
  }
  const parts = model.split('#');
  if (parts.length > 2) {
    throw new Error("OpenCode model name cannot contain more than one '#' variant separator.");
  }
  if (parts.length === 2) {
    const [base, variant] = parts;
    if (!base || !variant || base.startsWith('-') || variant.startsWith('-')) {
      throw new Error(
        'OpenCode model variant must include both a base model and a valid variant name.',
      );
    }
  }
}

export function browserValidatePrimaryChoice(
  runtime: BrowserRuntime,
  accountId: string | null,
  modelId: string | null,
  reasoningEffort: ReasoningEffort | null = null,
  selectionMode: ModelSelectionMode = 'fixed',
): {
  selectionMode: ModelSelectionMode;
  providerId: CliProviderId | null;
  accountId: string | null;
  modelId: string | null;
  reasoningEffort: ReasoningEffort | null;
} {
  if (selectionMode === 'auto') {
    if (reasoningEffort !== null && reasoningEffort !== undefined) {
      throw new Error('Auto mode always uses Default effort. Pick a fixed account to customize effort.');
    }
    return {
      selectionMode: 'auto',
      providerId: null,
      accountId: null,
      modelId: null,
      reasoningEffort: null,
    };
  }
  const cleanModel = validateOptionalModel(modelId);
  const trimmedAccount = accountId?.trim() || null;
  if (!trimmedAccount) {
    if (reasoningEffort !== null && reasoningEffort !== undefined) {
      throw new Error(
        'Pin a specific AI account to customise effort. App default always uses Default effort.',
      );
    }
    return {
      selectionMode: 'fixed',
      providerId: null,
      accountId: null,
      modelId: cleanModel,
      reasoningEffort: null,
    };
  }

  const accounts = ensureAccounts(runtime);
  const acct = accounts.find((a) => a.id === trimmedAccount);
  if (!acct) throw new Error(`AI provider account '${accountId}' was not found.`);
  if (!acct.enabled) {
    throw new Error(
      `'${acct.name}' is disabled. Re-enable it in AI Providers before assigning it.`,
    );
  }
  const providerId = acct.providerId as CliProviderId;
  if (providerId === 'opencode' && cleanModel) {
    validateOpencodeModelSyntax(cleanModel);
  }
  const cleanEffort: ReasoningEffort | null = reasoningEffort ?? null;
  if (cleanEffort !== null) {
    const allowed = PROVIDER_EFFORT_ALLOWLIST[providerId] ?? [];
    if (!allowed.includes(cleanEffort)) {
      throw new Error(
        `Effort '${cleanEffort}' is not supported by ${PROVIDER_META[providerId]?.name ?? providerId}.`,
      );
    }
    if (providerId === 'opencode') {
      if (!cleanModel) {
        throw new Error('Choose a specific OpenCode model before setting an effort override.');
      }
      if (cleanModel.includes('#')) {
        throw new Error(
          'This OpenCode model already specifies an explicit variant. Keep Effort on Default or choose the base model.',
        );
      }
      if (cleanModel.length + 1 + cleanEffort.length > 120) {
        throw new Error('Composed OpenCode model and variant exceeds the 120-character limit.');
      }
      syncBrowserResetEpoch();
      const cached = browserOpencodeCapsByAccountId.get(acct.id);
      let verifiedVariants: Record<string, ReasoningEffort[]> | null = null;
      if (cached && cached.binaryOverride === (acct.binaryOverride ?? null)) {
        verifiedVariants = cached.variantsByBase;
      } else if (acct.simulatedModels || acct.simulatedModelVariants) {
        verifiedVariants = parseOpencodeModelsAndVariants(
          acct.simulatedModels ?? [],
          acct.simulatedModelVariants,
        ).modelVariants;
      }
      const allowedForModel =
        verifiedVariants && Object.prototype.hasOwnProperty.call(verifiedVariants, cleanModel)
          ? verifiedVariants[cleanModel]
          : undefined;
      if (!Array.isArray(allowedForModel) || !allowedForModel.includes(cleanEffort)) {
        throw new Error(
          `OpenCode effort '${cleanEffort}' is not verified for '${cleanModel}' on '${acct.name}'. Re-check the account in AI Providers or keep Effort on Default.`,
        );
      }
    }
  }
  return {
    selectionMode: 'fixed',
    providerId,
    accountId: acct.id,
    modelId: cleanModel,
    reasoningEffort: cleanEffort,
  };
}

export function browserSetMinionProviderAccount(
  runtime: BrowserRuntime,
  minionId: string,
  accountId: string | null,
  modelId: string | null,
  reasoningEffort: ReasoningEffort | null = null,
  selectionMode: ModelSelectionMode = 'fixed',
): Minion {
  const db = runtime.readBrowserDb();
  const existing = db.minions.find((m) => m.id === minionId);
  if (!existing) throw new Error('Minion was not found.');
  const validated = browserValidatePrimaryChoice(
    runtime,
    accountId,
    modelId,
    reasoningEffort,
    selectionMode,
  );

  const updated: Minion = {
    ...existing,
    modelSelectionMode: validated.selectionMode,
    providerId: validated.providerId,
    providerAccountId: validated.accountId,
    modelId: validated.modelId,
    reasoningEffort: validated.reasoningEffort,
    updatedAt: Date.now(),
  };
  let nextThreadsByMinion = db.threadsByMinionId;
  if (
    (existing.providerAccountId ?? null) !== validated.accountId ||
    (existing.modelSelectionMode ?? 'fixed') !== validated.selectionMode
  ) {
    const currentThreads = db.threadsByMinionId[minionId] ?? [];
    nextThreadsByMinion = {
      ...db.threadsByMinionId,
      [minionId]: currentThreads.map((t) => ({
        ...t,
        cliProvider: null,
        cliAccountId: null,
        cliSessionId: null,
      })),
    };
  }
  runtime.writeBrowserDbStrict({
    ...db,
    minions: db.minions.map((m) => (m.id === minionId ? updated : m)),
    threadsByMinionId: nextThreadsByMinion,
  });
  return updated;
}

export function browserSetMinionBackupProviderAccount(
  runtime: BrowserRuntime,
  minionId: string,
  backupAccountId: string | null,
  backupModelId: string | null,
): Minion {
  const db = runtime.readBrowserDb();
  const existing = db.minions.find((m) => m.id === minionId);
  if (!existing) throw new Error('Minion was not found.');
  let nextAccountId: string | null = null;
  let nextProviderId: CliProviderId | null = null;
  let cleanModel: string | null = null;

  if (backupAccountId?.trim()) {
    const accounts = ensureAccounts(runtime);
    const acct = accounts.find((a) => a.id === backupAccountId.trim());
    if (!acct) throw new Error(`AI provider account '${backupAccountId}' was not found.`);
    if (!acct.enabled) {
      throw new Error(
        `'${acct.name}' is disabled. Re-enable it in AI Providers before assigning it as a backup.`,
      );
    }
    nextAccountId = acct.id;
    nextProviderId = acct.providerId as CliProviderId;
    cleanModel = validateOptionalModel(backupModelId);
  }

  const updated: Minion = {
    ...existing,
    backupProviderId: nextProviderId,
    backupProviderAccountId: nextAccountId,
    backupModelId: cleanModel,
    updatedAt: Date.now(),
  };
  runtime.writeBrowserDbStrict({
    ...db,
    minions: db.minions.map((m) => (m.id === minionId ? updated : m)),
  });
  return updated;
}

export interface BrowserResolvedAccount {
  accountId: string;
  accountName: string;
  providerId: CliProviderId;
  modelId: string | null;
  status: ProviderAccountStatus;
}

export async function browserResolveAccountForMinion(
  runtime: BrowserRuntime,
  minion: Pick<Minion, 'providerAccountId' | 'providerId' | 'modelId'>,
  detectedDefault: string | null = null,
): Promise<BrowserResolvedAccount> {
  const statuses = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);

  const finalize = async (
    acct: ProviderAccountStatus,
    minionModelOverride: string | null,
  ): Promise<BrowserResolvedAccount> => {
    if (!acct.enabled) {
      throw new Error(
        `'${acct.name}' is disabled. Re-enable it or pick another account in AI Providers.`,
      );
    }
    if (!acct.ready) {
      throw new Error(
        `'${acct.name}' is not ready yet. Open AI Providers to finish signing in or repair it.`,
      );
    }
    let modelId = minionModelOverride?.trim() || acct.defaultModel?.trim() || null;
    if (!modelId && acct.profileKind === 'system') {
      const legacy = (await getSetting(`default_model:${acct.providerId}`))?.trim();
      if (legacy) modelId = legacy;
    }
    return {
      accountId: acct.id,
      accountName: acct.name,
      providerId: acct.providerId,
      modelId,
      status: acct,
    };
  };

  // 1. Explicit minion account assignment: NEVER fall back to an unintended provider if unavailable.
  const explicitAccountId = minion.providerAccountId?.trim() || null;
  if (explicitAccountId) {
    const acct = statuses.find((a) => a.id === explicitAccountId);
    if (!acct) {
      throw new Error(
        `Assigned AI account '${explicitAccountId}' is unavailable. Choose another account in Profile or AI Providers.`,
      );
    }
    return finalize(acct, minion.modelId);
  }

  // 2. Explicit legacy provider assignment on minion.
  if (minion.providerId) {
    const acct = statuses.find((a) => a.id === systemAccountId(minion.providerId!));
    if (!acct) {
      throw new Error('Assigned AI provider is unavailable. Open AI Providers to review setup.');
    }
    return finalize(acct, minion.modelId);
  }

  // 3. Saved default account or legacy default provider.
  const savedDefaultAcctId = (await getSetting('default_provider_account_id'))?.trim() || null;
  if (savedDefaultAcctId) {
    const acct = statuses.find((a) => a.id === savedDefaultAcctId);
    if (acct) return finalize(acct, minion.modelId);
  }
  const savedDefaultProv = (await getSetting('default_provider'))?.trim() || null;
  if (savedDefaultProv && PROVIDER_ORDER.includes(savedDefaultProv as CliProviderId)) {
    const acct = statuses.find((a) => a.id === systemAccountId(savedDefaultProv as CliProviderId));
    if (acct) return finalize(acct, minion.modelId);
  }

  // 4. Detected default hint (account id or provider id).
  const det = detectedDefault?.trim() || null;
  if (det) {
    const acct =
      statuses.find((a) => a.id === det) ??
      (PROVIDER_ORDER.includes(det as CliProviderId)
        ? statuses.find((a) => a.id === systemAccountId(det as CliProviderId))
        : undefined);
    if (acct) return finalize(acct, minion.modelId);
  }

  // 5. First enabled & ready account.
  const firstReady = statuses.find((a) => a.enabled && a.ready);
  if (firstReady) return finalize(firstReady, minion.modelId);

  throw new Error(
    'No AI provider is connected yet. Open AI Providers from Settings to finish setup.',
  );
}

export async function browserResolveArchitectAccount(
  runtime: BrowserRuntime,
  accountId?: string | null,
  providerId?: CliProviderId | null,
  detectedDefault?: string | null,
): Promise<BrowserResolvedAccount> {
  const statuses = await browserDetectProviderAccounts(runtime, LOCAL_COMPUTER_ID);

  const check = (acct: ProviderAccountStatus | undefined, explicit: boolean): BrowserResolvedAccount => {
    if (!acct) {
      throw new Error('Connect an AI tool or use the starter blueprint.');
    }
    if (!acct.enabled) {
      throw new Error(
        `'${acct.name}' is disabled. Re-enable it in AI Providers or use the starter blueprint.`,
      );
    }
    if (!acct.ready) {
      throw new Error(
        explicit
          ? `'${acct.name}' is not ready yet. Finish sign-in in AI Providers or use the starter blueprint.`
          : 'Connect an AI tool or use the starter blueprint.',
      );
    }
    return {
      accountId: acct.id,
      accountName: acct.name,
      providerId: acct.providerId,
      modelId: acct.defaultModel,
      status: acct,
    };
  };

  if (accountId?.trim()) {
    return check(statuses.find((a) => a.id === accountId.trim()), true);
  }
  if (providerId) {
    return check(statuses.find((a) => a.id === systemAccountId(providerId)), true);
  }
  const savedDefaultAcct = (await getSetting('default_provider_account_id'))?.trim() || null;
  if (savedDefaultAcct) {
    const acct = statuses.find((a) => a.id === savedDefaultAcct);
    if (acct) return check(acct, false);
  }
  const savedDefaultProv = (await getSetting('default_provider'))?.trim() || null;
  if (savedDefaultProv && PROVIDER_ORDER.includes(savedDefaultProv as CliProviderId)) {
    const acct = statuses.find((a) => a.id === systemAccountId(savedDefaultProv as CliProviderId));
    if (acct) return check(acct, false);
  }
  if (detectedDefault?.trim()) {
    const det = detectedDefault.trim();
    const acct =
      statuses.find((a) => a.id === det) ??
      (PROVIDER_ORDER.includes(det as CliProviderId)
        ? statuses.find((a) => a.id === systemAccountId(det as CliProviderId))
        : undefined);
    if (acct) return check(acct, false);
  }
  return check(statuses.find((a) => a.enabled && a.ready), false);
}
