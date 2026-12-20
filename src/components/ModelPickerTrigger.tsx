import {
  Component,
  Suspense,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ChevronDown, ChevronUp, Cpu, Wand2 } from 'lucide-react';
import type { BotChoice } from '../lib/api';
import { formatEffortLabel, formatModelDisplayName } from '../lib/modelChoices';
import {
  getLazyModelPickerPopover,
  resetLazyModelPickerPopover,
} from '../lib/modelPickerLoader';
import { useProvidersStore } from '../stores/providersStore';
import { Button, cn } from '../ui';

class PopoverErrorBoundary extends Component<
  { onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    resetLazyModelPickerPopover();
  }
  render() {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          className="fixed top-14 right-4 z-[70] rounded-xl border border-danger-border bg-surface p-3 text-xs text-fg-primary shadow-lg space-y-2"
        >
          <p>Could not load model picker.</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              resetLazyModelPickerPopover();
              this.setState({ failed: false });
              this.props.onRetry();
            }}
          >
            Retry
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface ModelPickerTriggerProps {
  value: BotChoice;
  mode: 'primary' | 'hire' | 'backup';
  minionId?: string | null;
  roleId?: string | null;
  disabled?: boolean;
  ariaLabel: string;
  compact?: boolean;
  className?: string;
  onApply: (choice: BotChoice) => Promise<void>;
  onManage: (accountId: string | null) => void;
  onProfile?: () => void;
}

export function ModelPickerTrigger({
  value,
  mode,
  minionId = null,
  roleId = null,
  disabled = false,
  ariaLabel,
  compact = false,
  className,
  onApply,
  onManage,
  onProfile,
}: ModelPickerTriggerProps) {
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  // Recreate the React.lazy wrapper on retry or reopen after an error so a rejected chunk import is never reused.
  const LazyModelPickerPopover = useMemo(
    () => (open ? getLazyModelPickerPopover(retryKey) : null),
    [open, retryKey],
  );

  const accounts = useProvidersStore((s) => s.accounts);
  const defaultAccountId = useProvidersStore((s) => s.defaultAccountId);
  const backupAccountId = useProvidersStore((s) => s.backupAccountId);
  const loaded = useProvidersStore((s) => s.loaded);

  const summary = useMemo(() => {
    if (!loaded && accounts.length === 0) {
      return { text: 'Checking…', attention: false, isAuto: false, title: 'Checking AI accounts…' };
    }
    if (mode !== 'backup' && value.selectionMode === 'auto') {
      const hasReadyAuto = accounts.some(
        (a) => a.enabled && a.ready && a.autoEligible !== false,
      );
      return {
        text: 'Auto',
        attention: !hasReadyAuto,
        isAuto: true,
        title: hasReadyAuto
          ? 'Auto — automatically selects the best eligible AI account and model'
          : 'Auto — allow at least one ready account in AI Providers',
      };
    }
    const pinnedAcct = value.accountId
      ? accounts.find((a) => a.id === value.accountId) ?? null
      : null;

    if (value.accountId && !pinnedAcct) {
      return {
        text: 'Account unavailable',
        attention: true,
        isAuto: false,
        title: 'Previously assigned account is unavailable',
      };
    }

    if (pinnedAcct) {
      const modelLabel = value.modelId
        ? formatModelDisplayName(value.modelId)
        : pinnedAcct.defaultModel
          ? formatModelDisplayName(pinnedAcct.defaultModel)
          : pinnedAcct.name;
      const effortPart =
        mode !== 'backup' && value.reasoningEffort
          ? ` · ${formatEffortLabel(value.reasoningEffort)}`
          : '';
      const display = compact
        ? `${modelLabel}${effortPart}`
        : `${pinnedAcct.name} · ${modelLabel}${effortPart}`;
      return {
        text: display,
        attention: !pinnedAcct.enabled || !pinnedAcct.ready,
        isAuto: false,
        title: `${pinnedAcct.name}${value.modelId ? ` · ${value.modelId}` : ''}${effortPart}`,
      };
    }

    const inheritedId = mode === 'backup' ? backupAccountId : defaultAccountId;
    const inherited = inheritedId ? accounts.find((a) => a.id === inheritedId) ?? null : null;
    if (mode === 'backup') {
      const text = inherited ? `App backup (${inherited.name})` : 'None (no automatic backup)';
      return {
        text,
        attention: Boolean(inherited && (!inherited.enabled || !inherited.ready)),
        isAuto: false,
        title: text,
      };
    }
    const text = inherited
      ? compact
        ? inherited.name
        : `App default (${inherited.name})`
      : 'App default';
    return {
      text,
      attention: !inherited || !inherited.enabled || !inherited.ready,
      isAuto: false,
      title: inherited ? `App default (${inherited.name})` : 'App default — set up in AI Providers',
    };
  }, [loaded, accounts, value, mode, compact, defaultAccountId, backupAccountId]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title={summary.title}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'inline-flex h-8 items-center justify-between gap-1.5 rounded-full border border-border-strong bg-surface px-2.5 text-xs text-fg-primary shadow-xs hover:bg-hover hover:border-fg-primary transition-colors duration-fast disabled:opacity-50 disabled:cursor-not-allowed',
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {summary.isAuto ? (
            <Wand2
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                summary.attention ? 'text-danger-ink' : 'text-fg-primary',
              )}
              aria-hidden="true"
            />
          ) : (
            <Cpu
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                summary.attention ? 'text-danger-ink' : 'text-fg-secondary',
              )}
              aria-hidden="true"
            />
          )}
          <span
            className={cn(
              'truncate font-mono text-xs',
              compact && 'hidden max-w-[168px] min-[1040px]:inline',
            )}
          >
            {summary.text}
          </span>
        </span>
        {open ? (
          <ChevronUp className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
        )}
      </button>

      {open && LazyModelPickerPopover ? (
        <PopoverErrorBoundary
          onRetry={() => {
            resetLazyModelPickerPopover();
            setRetryKey((k) => k + 1);
          }}
        >
          <Suspense
            fallback={
              <div
                role="status"
                className="fixed top-14 right-4 z-[70] rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs text-fg-secondary shadow-lg"
              >
                Loading model picker…
              </div>
            }
          >
            <LazyModelPickerPopover
              key={retryKey}
              id={popoverId}
              triggerRef={triggerRef}
              value={value}
              mode={mode}
              minionId={minionId}
              roleId={roleId}
              onApply={onApply}
              onClose={() => setOpen(false)}
              onManage={onManage}
              onProfile={onProfile}
            />
          </Suspense>
        </PopoverErrorBoundary>
      ) : null}
    </>
  );
}
