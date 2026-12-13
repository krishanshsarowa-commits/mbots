import { memo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatApiError, type ActionApproval } from '../lib/api';
import { useAppsStore } from '../stores/appsStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, cn } from '../ui';
import { AppIcon } from './AppIcon';

export interface ActionApprovalCardProps {
  approval: ActionApproval;
}

function riskBadgeMeta(risk: ActionApproval['riskLevel']): {
  label: string;
  pillClass: string;
  borderClass: string;
} {
  switch (risk) {
    case 'money':
      return {
        label: 'Moves money',
        pillClass:
          'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200',
        borderClass:
          'border-rose-300 bg-rose-50/70 dark:border-rose-800/80 dark:bg-rose-950/30',
      };
    case 'send':
      return {
        label: 'Sends external message',
        pillClass:
          'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200',
        borderClass:
          'border-amber-300 bg-amber-50/70 dark:border-amber-800/80 dark:bg-amber-950/30',
      };
    default:
      return {
        label: 'Updates external app',
        pillClass:
          'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200',
        borderClass:
          'border-indigo-300 bg-indigo-50/70 dark:border-indigo-800/80 dark:bg-indigo-950/30',
      };
  }
}

export const ActionApprovalCard = memo(function ActionApprovalCard({
  approval,
}: ActionApprovalCardProps) {
  const decideApproval = useAppsStore((s) => s.decideApproval);
  const showToast = useToastStore((s) => s.showToast);

  const [busy, setBusy] = useState<'approve' | 'decline' | null>(null);
  const [declineNoteOpen, setDeclineNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);

  const declineButton = useRef<HTMLButtonElement>(null);
  const closeNote = () => {
    setDeclineNoteOpen(false);
    setNoteDraft('');
    requestAnimationFrame(() => declineButton.current?.focus());
  };
  const risk = riskBadgeMeta(approval.riskLevel);
  const isPending = approval.status === 'pending';
  const isRunning = approval.status === 'approved' || approval.status === 'running';
  const isDone = approval.status === 'completed';
  const isDeclined = approval.status === 'declined';

  // Some connectors send nested data or a long recipient list. Make
  // omissions visible before the owner can approve a shortened preview.
  const incomplete = isPending && approval.argumentsJson !== '{}' && (
    approval.summaryFields.some((field) => field.value.endsWith('…')) ||
    (() => {
      try {
        const values = Object.values(JSON.parse(approval.argumentsJson));
        return values.length > approval.summaryFields.length ||
          values.some((value) => value !== null && typeof value === 'object');
      } catch { return true; }
    })()
  );

  const cardSurface = isPending
    ? risk.borderClass
    : isDone
      ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-800/70 dark:bg-emerald-950/25'
      : 'border-border-subtle bg-subtle/60';

  const handleDecision = async (approved: boolean) => {
    if (busy) return;
    setBusy(approved ? 'approve' : 'decline');
    try {
      const result = await decideApproval(
        approval.id,
        approved,
        approved ? null : noteDraft.trim() || null,
      );
      setDeclineNoteOpen(false);
      setNoteDraft('');
      if (result.status === 'cancelled') showToast('This request was cancelled.');
      else if (result.status === 'error') showToast('Check the app before trying again.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      role="region"
      aria-label={`Approval request: ${approval.actionTitle} in ${approval.appName}`}
      data-approval-card={approval.id}
      data-approval-status={approval.status}
      className={cn(
        'my-2 min-w-0 [overflow-wrap:anywhere] rounded-xl border p-3 lg:p-3.5 shadow-xs space-y-2.5 transition-colors duration-fast',
        cardSurface,
      )}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Avatar
            characterId={approval.minionCharacterId}
            paletteId={approval.minionPaletteId}
            size="sm"
            name={approval.minionName}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-sm font-semibold text-fg-primary">{approval.actionTitle}</span>
              <span className="text-fg-secondary">· {approval.minionName}</span>
              <span className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-2xs font-medium text-fg-primary">
                <AppIcon iconKey={approval.appIconKey} className="h-3 w-3 text-accent" />
                {approval.appName}
              </span>
            </div>
          </div>
        </div>

        <span
          className={cn(
            'shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-semibold',
            risk.pillClass,
          )}
        >
          {approval.riskLevel === 'money' ? (
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{risk.label}</span>
        </span>
      </div>

      {/* Plain-English parameter summary */}
      {approval.summaryFields.length > 0 ? (
        <dl className="rounded-lg border border-border-subtle/80 bg-surface px-3 py-2.5 space-y-2 text-xs leading-relaxed">
          {approval.summaryFields.map((field, index) => (
            <div
              key={`${field.label}-${index}`}
              className="grid grid-cols-[72px_minmax(0,1fr)] lg:grid-cols-[88px_minmax(0,1fr)] gap-2 items-baseline"
            >
              <dt className="text-xs font-medium text-fg-secondary">
                {field.label}
              </dt>
              <dd dir="auto" className={cn('text-fg-primary break-words whitespace-pre-wrap', field.label === 'Amount' && 'font-bold text-sm tabular-nums')}>
                {field.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {/* Expandable raw details (kept folded by default) */}
      {approval.argumentsJson && approval.argumentsJson !== '{}' ? (
        <div>
          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            aria-expanded={detailsOpen}
            className="inline-flex items-center gap-1 text-xs text-fg-secondary hover:text-fg-primary focus-visible:ring-2 focus-visible:ring-accent"
          >
            {detailsOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            <span>{detailsOpen ? 'Hide details' : incomplete ? 'Review all details before approving' : 'View full details'}</span>
          </button>
          {detailsOpen ? (
            <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border-subtle bg-surface p-2 text-2xs text-fg-secondary">
              {approval.argumentsJson}
            </pre>
          ) : null}
        </div>
      ) : null}

      {/* Action footer */}
      {isPending ? (
        <div className="space-y-2 pt-0.5">
          {declineNoteOpen ? (
            <div className="flex flex-wrap items-center gap-2" onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                closeNote();
              }
            }}>
              <input
                autoFocus
                aria-label={'Optional note for ' + approval.minionName}
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                maxLength={240}
                placeholder={`Optional note for ${approval.minionName} (e.g., “Change amount to $400 first”)`}
                className="min-w-0 flex-1 h-8 rounded-md border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
              />
              <Button
                variant="danger"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleDecision(false)}
              >
                {busy === 'decline' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Confirm decline</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={closeNote}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-2xs text-fg-secondary">
                Waiting for your approval.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  ref={declineButton}
                  onClick={() => setDeclineNoteOpen(true)}
                >
                  <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-300" aria-hidden="true" />
                  <span>Decline</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy !== null || (incomplete && !detailsOpen)}
                  onClick={() => void handleDecision(true)}
                >
                  {busy === 'approve' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Approve & run</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : isRunning ? (
        <div className="flex items-center gap-2 text-xs font-medium text-accent">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Running {approval.actionTitle} in {approval.appName}…</span>
        </div>
      ) : isDone ? (
        <div className="flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <div className="min-w-0">
            <span className="font-semibold">Approved & completed</span>
            {approval.resultSummary ? (
              <span className="text-fg-secondary"> — {approval.resultSummary}</span>
            ) : null}
          </div>
        </div>
      ) : isDeclined ? (
        <div className="flex items-start gap-2 text-xs text-fg-secondary">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-300" aria-hidden="true" />
          <div className="min-w-0">
            <span className="font-semibold text-fg-primary">Declined</span>
            {approval.decisionNote ? (
              <span> — “{approval.decisionNote}”</span>
            ) : (
              <span> — Nothing was sent or changed.</span>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2 text-xs text-fg-secondary">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          <div className="min-w-0">
            <span className="font-semibold text-fg-primary">
              {approval.status === 'error' ? 'Action failed' : 'Cancelled'}
            </span>
            {approval.resultSummary ? (
              <span> — {approval.resultSummary}</span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
});
