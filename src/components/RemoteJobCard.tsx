import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Laptop,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Square,
  WifiOff,
  Wrench,
  XCircle,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import type { RemoteJob } from '../lib/computersApi';
import { useComputersStore } from '../stores/computersStore';
import { PROVIDER_LABELS } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Button, cn } from '../ui';

export interface RemoteJobCardProps {
  job: RemoteJob;
  onJobUpdated?: (job: RemoteJob) => void;
}

function statusMeta(job: RemoteJob): {
  label: string;
  tone: string;
  spinning?: boolean;
} {
  switch (job.status) {
    case 'queued':
      return {
        label: 'Queued on remote',
        tone: 'border-border-strong bg-surface-2 text-fg-primary',
        spinning: true,
      };
    case 'running':
      return {
        label: 'Running remotely',
        tone: 'border-fg-primary bg-fg-primary text-canvas',
        spinning: true,
      };
    case 'awaiting_approval':
      return {
        label: 'Waiting for approval',
        tone: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'disconnected':
      return {
        label: 'Disconnected',
        tone: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'needs_review':
      return {
        label: 'Needs review',
        tone: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'completed':
      return {
        label: 'Completed',
        tone: 'border-border-strong bg-surface-2 text-fg-primary',
      };
    case 'stopped':
      return {
        label: 'Stopped',
        tone: 'border-border-subtle bg-subtle text-fg-secondary',
      };
    case 'error':
    default:
      return {
        label: 'Error',
        tone: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
  }
}

function approvalOutcomeLabel(job: RemoteJob): string | null {
  if (job.connectionState !== 'reconciled') return null;
  switch (job.approvalOutcome) {
    case 'approved_executed':
      return 'Verified on return · Approved & executed';
    case 'declined_blocked':
      return 'Verified on return · Declined & not run';
    case 'pending':
      return 'Reconnected · Approval still pending';
    case 'uncertain':
      return 'Reconnected · Outcome needs review';
    default:
      return null;
  }
}

export function RemoteJobCard({ job, onJobUpdated }: RemoteJobCardProps) {
  const stopRemoteJob = useComputersStore((s) => s.stopRemoteJob);
  const decideRemoteJobApproval = useComputersStore((s) => s.decideRemoteJobApproval);
  const resolveRemoteJobReview = useComputersStore((s) => s.resolveRemoteJobReview);
  const reconcileRemoteJobs = useComputersStore((s) => s.reconcileRemoteJobs);
  const showToast = useToastStore((s) => s.showToast);

  const [busyAction, setBusyAction] = useState<string | null>(null);

  const meta = statusMeta(job);
  const reconciledNote = approvalOutcomeLabel(job);
  const canStop =
    job.status === 'queued' || job.status === 'running' || job.status === 'awaiting_approval';
  const providerName = job.resolvedProviderId ? PROVIDER_LABELS[job.resolvedProviderId] : null;
  const accountDisplay = job.resolvedAccountName
    ? job.resolvedModelId
      ? `${job.resolvedAccountName} · ${job.resolvedModelId}`
      : job.resolvedAccountName
    : providerName
      ? job.resolvedModelId
        ? `${providerName} · ${job.resolvedModelId}`
        : providerName
      : 'Remote AI account';

  const handleStop = async () => {
    setBusyAction('stop');
    try {
      const updated = await stopRemoteJob(job.id);
      onJobUpdated?.(updated);
      showToast(`Stopped remote run on ${job.assignedComputerName}.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproval = async (decision: 'approve' | 'decline') => {
    setBusyAction(decision);
    try {
      const updated = await decideRemoteJobApproval(job.id, decision);
      onJobUpdated?.(updated);
      showToast(
        decision === 'approve'
          ? `Approved remote action on ${job.assignedComputerName}.`
          : `Declined remote action on ${job.assignedComputerName}.`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconnectAndCheck = async () => {
    setBusyAction('reconcile');
    try {
      const reconciled = await reconcileRemoteJobs(job.assignedComputerId, []);
      const matched = reconciled.find((r) => r.id === job.id);
      if (matched) {
        onJobUpdated?.(matched);
        if (matched.status === 'completed') {
          showToast(`Verified on ${job.assignedComputerName}: approved action already completed.`);
        } else if (matched.status === 'needs_review') {
          showToast(
            `${job.assignedComputerName} returned an uncertain outcome — marked Needs review.`,
          );
        } else if (matched.status === 'stopped') {
          showToast(`Verified on ${job.assignedComputerName}: action did not run.`);
        } else {
          showToast(`Reconnected to ${job.assignedComputerName}.`);
        }
      } else {
        showToast(`Checked status with ${job.assignedComputerName}.`);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleResolveReview = async (outcome: 'completed' | 'stopped') => {
    setBusyAction(`resolve-${outcome}`);
    try {
      const updated = await resolveRemoteJobReview(job.id, outcome);
      onJobUpdated?.(updated);
      showToast(
        outcome === 'completed'
          ? `Marked remote run on ${job.assignedComputerName} as completed.`
          : `Marked remote run on ${job.assignedComputerName} as stopped.`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section
      aria-label={`Remote run on ${job.assignedComputerName}`}
      data-testid="remote-job-card"
      data-remote-job-id={job.id}
      data-remote-job-status={job.status}
      className={cn(
        'rounded-2xl border bg-surface px-4 py-3 shadow-xs space-y-2.5',
        job.status === 'disconnected' ||
          job.status === 'needs_review' ||
          job.status === 'awaiting_approval' ||
          job.status === 'error'
          ? 'border-danger-border'
          : job.status === 'running'
            ? 'border-fg-primary'
            : 'border-border-subtle',
      )}
    >
      {/* Header row: Computer, Account/Model, Status & Stop */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span
            data-testid="remote-job-computer"
            className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface-2 px-2.5 py-0.5 text-[11px] font-semibold text-fg-primary"
          >
            <Laptop className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{job.assignedComputerName}</span>
          </span>
          <span
            data-testid="remote-job-account"
            className="inline-flex items-center rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10.5px] text-fg-secondary"
          >
            {accountDisplay}
          </span>
          <span
            data-testid="remote-job-status"
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide',
              meta.tone,
            )}
          >
            {meta.spinning ? (
              <Loader2 className="h-2.5 w-2.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : job.status === 'completed' ? (
              <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
            ) : job.status === 'disconnected' ? (
              <WifiOff className="h-2.5 w-2.5" aria-hidden="true" />
            ) : job.status === 'needs_review' || job.status === 'awaiting_approval' ? (
              <ShieldAlert className="h-2.5 w-2.5" aria-hidden="true" />
            ) : job.status === 'stopped' ? (
              <XCircle className="h-2.5 w-2.5" aria-hidden="true" />
            ) : null}
            <span>{meta.label}</span>
          </span>
        </div>

        {canStop ? (
          <Button
            variant="danger"
            size="sm"
            data-testid="remote-job-stop-btn"
            disabled={busyAction !== null}
            onClick={() => void handleStop()}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            <span>{busyAction === 'stop' ? 'Stopping…' : 'Stop'}</span>
          </Button>
        ) : null}
      </div>

      {/* Live progress stage & text */}
      <div className="space-y-1 text-xs">
        <p className="font-semibold text-fg-primary" data-testid="remote-job-stage">
          {job.progressStage}
        </p>
        {job.progressText ? (
          <p className="text-fg-secondary leading-relaxed">{job.progressText}</p>
        ) : null}
        {reconciledNote ? (
          <p
            data-testid="remote-job-reconciled-badge"
            className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-2 py-1 font-mono text-[10.5px] font-medium text-fg-primary"
          >
            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{reconciledNote}</span>
          </p>
        ) : null}
      </div>

      {/* Live tool / execution steps while running or recently completed */}
      {job.toolEvents.length > 0 && job.status !== 'completed' ? (
        <ul className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 space-y-1">
          {job.toolEvents.map((ev) => (
            <li key={ev.id} className="flex items-center gap-2 text-[11px] text-fg-secondary">
              {ev.status === 'running' &&
              (job.status === 'disconnected' || job.status === 'needs_review') ? (
                <WifiOff className="h-3 w-3 shrink-0 text-danger-ink" aria-hidden="true" />
              ) : ev.status === 'running' ? (
                <Loader2
                  className="h-3 w-3 shrink-0 motion-safe:animate-spin text-fg-primary"
                  aria-hidden="true"
                />
              ) : ev.status === 'error' ? (
                <XCircle className="h-3 w-3 shrink-0 text-danger-ink" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-fg-primary" aria-hidden="true" />
              )}
              <Wrench className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
              <span className="font-medium text-fg-primary">{ev.name}</span>
              {ev.summary ? <span className="truncate text-fg-muted">· {ev.summary}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Partial streaming content preview */}
      {job.status === 'running' && job.partialContent ? (
        <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-secondary whitespace-pre-wrap">
          {job.partialContent}
        </div>
      ) : null}

      {/* Inline Remote Approval Prompt */}
      {job.status === 'awaiting_approval' ? (
        <div
          role="region"
          aria-label="Remote action approval"
          data-testid="remote-job-approval-box"
          className="rounded-xl border border-danger-border bg-danger-subtle p-3 space-y-2.5 text-xs"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-danger-ink mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-danger-ink">
                Approval needed on {job.assignedComputerName}
              </p>
              <p className="text-fg-primary leading-relaxed">
                {job.approvalSummary ||
                  `${job.minionName} paused before executing an external action on ${job.assignedComputerName}.`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="action"
              size="sm"
              data-testid="remote-job-approve-btn"
              disabled={busyAction !== null}
              onClick={() => void handleApproval('approve')}
            >
              <span>
                {busyAction === 'approve'
                  ? 'Approving…'
                  : `Approve on ${job.assignedComputerName}`}
              </span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="remote-job-decline-btn"
              disabled={busyAction !== null}
              onClick={() => void handleApproval('decline')}
            >
              <span>{busyAction === 'decline' ? 'Declining…' : 'Decline'}</span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* Disconnected during approval / run */}
      {job.status === 'disconnected' ? (
        <div
          role="alert"
          data-testid="remote-job-disconnected-box"
          className="rounded-xl border border-danger-border bg-danger-subtle p-3 space-y-2.5 text-xs"
        >
          <div className="flex items-start gap-2">
            <WifiOff className="h-4 w-4 shrink-0 text-danger-ink mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-danger-ink">
                Disconnected during {job.approvalId ? 'approval' : 'remote run'}
              </p>
              <p className="text-fg-primary leading-relaxed">
                M Bots will not automatically resend or duplicate this task. Reconnect to{' '}
                {job.assignedComputerName} to verify whether the action ran, stayed paused, or
                needs your review.
              </p>
            </div>
          </div>
          <Button
            variant="action"
            size="sm"
            data-testid="remote-job-reconcile-btn"
            disabled={busyAction !== null}
            onClick={() => void handleReconnectAndCheck()}
          >
            <RefreshCw
              className={cn(
                'h-3.5 w-3.5',
                busyAction === 'reconcile' ? 'motion-safe:animate-spin' : '',
              )}
              aria-hidden="true"
            />
            <span>
              {busyAction === 'reconcile' ? 'Checking outcome…' : 'Reconnect & check outcome'}
            </span>
          </Button>
        </div>
      ) : null}

      {/* Uncertain outcome -> Explicit Needs Review */}
      {job.status === 'needs_review' ? (
        <div
          role="alert"
          data-testid="remote-job-needs-review-box"
          className="rounded-xl border border-danger-border bg-danger-subtle p-3 space-y-2.5 text-xs"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-danger-ink mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-danger-ink">
                Needs review — outcome could not be confirmed automatically
              </p>
              <p className="text-fg-primary leading-relaxed">
                Check {job.assignedComputerName} before sending this action again, then confirm the
                outcome below so your history stays accurate.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              data-testid="remote-job-resolve-completed"
              disabled={busyAction !== null}
              onClick={() => void handleResolveReview('completed')}
            >
              <span>Mark completed</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="remote-job-resolve-stopped"
              disabled={busyAction !== null}
              onClick={() => void handleResolveReview('stopped')}
            >
              <span>Mark stopped</span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* Error details */}
      {job.status === 'error' && job.errorText ? (
        <div
          role="alert"
          className="rounded-xl border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
        >
          {job.errorText}
        </div>
      ) : null}
    </section>
  );
}
