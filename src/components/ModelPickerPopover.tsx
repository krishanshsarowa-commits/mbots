import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  Cpu,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  formatApiError,
  previewAutoModelSelection,
  type AutoCostPreference,
  type AutoSelectionPreview,
  type BotChoice,
  type CliProviderId,
  type ModelSelectionMode,
  type ProviderAccountStatus,
  type ReasoningEffort,
} from '../lib/api';
import {
  formatEffortLabel,
  formatModelDisplayName,
  getEffortSupportState,
  isVerifiedFreeModel,
  validateOpencodeModelAndEffort,
} from '../lib/modelChoices';
import { PROVIDER_LABELS, useProvidersStore } from '../stores/providersStore';
import { Button, DotText, cn, isTopOverlayLayer, registerOverlayLayer } from '../ui';

export interface ModelPickerPopoverProps {
  id: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  value: BotChoice;
  mode: 'primary' | 'hire' | 'backup';
  minionId?: string | null;
  roleId?: string | null;
  onApply: (choice: BotChoice) => Promise<void>;
  onClose: () => void;
  onManage: (accountId: string | null) => void;
  onProfile?: () => void;
}

function autoCostPreferenceLabel(pref: AutoCostPreference): string {
  switch (pref) {
    case 'save_cost':
      return 'Save cost';
    case 'best_quality':
      return 'Best quality';
    default:
      return 'Balanced';
  }
}

const POPOVER_MAX_WIDTH = 416;
const POPOVER_MAX_HEIGHT = 504;
const GUTTER = 12;

function ProviderMark({ providerId, className }: { providerId: CliProviderId | null; className?: string }) {
  switch (providerId) {
    case 'opencode':
      return (
        <svg viewBox="0 0 18 18" className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true">
          <rect x="3" y="3" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <rect x="7" y="7" width="4" height="4" fill="currentColor" />
        </svg>
      );
    case 'codex':
      return (
        <svg viewBox="0 0 18 18" className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true">
          <circle cx="9" cy="9" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M6.5 7.2 9 5.5l2.5 1.7v3.6L9 12.5l-2.5-1.7z" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'claude':
      return (
        <svg viewBox="0 0 18 18" className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true">
          <path d="M9 2.5v13M2.5 9h13M4.4 4.4l9.2 9.2M13.6 4.4l-9.2 9.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case 'antigravity':
      return (
        <svg viewBox="0 0 18 18" className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true">
          <path d="M4.2 14.5 9 3.5l4.8 11M6.2 10.8h5.6" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      return <Cpu className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
  }
}

function safeVersionSubtitle(account: ProviderAccountStatus | null, loading: boolean): string {
  if (!account) {
    return loading ? 'Checking installed CLI accounts…' : 'Follows your workspace default account';
  }
  if (!account.enabled) return 'Disabled — re-enable in AI Providers';
  if (account.state === 'needs_attention') return 'Needs repair in AI Providers';
  if (!account.installed) return 'Not installed on this computer';
  if (!account.ready) return 'Needs setup — sign in via AI Providers';
  const rawVer = account.version?.trim();
  if (rawVer && !/[\\/]/.test(rawVer) && rawVer.length <= 40) {
    const cliSuffix =
      account.providerId === 'opencode'
        ? 'OpenCode CLI'
        : account.providerId === 'codex'
          ? 'Codex CLI'
          : account.providerId === 'claude'
            ? 'Claude Code CLI'
            : 'Antigravity CLI';
    const cleanVer = rawVer.replace(/^(opencode|codex-cli|codex|claude|agy)\s*v?/i, '').trim() || rawVer;
    return `${cleanVer} (${cliSuffix})`;
  }
  return 'Version unknown';
}

function validateModelDraft(model: string): string | null {
  const trimmed = model.trim();
  if (!trimmed) return null;
  if (trimmed.length > 120) return 'Model name must be 120 characters or fewer.';
  if (trimmed.startsWith('-') || !/^[a-zA-Z0-9._:/@+#-]+$/.test(trimmed)) {
    return 'Enter a valid model name.';
  }
  return null;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ModelPickerPopover({
  id,
  triggerRef,
  value,
  mode,
  minionId = null,
  roleId = null,
  onApply,
  onClose,
  onManage,
  onProfile,
}: ModelPickerPopoverProps) {
  const layerId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const restoreFocusRef = useRef(true);

  const accounts = useProvidersStore((s) => s.accounts);
  const defaultAccountId = useProvidersStore((s) => s.defaultAccountId);
  const backupAccountId = useProvidersStore((s) => s.backupAccountId);
  const autoCostPreference = useProvidersStore((s) => s.autoCostPreference);
  const loading = useProvidersStore((s) => s.loading);

  const [draftSelectionMode, setDraftSelectionMode] = useState<ModelSelectionMode>(
    mode === 'backup' ? 'fixed' : (value.selectionMode ?? 'fixed'),
  );
  const [draftAccountId, setDraftAccountId] = useState<string | null>(
    mode !== 'backup' && value.selectionMode === 'auto' ? null : (value.accountId ?? null),
  );
  const [draftModelId, setDraftModelId] = useState<string | null>(
    mode !== 'backup' && value.selectionMode === 'auto' ? null : (value.modelId ?? null),
  );
  const [draftEffort, setDraftEffort] = useState<ReasoningEffort | null>(
    mode === 'backup' || value.selectionMode === 'auto' ? null : (value.reasoningEffort ?? null),
  );
  const [autoPreview, setAutoPreview] = useState<AutoSelectionPreview | null>(null);
  const [autoPreviewLoading, setAutoPreviewLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number }>(() => ({
    top: 64,
    left: 16,
    width: POPOVER_MAX_WIDTH,
    maxHeight: POPOVER_MAX_HEIGHT,
  }));

  const visibleAccounts = useMemo(
    () => accounts.filter((a) => a.enabled || a.id === draftAccountId || a.id === value.accountId),
    [accounts, draftAccountId, value.accountId],
  );

  const selectedAccount = useMemo(
    () => (draftAccountId ? accounts.find((a) => a.id === draftAccountId) ?? null : null),
    [accounts, draftAccountId],
  );

  const missingAssignedAccount = Boolean(draftAccountId && !selectedAccount);

  const inheritedAccount = useMemo(() => {
    const inheritedId = mode === 'backup' ? backupAccountId : defaultAccountId;
    return inheritedId ? accounts.find((a) => a.id === inheritedId) ?? null : null;
  }, [accounts, backupAccountId, defaultAccountId, mode]);

  const activeModels = useMemo(() => {
    const sourceAccount = selectedAccount ?? inheritedAccount;
    if (!sourceAccount) return [] as string[];
    const list = [...sourceAccount.models];
    if (selectedAccount && draftModelId && !list.includes(draftModelId)) {
      list.unshift(draftModelId);
    }
    return list;
  }, [selectedAccount, inheritedAccount, draftModelId]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return activeModels;
    return activeModels.filter((m) => {
      const display = formatModelDisplayName(m).toLowerCase();
      return m.toLowerCase().includes(q) || display.includes(q);
    });
  }, [activeModels, search]);

  const effortState = useMemo(
    () =>
      mode === 'backup'
        ? {
            supported: [] as ReasoningEffort[],
            lockedByExplicitVariant: false,
            requiresPinnedAccount: false,
            requiresExplicitModel: false,
            staleSavedEffort: false,
            note: 'Backup accounts always run on Default effort.',
          }
        : draftSelectionMode === 'auto'
          ? {
              supported: [] as ReasoningEffort[],
              lockedByExplicitVariant: false,
              requiresPinnedAccount: false,
              requiresExplicitModel: false,
              staleSavedEffort: false,
              note: 'Auto always uses Default effort. Choose a fixed account to customize effort.',
            }
          : getEffortSupportState(selectedAccount, draftModelId, draftEffort),
    [mode, draftSelectionMode, selectedAccount, draftModelId, draftEffort],
  );

  // Live preview of what Auto would pick right now (zero LLM calls).
  useEffect(() => {
    if (mode === 'backup' || draftSelectionMode !== 'auto') return;
    let active = true;
    setAutoPreviewLoading(true);
    void previewAutoModelSelection({
      minionId,
      roleId,
      turnKind: 'chat',
    })
      .then((res) => {
        if (active) setAutoPreview(res);
      })
      .catch(() => {
        if (active) setAutoPreview(null);
      })
      .finally(() => {
        if (active) setAutoPreviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, draftSelectionMode, minionId, roleId, accounts, autoCostPreference]);

  // Position anchored to trigger, clamping strictly within viewport with 12px gutters and flipping above if needed.
  const recomputePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const vw = window.innerWidth || 1100;
    const vh = window.innerHeight || 720;
    const width = Math.min(POPOVER_MAX_WIDTH, Math.max(280, vw - GUTTER * 2));
    if (!trigger) {
      setPos({
        top: GUTTER,
        left: Math.max(GUTTER, Math.round((vw - width) / 2)),
        width,
        maxHeight: Math.min(POPOVER_MAX_HEIGHT, vh - GUTTER * 2),
      });
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = vh - rect.bottom - GUTTER - 6;
    const spaceAbove = rect.top - GUTTER - 6;
    const desiredHeight = Math.min(POPOVER_MAX_HEIGHT, vh - GUTTER * 2);
    const placeAbove = spaceBelow < Math.min(340, desiredHeight) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(
      240,
      Math.min(desiredHeight, placeAbove ? spaceAbove : spaceBelow),
    );
    const top = placeAbove
      ? Math.max(GUTTER, rect.top - maxHeight - 6)
      : Math.min(vh - maxHeight - GUTTER, Math.max(GUTTER, rect.bottom + 6));
    let left = rect.right - width;
    if (left < GUTTER) left = rect.left;
    left = Math.max(GUTTER, Math.min(left, vw - width - GUTTER));
    setPos({ top: Math.round(top), left: Math.round(left), width, maxHeight: Math.round(maxHeight) });
  }, [triggerRef]);

  useLayoutEffect(() => {
    recomputePosition();
    const onResize = () => recomputePosition();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [recomputePosition]);

  // Register on shared overlay stack so Escape closes ONLY this popover before any parent modal,
  // trap Tab cleanly inside the popover, and restore focus to trigger on close.
  useEffect(() => {
    const unregister = registerOverlayLayer(layerId);
    const triggerEl = triggerRef.current;
    if (searchRef.current) {
      searchRef.current.focus();
    } else {
      dialogRef.current?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopOverlayLayer(layerId)) return;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab') {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getAttribute('aria-hidden') !== 'true',
        );
        if (focusables.length === 0) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !dialog.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialog.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    const onMouseDown = (event: MouseEvent) => {
      if (!isTopOverlayLayer(layerId)) return;
      const target = event.target as Node | null;
      if (!target) return;
      if (dialogRef.current?.contains(target)) return;
      if (triggerEl?.contains(target)) return;
      onCloseRef.current();
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onMouseDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousedown', onMouseDown, true);
      unregister();
      if (restoreFocusRef.current && triggerEl && document.contains(triggerEl)) {
        triggerEl.focus();
      }
    };
  }, [layerId, triggerRef]);

  const handleSelectAuto = () => {
    setErrorText(null);
    setCustomOpen(false);
    setCustomInput('');
    setDraftSelectionMode('auto');
    setDraftAccountId(null);
    setDraftModelId(null);
    setDraftEffort(null);
  };

  const handleSelectAccount = (nextAccountId: string | null) => {
    setErrorText(null);
    setCustomOpen(false);
    setCustomInput('');
    const wasAuto = draftSelectionMode === 'auto';
    setDraftSelectionMode('fixed');
    if (!wasAuto && nextAccountId === draftAccountId) return;
    setDraftAccountId(nextAccountId);
    // Changing account clears previous model and effort overrides.
    setDraftModelId(null);
    setDraftEffort(null);
  };

  const handleSelectModel = (nextModel: string | null) => {
    setErrorText(null);
    if (nextModel === draftModelId) return;
    setDraftModelId(nextModel);
    // Reset effort when changing model so stale/unsupported effort never carries across models.
    setDraftEffort(null);
  };

  const handleConfirmCustomModel = () => {
    const trimmed = customInput.trim();
    if (!trimmed) {
      setCustomOpen(false);
      return;
    }
    const err = validateModelDraft(trimmed);
    if (err) {
      setErrorText(err);
      return;
    }
    if (selectedAccount?.providerId === 'opencode') {
      const ocCheck = validateOpencodeModelAndEffort(trimmed, null);
      if (!ocCheck.ok) {
        setErrorText(ocCheck.error);
        return;
      }
    }
    setErrorText(null);
    setDraftModelId(trimmed);
    setDraftEffort(null);
    setCustomOpen(false);
    setCustomInput('');
  };

  const handleRadioGroupKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const radios = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([disabled])'),
    );
    if (radios.length === 0) return;
    const idx = radios.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      radios[(idx + 1 + radios.length) % radios.length]?.focus();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      radios[(idx - 1 + radios.length) % radios.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      radios[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      radios[radios.length - 1]?.focus();
    }
  };

  const canApply = useMemo(() => {
    if (saving) return false;
    if (draftSelectionMode === 'auto') return true;
    if (missingAssignedAccount) return false;
    if (selectedAccount && !selectedAccount.enabled) return false;
    if (draftEffort && effortState.staleSavedEffort) return false;
    return true;
  }, [saving, draftSelectionMode, missingAssignedAccount, selectedAccount, draftEffort, effortState.staleSavedEffort]);

  const handleApply = async () => {
    if (!canApply) return;
    if (draftSelectionMode === 'auto' && mode !== 'backup') {
      setSaving(true);
      setErrorText(null);
      try {
        await onApply({
          selectionMode: 'auto',
          accountId: null,
          modelId: null,
          reasoningEffort: null,
        });
        onClose();
      } catch (err) {
        setErrorText(formatApiError(err));
      } finally {
        setSaving(false);
      }
      return;
    }
    if (selectedAccount?.providerId === 'opencode') {
      const check = validateOpencodeModelAndEffort(draftModelId, mode === 'backup' ? null : draftEffort);
      if (!check.ok) {
        setErrorText(check.error);
        return;
      }
    }
    setSaving(true);
    setErrorText(null);
    try {
      await onApply({
        selectionMode: 'fixed',
        accountId: draftAccountId,
        modelId: draftAccountId ? draftModelId : null,
        reasoningEffort: mode === 'backup' || !draftAccountId ? null : draftEffort,
      });
      onClose();
    } catch (err) {
      setErrorText(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const defaultOptionLabel =
    mode === 'backup'
      ? inheritedAccount
        ? `App backup (${inheritedAccount.name})`
        : 'App backup (None)'
      : inheritedAccount
        ? `App default (${inheritedAccount.name})`
        : 'App default';

  const headerTitle =
    draftSelectionMode === 'auto' && mode !== 'backup'
      ? 'AUTO'
      : selectedAccount
        ? PROVIDER_LABELS[selectedAccount.providerId]
        : mode === 'backup'
          ? 'APP BACKUP'
          : 'APP DEFAULT';

  const dialogLabel =
    mode === 'backup'
      ? 'Choose backup AI account and model'
      : 'Choose AI account, model, and effort';

  const content = (
    <div
      id={id}
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={dialogLabel}
      tabIndex={-1}
      style={{
        position: 'fixed',
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        width: `${pos.width}px`,
        maxHeight: `${pos.maxHeight}px`,
      }}
      className="z-[70] flex overflow-hidden rounded-xl border border-border-strong bg-surface text-fg-primary shadow-lg focus:outline-none"
    >
      {/* Left account/provider icon rail */}
      <div
        role="region"
        aria-label="AI accounts"
        onKeyDown={(e) => {
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
          const btns = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
          );
          if (btns.length === 0) return;
          const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
          if (idx === -1) return;
          e.preventDefault();
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? btns.length - 1
                : e.key === 'ArrowDown'
                  ? (idx + 1) % btns.length
                  : (idx - 1 + btns.length) % btns.length;
          btns[next]?.focus();
        }}
        className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-border-subtle bg-surface-2 py-2.5 px-1.5"
      >
        <div className="flex w-full flex-col items-center gap-1.5 overflow-y-auto mbots-scroll">
          {mode !== 'backup' ? (
            <button
              type="button"
              title="Auto — pick the best eligible model automatically"
              aria-label="Auto"
              aria-pressed={draftSelectionMode === 'auto'}
              onClick={handleSelectAuto}
              className={cn(
                'relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors duration-fast',
                draftSelectionMode === 'auto'
                  ? 'border-accent bg-accent text-accent-fg shadow-xs'
                  : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
              )}
            >
              <Wand2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            title={defaultOptionLabel}
            aria-label={defaultOptionLabel}
            aria-pressed={draftSelectionMode === 'fixed' && draftAccountId === null}
            onClick={() => handleSelectAccount(null)}
            className={cn(
              'relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors duration-fast',
              draftSelectionMode === 'fixed' && draftAccountId === null
                ? 'border-accent bg-accent text-accent-fg shadow-xs'
                : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </button>

          {visibleAccounts.map((acct) => {
            const active = draftSelectionMode === 'fixed' && draftAccountId === acct.id;
            const attention = !acct.enabled || !acct.ready;
            return (
              <button
                key={acct.id}
                type="button"
                title={acct.name}
                aria-label={acct.name}
                aria-pressed={active}
                onClick={() => handleSelectAccount(acct.id)}
                className={cn(
                  'relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors duration-fast',
                  active
                    ? 'border-accent bg-accent text-accent-fg shadow-xs'
                    : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <ProviderMark providerId={acct.providerId} />
                {attention ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--action-red)]"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          title="Manage AI accounts…"
          aria-label="Manage AI accounts"
          onClick={() => {
            restoreFocusRef.current = false;
            onClose();
            onManage(draftAccountId);
          }}
          className="mt-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle text-fg-secondary hover:border-border-strong hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Right pane: provider header, search, scrolling radio model list, pinned effort & apply bar */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-3.5 pt-3 pb-2.5 border-b border-border-subtle">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-fg-primary">
                <DotText text={headerTitle} label={headerTitle} height={15} />
              </div>
              <p className="mt-1 truncate font-mono text-2xs text-fg-secondary">
                {draftSelectionMode === 'auto' && mode !== 'backup'
                  ? `Automatic selection · ${autoCostPreferenceLabel(autoPreview?.costPreference ?? autoCostPreference)} cost`
                  : selectedAccount
                    ? `${selectedAccount.name} · ${safeVersionSubtitle(selectedAccount, loading)}`
                    : missingAssignedAccount
                      ? 'Assigned account unavailable — pick another account'
                      : defaultOptionLabel}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close model picker"
              onClick={onClose}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Search models — always mounted so initial keyboard focus lands here predictably */}
          <div className="relative mt-2.5">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
            />
            <input
              ref={searchRef}
              type="search"
              aria-label="Search models"
              placeholder="Search models"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              className="h-8 w-full rounded-lg border border-border-subtle bg-canvas pl-8 pr-7 font-mono text-xs text-fg-primary placeholder:text-fg-muted focus:border-border-focus focus:outline-none"
            />
            {search ? (
              <button
                type="button"
                aria-label="Clear model search"
                onClick={() => {
                  setSearch('');
                  searchRef.current?.focus();
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-muted hover:text-fg-primary"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Scrollable model list, Auto summary, or App default summary */}
        <div className="min-h-0 flex-1 overflow-y-auto mbots-scroll px-3 py-2.5">
          {draftSelectionMode === 'auto' && mode !== 'backup' ? (
            <div className="space-y-2">
              <div className="rounded-lg border border-border-subtle bg-surface-2 p-2.5 text-xs text-fg-secondary space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-fg-primary">Automatic selection (Auto)</p>
                  <span className="rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                    {autoCostPreferenceLabel(autoPreview?.costPreference ?? autoCostPreference)}
                  </span>
                </div>
                <p className="text-2xs leading-snug">
                  Picks the best ready account and model by task tier, known limits, and cost preference.
                </p>

                {autoPreviewLoading ? (
                  <p className="font-mono text-2xs text-fg-muted">Checking eligible accounts…</p>
                ) : autoPreview ? (
                  <div
                    role="status"
                    className={cn(
                      'rounded-md border px-2.5 py-1.5 text-2xs space-y-0.5',
                      autoPreview.available
                        ? 'border-border-subtle bg-surface text-fg-primary'
                        : 'border-danger-border bg-danger-subtle text-danger-ink',
                    )}
                  >
                    {autoPreview.available ? (
                      <p className="font-mono font-medium">
                        Current pick:{' '}
                        <span>
                          {autoPreview.accountName}
                          {autoPreview.modelId
                            ? ` · ${formatModelDisplayName(autoPreview.modelId)}`
                            : ''}
                        </span>
                      </p>
                    ) : (
                      <p className="font-semibold">No Auto-eligible account is ready right now</p>
                    )}
                    <p className={cn(autoPreview.available ? 'text-fg-secondary' : 'text-danger-ink')}>
                      {autoPreview.selectionReason}
                    </p>
                    {autoPreview.knowledgeIsolationRequired ? (
                      <p className="pt-0.5 font-mono text-[10px] text-fg-muted">
                        Protected knowledge active · isolated providers only
                        {autoPreview.skippedUnisolatedCount
                          ? ` (${autoPreview.skippedUnisolatedCount} blocked)`
                          : ''}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <p className="text-2xs text-fg-muted leading-snug">
                  Safe fallback before side effects; stops for review once an external action starts.
                </p>

                <button
                  type="button"
                  onClick={() => {
                    restoreFocusRef.current = false;
                    onClose();
                    onManage(null);
                  }}
                  className="text-2xs font-medium text-fg-primary underline underline-offset-2 hover:opacity-80"
                >
                  Adjust Auto settings in AI Providers…
                </button>
              </div>
            </div>
          ) : !selectedAccount ? (
            <div className="space-y-2.5">
              <div className="rounded-lg border border-border-subtle bg-surface-2 p-3 text-xs text-fg-secondary space-y-1.5">
                <p className="font-semibold text-fg-primary">{defaultOptionLabel}</p>
                <p>
                  {mode === 'backup'
                    ? 'Uses the workspace backup account from AI Providers for scheduled failovers.'
                    : 'Follows your workspace default account and uses Default effort. Choose a specific account on the left rail to pin a model or effort level.'}
                </p>
                {missingAssignedAccount ? (
                  <p role="alert" className="text-danger-ink font-medium">
                    The previously assigned account was removed. Select App default or another account, then Apply.
                  </p>
                ) : null}
              </div>

              {search.trim() && inheritedAccount ? (
                <div className="space-y-1.5">
                  <div className="px-1 text-2xs font-mono text-fg-muted">
                    Models in {inheritedAccount.name} (selecting pins this account)
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Models"
                    onKeyDown={handleRadioGroupKeyDown}
                    className="space-y-1"
                  >
                    {filteredModels.map((modelId) => {
                      const free = isVerifiedFreeModel(inheritedAccount, modelId);
                      return (
                        <button
                          key={modelId}
                          type="button"
                          role="radio"
                          aria-checked={false}
                          onClick={() => {
                            setErrorText(null);
                            setDraftAccountId(inheritedAccount.id);
                            setDraftModelId(modelId);
                            setDraftEffort(null);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-fg-primary hover:bg-hover transition-colors duration-fast"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-border-strong"
                            />
                            <span className="truncate font-mono" title={modelId}>
                              {modelId}
                            </span>
                          </span>
                          {free ? (
                            <span className="rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                              FREE
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                    {filteredModels.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-border-subtle px-3 py-3 text-center text-xs text-fg-muted space-y-2">
                        <p>No discovered models match “{search.trim()}”.</p>
                        <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                          Clear search
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-1.5">
              {!selectedAccount.enabled || !selectedAccount.ready ? (
                <div
                  role="status"
                  className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-subtle px-2.5 py-2 text-2xs text-danger-ink"
                >
                  <span className="min-w-0">
                    {!selectedAccount.enabled
                      ? 'This account is disabled.'
                      : selectedAccount.state === 'needs_attention'
                        ? 'This account needs repair before sending.'
                        : 'Sign in to finish setting up this account.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      restoreFocusRef.current = false;
                      onClose();
                      onManage(selectedAccount.id);
                    }}
                    className="shrink-0 font-semibold underline underline-offset-2"
                  >
                    Repair
                  </button>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2 px-1 text-2xs font-mono text-fg-muted">
                <span className="truncate">{selectedAccount.name}</span>
                <span className="flex items-center gap-2 shrink-0">
                  <span
                    title={
                      (selectedAccount.supportsKnowledgeIsolation ??
                      (selectedAccount.providerId === 'claude' ||
                        selectedAccount.providerId === 'opencode'))
                        ? 'Supports verified isolated mode when restricted Library files exist'
                        : 'Local CLI can read files directly — blocked when restricted Library files exist'
                    }
                    className="rounded-full border border-border-subtle bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-secondary"
                  >
                    {(selectedAccount.supportsKnowledgeIsolation ??
                    (selectedAccount.providerId === 'claude' ||
                      selectedAccount.providerId === 'opencode'))
                      ? 'Isolated'
                      : 'Direct access'}
                  </span>
                  {draftModelId ? (
                    <button
                      type="button"
                      onClick={() => handleSelectModel(null)}
                      className="text-fg-secondary hover:text-fg-primary underline underline-offset-2"
                    >
                      Reset model
                    </button>
                  ) : null}
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="Models"
                onKeyDown={handleRadioGroupKeyDown}
                className="space-y-1"
              >
                {!search.trim() ? (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={draftModelId === null}
                    onClick={() => handleSelectModel(null)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors duration-fast',
                      draftModelId === null
                        ? 'bg-accent text-accent-fg font-semibold shadow-xs'
                        : 'text-fg-primary hover:bg-hover',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                          draftModelId === null
                            ? 'border-[var(--action-red)] bg-[var(--action-red)] text-white'
                            : 'border-border-strong',
                        )}
                      >
                        {draftModelId === null ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                      </span>
                      <span className="truncate font-mono">
                        {selectedAccount.defaultModel
                          ? `Account default (${formatModelDisplayName(selectedAccount.defaultModel)})`
                          : 'Account default'}
                      </span>
                    </span>
                  </button>
                ) : null}

                {filteredModels.map((modelId) => {
                  const selected = draftModelId === modelId;
                  const free = isVerifiedFreeModel(selectedAccount, modelId);
                  const isCustom = !selectedAccount.models.includes(modelId);
                  return (
                    <button
                      key={modelId}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleSelectModel(modelId)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors duration-fast',
                        selected
                          ? 'bg-accent text-accent-fg font-semibold shadow-xs'
                          : 'text-fg-primary hover:bg-hover',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            selected
                              ? 'border-[var(--action-red)] bg-[var(--action-red)] text-white'
                              : 'border-border-strong',
                          )}
                        >
                          {selected ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                        </span>
                        <span className="truncate font-mono" title={modelId}>
                          {modelId}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {isCustom ? (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider',
                              selected
                                ? 'bg-accent-fg/15 text-accent-fg'
                                : 'border border-border-subtle bg-surface-2 text-fg-muted',
                            )}
                          >
                            Saved
                          </span>
                        ) : null}
                        {free ? (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider',
                              selected
                                ? 'bg-accent-fg/15 text-accent-fg'
                                : 'border border-border-subtle bg-surface-2 text-fg-secondary',
                            )}
                          >
                            FREE
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}

                {filteredModels.length === 0 && search.trim() ? (
                  <div className="rounded-lg border border-dashed border-border-subtle px-3 py-3 text-center text-xs text-fg-muted space-y-2">
                    <p>No discovered models match “{search.trim()}”.</p>
                    <div className="flex items-center justify-center gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                        Clear search
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCustomInput(search.trim());
                          setCustomOpen(true);
                        }}
                      >
                        Use “{search.trim()}”
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Manual custom model ID entry */}
              <div className="pt-2">
                {customOpen ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      aria-label="Custom model ID"
                      placeholder="e.g. gpt-5 or provider/model"
                      value={customInput}
                      maxLength={120}
                      onChange={(e) => setCustomInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                          e.preventDefault();
                          e.stopPropagation();
                          handleConfirmCustomModel();
                        }
                      }}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-border-strong bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-border-focus focus:outline-none"
                    />
                    <Button variant="secondary" size="sm" onClick={handleConfirmCustomModel}>
                      Set
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInput(draftModelId ?? '');
                      setCustomOpen(true);
                    }}
                    className="px-1 text-2xs font-medium text-fg-secondary hover:text-fg-primary underline underline-offset-2"
                  >
                    Enter custom model ID…
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Pinned Effort footer (primary & hire modes) */}
        {mode !== 'backup' ? (
          <div className="shrink-0 border-t border-border-subtle bg-surface-2/80 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-medium text-fg-secondary">Effort</span>
              <span className="font-mono text-2xs text-fg-muted">
                {formatEffortLabel(draftEffort)}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="Reasoning effort"
              onKeyDown={handleRadioGroupKeyDown}
              className="flex flex-wrap items-center gap-1"
            >
              <button
                type="button"
                role="radio"
                aria-checked={draftEffort === null}
                onClick={() => {
                  setErrorText(null);
                  setDraftEffort(null);
                }}
                className={cn(
                  'rounded-full border px-2.5 py-1 font-mono text-2xs font-medium transition-colors duration-fast',
                  draftEffort === null
                    ? 'border-accent bg-accent text-accent-fg'
                    : 'border-border-subtle bg-surface text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                )}
              >
                Default
              </button>
              {effortState.supported.map((lvl) => {
                const active = draftEffort === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setErrorText(null);
                      setDraftEffort(lvl);
                    }}
                    className={cn(
                      'rounded-full border px-2.5 py-1 font-mono text-2xs font-medium transition-colors duration-fast',
                      active
                        ? 'border-accent bg-accent text-accent-fg'
                        : 'border-border-subtle bg-surface text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                    )}
                  >
                    {formatEffortLabel(lvl)}
                  </button>
                );
              })}
            </div>
            {effortState.note ? (
              <p
                className={cn(
                  'text-2xs leading-snug',
                  effortState.staleSavedEffort ? 'text-danger-ink font-medium' : 'text-fg-muted',
                )}
              >
                {effortState.note}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Error & Action bar */}
        <div className="shrink-0 border-t border-border-subtle bg-surface px-3.5 py-2.5 space-y-2">
          {errorText ? (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-lg border border-danger-border bg-danger-subtle px-2.5 py-1.5 text-2xs text-danger-ink"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{errorText}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2">
            {onProfile ? (
              <button
                type="button"
                onClick={() => {
                  restoreFocusRef.current = false;
                  onClose();
                  onProfile();
                }}
                className="inline-flex items-center gap-1 text-2xs font-medium text-fg-secondary hover:text-fg-primary"
              >
                <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                <span>Model and scheduled backup…</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  restoreFocusRef.current = false;
                  onClose();
                  onManage(draftAccountId);
                }}
                className="inline-flex items-center gap-1 text-2xs font-medium text-fg-secondary hover:text-fg-primary"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Manage AI accounts…</span>
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleApply()}
                disabled={!canApply}
              >
                {saving ? 'Saving…' : 'Apply'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
