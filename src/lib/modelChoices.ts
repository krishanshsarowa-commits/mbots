import type { CliProviderId, ProviderAccountStatus, ReasoningEffort } from './api';

export const EFFORT_ORDER: readonly ReasoningEffort[] = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

export const PROVIDER_EFFORT_UPPER_BOUNDS: Record<CliProviderId, readonly ReasoningEffort[]> = {
  codex: ['low', 'medium', 'high', 'xhigh'],
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  opencode: ['low', 'medium', 'high', 'xhigh', 'max'],
  antigravity: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
};

export function formatEffortLabel(effort: ReasoningEffort | null | undefined): string {
  switch (effort) {
    case 'none':
      return 'None';
    case 'low':
      return 'Low';
    case 'medium':
      return 'Medium';
    case 'high':
      return 'High';
    case 'xhigh':
      return 'Extra High';
    case 'max':
      return 'Max';
    default:
      return 'Default';
  }
}

function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function validateOpencodeModelAndEffort(
  modelId: string | null | undefined,
  reasoningEffort: ReasoningEffort | null | undefined,
): { ok: true; composedModel: string | null } | { ok: false; error: string } {
  const trimmed = modelId?.trim() || null;
  if (trimmed) {
    if (hasControlChar(trimmed) || trimmed.length > 120 || trimmed.startsWith('-')) {
      return { ok: false, error: 'Enter a valid OpenCode model name.' };
    }
    const parts = trimmed.split('#');
    if (parts.length > 2) {
      return {
        ok: false,
        error: "OpenCode model name cannot contain more than one '#' variant separator.",
      };
    }
    if (parts.length === 2) {
      const [base, variant] = parts;
      if (!base || !variant || base.startsWith('-') || variant.startsWith('-')) {
        return {
          ok: false,
          error: 'OpenCode model variant must include both a base model and a valid variant name.',
        };
      }
      if (reasoningEffort) {
        return {
          ok: false,
          error:
            'This OpenCode model already specifies an explicit variant. Keep Effort on Default or pick the base model.',
        };
      }
      return { ok: true, composedModel: trimmed };
    }
  }

  if (reasoningEffort) {
    if (!trimmed) {
      return {
        ok: false,
        error: 'Choose a specific OpenCode model before setting an effort override.',
      };
    }
    if (!PROVIDER_EFFORT_UPPER_BOUNDS.opencode.includes(reasoningEffort)) {
      return {
        ok: false,
        error: `Effort '${reasoningEffort}' is not supported by OpenCode.`,
      };
    }
    const composed = `${trimmed}#${reasoningEffort}`;
    if (composed.length > 120) {
      return {
        ok: false,
        error: 'Composed OpenCode model and variant exceeds the 120-character limit.',
      };
    }
    return { ok: true, composedModel: composed };
  }

  return { ok: true, composedModel: trimmed };
}

export function supportedEfforts(
  account: ProviderAccountStatus | null | undefined,
  modelId: string | null | undefined,
): ReasoningEffort[] {
  if (!account || !account.enabled) {
    return [];
  }
  const trimmedModel = modelId?.trim() || null;
  if (account.providerId === 'opencode') {
    if (!trimmedModel || trimmedModel.includes('#')) {
      return [];
    }
    const map = account.modelVariants;
    const raw =
      map && Object.prototype.hasOwnProperty.call(map, trimmedModel)
        ? map[trimmedModel]
        : undefined;
    const verified = Array.isArray(raw) ? raw : [];
    const allowed = PROVIDER_EFFORT_UPPER_BOUNDS.opencode;
    return EFFORT_ORDER.filter((lvl) => allowed.includes(lvl) && verified.includes(lvl));
  }
  return [...(PROVIDER_EFFORT_UPPER_BOUNDS[account.providerId] ?? [])];
}

export interface EffortSupportState {
  supported: ReasoningEffort[];
  lockedByExplicitVariant: boolean;
  requiresPinnedAccount: boolean;
  requiresExplicitModel: boolean;
  staleSavedEffort: boolean;
  note: string | null;
}

export function getEffortSupportState(
  account: ProviderAccountStatus | null | undefined,
  modelId: string | null | undefined,
  savedEffort: ReasoningEffort | null | undefined,
): EffortSupportState {
  if (!account) {
    return {
      supported: [],
      lockedByExplicitVariant: false,
      requiresPinnedAccount: true,
      requiresExplicitModel: false,
      staleSavedEffort: Boolean(savedEffort),
      note: 'Pin a specific account to customise effort. App default uses Default.',
    };
  }
  if (!account.enabled) {
    return {
      supported: [],
      lockedByExplicitVariant: false,
      requiresPinnedAccount: false,
      requiresExplicitModel: false,
      staleSavedEffort: Boolean(savedEffort),
      note: 'Re-enable this account to customise effort.',
    };
  }
  const trimmedModel = modelId?.trim() || null;
  if (account.providerId === 'opencode') {
    if (trimmedModel && trimmedModel.includes('#')) {
      return {
        supported: [],
        lockedByExplicitVariant: true,
        requiresPinnedAccount: false,
        requiresExplicitModel: false,
        staleSavedEffort: Boolean(savedEffort),
        note: 'Model already includes an explicit variant (#variant). Effort stays on Default.',
      };
    }
    if (!trimmedModel) {
      return {
        supported: [],
        lockedByExplicitVariant: false,
        requiresPinnedAccount: false,
        requiresExplicitModel: true,
        staleSavedEffort: Boolean(savedEffort),
        note: 'Select a specific OpenCode model to check verified effort variants.',
      };
    }
    const supported = supportedEfforts(account, trimmedModel);
    const staleSavedEffort = Boolean(savedEffort && !supported.includes(savedEffort));
    if (supported.length === 0) {
      return {
        supported: [],
        lockedByExplicitVariant: false,
        requiresPinnedAccount: false,
        requiresExplicitModel: false,
        staleSavedEffort,
        note: staleSavedEffort
          ? `Saved effort (${formatEffortLabel(savedEffort)}) is no longer verified for this OpenCode model — Default only.`
          : 'Default only — no verified effort variants reported for this model.',
      };
    }
    return {
      supported,
      lockedByExplicitVariant: false,
      requiresPinnedAccount: false,
      requiresExplicitModel: false,
      staleSavedEffort,
      note: staleSavedEffort
        ? `Saved effort (${formatEffortLabel(savedEffort)}) is no longer verified — pick a supported level or Default.`
        : null,
    };
  }

  const supported = supportedEfforts(account, trimmedModel);
  const staleSavedEffort = Boolean(savedEffort && !supported.includes(savedEffort));
  return {
    supported,
    lockedByExplicitVariant: false,
    requiresPinnedAccount: false,
    requiresExplicitModel: false,
    staleSavedEffort,
    note: staleSavedEffort
      ? `Saved effort (${formatEffortLabel(savedEffort)}) is not supported by ${account.providerName}.`
      : null,
  };
}

export function formatModelDisplayName(modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed) return 'Account default';
  const slashIdx = trimmed.lastIndexOf('/');
  const leaf = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  return leaf || trimmed;
}

export function isVerifiedFreeModel(
  account: ProviderAccountStatus | null | undefined,
  modelId: string,
): boolean {
  if (!account?.verifiedFreeModels?.length) return false;
  const base = (modelId.split('#')[0] ?? '').trim();
  return Boolean(base && account.verifiedFreeModels.includes(base));
}
