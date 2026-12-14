import { memo, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatApiError, type ActionApproval } from '../lib/api';
import type { BotExpression } from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, cn } from '../ui';
import { AppIcon } from './AppIcon';
import { DismissBotAlert } from './DismissBotAlert';

export interface ActionApprovalCardProps {
  approval: ActionApproval;
  /** Optional handler (e.g. from Briefing) to jump to the exact originating chat. */
  onReviewInChat?: (approval: ActionApproval) => void;
  /** True while verifying/opening the originating conversation. */
  reviewBusy?: boolean;
  /** Inline explanation shown if the originating conversation is unavailable. */
  unavailableMessage?: string | null;
}

function riskBadgeMeta(
  risk: ActionApproval['riskLevel'],
  isPending: boolean,
): {
  label: string;
  pillClass: string;
} {
  switch (risk) {
    case 'money':
      return {
        label: 'Moves money',
        pillClass: isPending
          ? 'border border-danger-border bg-danger-subtle text-danger-ink'
          : 'border border-border-subtle bg-subtle text-fg-secondary',
      };
    case 'send':
      return {
        label: 'Sends external message',
        pillClass: isPending
          ? 'border border-danger-border bg-danger-subtle text-danger-ink'
          : 'border border-border-subtle bg-subtle text-fg-secondary',
      };
    default:
      return {
        label: 'Updates external app',
        pillClass: 'border border-border-strong bg-subtle text-fg-primary',
      };
  }
}

export const ActionApprovalCard = memo(function ActionApprovalCard({
  approval,
  onReviewInChat,
  reviewBusy = false,
  unavailableMessage = null,
}: ActionApprovalCardProps) {
  const decideApproval = useAppsStore((s) => s.decideApproval);
  const showToast = useToastStore((s) => s.showToast);

  const [busy, setBusy] = useState<'approve' | 'decline' | null>(null);
  const [declineNoteOpen, setDeclineNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const cardHadFocusRef = useRef(false);
  const prevStatusRef = useRef(approval.status);

  const isPending = approval.status === 'pending';
  const isRunning = approval.status === 'approved' || approval.status === 'running';
  const isDone = approval.status === 'completed';
  const isDeclined = approval.status === 'declined';
  const cardExpression: BotExpression = isPending
    ? 'waiting'
    : isRunning
      ? 'working'
      : approval.status === 'error'
        ? 'error'
        : 'idle';

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = approval.status;
    if (prev === 'pending' && approval.status !== 'pending') {
      const focusWasInside =
        cardHadFocusRef.current ||
        Boolean(cardRef.current && cardRef.current.contains(document.activeElement));
      setDeclineNoteOpen(false);
      setNoteDraft('');
      if (focusWasInside) {
        requestAnimationFrame(() => {
          if (reviewButtonRef.current) reviewButtonRef.current.focus();
          else outcomeRef.current?.focus();
        });
      }
    }
  }, [approval.status]);

  const closeNote = () => {
    setDeclineNoteOpen(false);
    setNoteDraft('');
    requestAnimationFrame(() => declineButton.current?.focus());
  };

  const risk = riskBadgeMeta(approval.riskLevel, isPending);

  // Some connectors send nested data or a long recipient list. Make
  // omissions visible before the owner can approve a shortened preview.
  const incomplete =
    isPending &&
    approval.argumentsJson !== '{}' &&
    (approval.summaryFields.some((field) => field.value.endsWith('…')) ||
      (() => {
        try {
          const values = Object.values(JSON.parse(approval.argumentsJson));
          return (
            values.length > approval.summaryFields.length ||
            values.some((value) => value !== null && typeof value === 'object')
          );
        } catch {
          return true;
        }
      })());

  const cardBorder = isPending
    ? 'border-danger-border'
    : 'border-border-strong';

  const handleDecision = async (approved: boolean) => {
    if (!isPending || submittingRef.current || busy !== null) return;
    cardHadFocusRef.current = true;
    submittingRef.current = true;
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
      submittingRef.current = false;
      setBusy(null);
    }
  };

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label={`Approval request: ${approval.actionTitle} in ${approval.appName}`}
      data-approval-card={approval.id}
      data-approval-status={approval.status}
      onFocusCapture={() => {
        cardHadFocusRef.current = true;
      }}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && cardRef.current && !cardRef.current.contains(next)) {
          cardHadFocusRef.current = false;
        }
      }}
      className={cn(
        'approval-card my-2 min-w-0 flex flex-col overflow-hidden [overflow-wrap:anywhere] rounded-lg border bg-surface shadow-xs transition-colors duration-fast',
        cardBorder,
      )}
    >
      {/* Header row with subtle Nothing OS dot grid */}
      <div className="mbots-dot-grid flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-t-lg border-b border-border-subtle px-3.5 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar
            characterId={approval.minionCharacterId}
            paletteId={approval.minionPaletteId}
            expression={cardExpression}
            staticFace={cardExpression !== 'working'}
            size="sm"
            name={approval.minionName}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-sm font-semibold text-fg-primary">{approval.actionTitle}</span>
              <span className="text-fg-secondary">· {approval.minionName}</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-2xs font-medium text-fg-primary">
                <AppIcon iconKey={approval.appIconKey} className="h-3 w-3 text-fg-primary" />
                {approval.appName}
              </span>
            </div>
          </div>
        </div>

        <span
          className={cn(
            'shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-2xs font-semibold',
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

      {/* Body content */}
      <div
        role="region"
        aria-label={`Details for ${approval.actionTitle} by ${approval.minionName}`}
        tabIndex={0}
        className="min-h-0 overflow-y-auto mbots-scroll px-3.5 py-3 space-y-2.5 focus-visible:-outline-offset-2"
      >
        {/* Plain-English parameter summary */}
        {approval.summaryFields.length > 0 ? (
          <dl className="rounded-md border border-border-subtle bg-surface-2 px-3 py-2.5 space-y-2 text-xs leading-relaxed">
            {approval.summaryFields.map((field, index) => (
              <div
                key={`${field.label}-${index}`}
                className="grid grid-cols-[72px_minmax(0,1fr)] lg:grid-cols-[88px_minmax(0,1fr)] gap-2 items-baseline"
              >
                <dt className="text-xs font-medium text-fg-secondary">{field.label}</dt>
                <dd
                  dir="auto"
                  className={cn(
                    'text-fg-primary break-words whitespace-pre-wrap',
                    field.label === 'Amount' && 'font-bold text-sm tabular-nums',
                  )}
                >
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
              className="inline-flex items-center gap-1 rounded-sm px-1 py-0.5 text-xs font-medium text-fg-secondary hover:text-fg-primary"
            >
              {detailsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {detailsOpen
                  ? 'Hide details'
                  : incomplete
                    ? 'Review all details before approving'
                    : 'View full details'}
              </span>
            </button>
            {detailsOpen ? (
              <pre className="mt-1.5 whitespace-pre-wrap break-all rounded-md border border-border-subtle bg-canvas p-2.5 font-mono text-2xs text-fg-secondary">
                {approval.argumentsJson}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Sticky action & outcome footer — stays reachable while scrolling long cards */}
      <div
        data-approval-sticky-footer="true"
        className="shrink-0 rounded-b-lg border-t border-border-subtle bg-surface px-3.5 py-2.5 space-y-2"
      >
        {isPending ? (
          declineNoteOpen ? (
            <div
              className="flex flex-wrap items-center gap-2"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.stopPropagation();
                  closeNote();
                }
              }}
            >
              <input
                autoFocus
                aria-label={'Optional note for ' + approval.minionName}
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleDecision(false);
                  }
                }}
                maxLength={240}
                placeholder={`Optional note for ${approval.minionName} (e.g., “Change amount to $400 first”)`}
                className="min-w-[10rem] flex-1 h-8 rounded-full border border-border-strong bg-canvas px-3 text-xs text-fg-primary placeholder:text-fg-muted focus:border-border-focus focus:outline-none"
              />
              <Button
                variant="danger"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleDecision(false)}
              >
                {busy === 'decline' ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : null}
                <span>Confirm decline</span>
              </Button>
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={closeNote}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-primary">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" aria-hidden="true" />
                <span>Waiting for your approval.</span>
              </span>
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {onReviewInChat ? (
                  <Button
                    ref={reviewButtonRef}
                    variant="secondary"
                    size="sm"
                    disabled={reviewBusy}
                    onClick={() => onReviewInChat(approval)}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Review in chat</span>
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  ref={declineButton}
                  onClick={() => setDeclineNoteOpen(true)}
                >
                  <XCircle className="h-3.5 w-3.5 text-danger-ink" aria-hidden="true" />
                  <span>Decline</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy !== null || (incomplete && !detailsOpen)}
                  onClick={() => void handleDecision(true)}
                >
                  {busy === 'approve' ? (
                    <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Approve & run</span>
                </Button>
              </div>
            </div>
          )
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              ref={outcomeRef}
              tabIndex={-1}
              role="status"
              className="min-w-0 flex-1 focus:outline-none"
            >
              {isRunning ? (
                <div className="flex items-center gap-2 text-xs font-medium text-fg-primary">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                  <span>
                    Running {approval.actionTitle} in {approval.appName}…
                  </span>
                </div>
              ) : isDone ? (
                <div className="flex items-start gap-2 text-xs text-fg-primary">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
                  <div className="min-w-0">
                    <span className="font-semibold">Approved & completed</span>
                    {approval.resultSummary ? (
                      <span className="text-fg-secondary"> — {approval.resultSummary}</span>
                    ) : null}
                  </div>
                </div>
              ) : isDeclined ? (
                <div className="flex items-start gap-2 text-xs text-fg-secondary">
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-ink" aria-hidden="true" />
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
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-ink" aria-hidden="true" />
                  <div className="min-w-0">
                    <span className="font-semibold text-fg-primary">
                      {approval.status === 'error' ? 'Action failed' : 'Cancelled'}
                    </span>
                    {approval.resultSummary ? <span> — {approval.resultSummary}</span> : null}
                  </div>
                </div>
              )}
            </div>

            {approval.status === 'error' ? (
              <DismissBotAlert minionId={approval.minionId} alertId={`approval:${approval.id}`} />
            ) : null}
            {onReviewInChat ? (
              <Button
                ref={reviewButtonRef}
                variant="secondary"
                size="sm"
                disabled={reviewBusy}
                onClick={() => onReviewInChat(approval)}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Review in chat</span>
              </Button>
            ) : null}
          </div>
        )}

        {unavailableMessage ? (
          <p
            role="alert"
            className="rounded-md border border-danger-border bg-danger-subtle px-2.5 py-1.5 text-xs font-medium text-danger-ink"
          >
            {unavailableMessage}
          </p>
        ) : null}
      </div>
    </div>
  );
});
