import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Columns3,
  FileText,
  Inbox,
  Loader2,
  Mail,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  StopCircle,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  decideCrmFollowup,
  fromDatetimeLocalValue,
  rescheduleCrmFollowup,
  saveCrmFollowup,
  stopCrmFollowup,
  toDatetimeLocalValue,
  type CrmFollowupChannelKind,
  type CrmFollowupDecision,
  type CrmFollowupDelivery,
  type CrmFollowupDetail,
  type CrmFollowupStatus,
} from '../lib/crmApi';
import type { LibraryItem } from '../lib/libraryApi';
import { useAppsStore } from '../stores/appsStore';
import { useCrmStore } from '../stores/crmStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Button, IconButton, Modal, cn } from '../ui';

export interface FollowupPresetContext {
  dealId?: string;
  companyId?: string;
  contactId?: string;
  minionId?: string;
}

export interface CrmFollowupsSectionProps {
  onOpenNewFollowup: (preset?: FollowupPresetContext) => void;
  onOpenTestInbox: () => void;
  onOpenCompany: (companyId: string) => void;
  onOpenContact: (contactId: string) => void;
  onOpenDeal: (dealId: string) => void;
  onOpenCalendar?: () => void;
  onOpenLibraryItem?: (itemId: string) => void;
}

function formatDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function followupStatusMeta(status: CrmFollowupStatus): {
  label: string;
  tone: 'neutral' | 'accent' | 'danger' | 'ok';
} {
  switch (status) {
    case 'pending_approval':
      return { label: 'Needs review', tone: 'danger' };
    case 'approved':
      return { label: 'Approved', tone: 'accent' };
    case 'rejected':
      return { label: 'Rejected', tone: 'danger' };
    case 'delivered':
      return { label: 'Delivered', tone: 'ok' };
    case 'stopped':
      return { label: 'Stopped', tone: 'neutral' };
    case 'failed':
      return { label: 'Send failed', tone: 'danger' };
    default:
      return { label: 'Scheduled', tone: 'neutral' };
  }
}

function formatConsentSnapshot(raw: string): string {
  if (raw === 'opted_in') return 'Opted in';
  if (raw === 'opted_out') return 'Opted out';
  return 'Consent unknown';
}

function decisionMeta(d: CrmFollowupDecision['decision']): {
  label: string;
  tone: 'neutral' | 'danger' | 'ok';
} {
  switch (d) {
    case 'approved':
      return { label: 'Approved', tone: 'ok' };
    case 'rejected':
      return { label: 'Rejected', tone: 'danger' };
    case 'invalidated':
      return { label: 'Approval cleared', tone: 'danger' };
    default:
      return { label: 'Stopped', tone: 'neutral' };
  }
}

function statusPillClasses(tone: 'neutral' | 'accent' | 'danger' | 'ok'): string {
  if (tone === 'danger') return 'border-danger-border bg-danger-subtle text-danger-ink';
  if (tone === 'accent') return 'border-fg-primary bg-fg-primary text-canvas';
  if (tone === 'ok') return 'border-border-strong bg-surface-2 text-fg-primary';
  return 'border-border-subtle bg-canvas text-fg-secondary';
}

export function CrmFollowupsSection({
  onOpenNewFollowup,
  onOpenTestInbox,
  onOpenCompany,
  onOpenContact,
  onOpenDeal,
  onOpenCalendar,
  onOpenLibraryItem,
}: CrmFollowupsSectionProps) {
  const followups = useCrmStore((s) => s.followups);
  const followupsTotal = useCrmStore((s) => s.followupsTotal);
  const followupsHasMore = useCrmStore((s) => s.followupsHasMore);
  const followupStatusFilter = useCrmStore((s) => s.followupStatusFilter);
  const selected = useCrmStore((s) => s.selected);
  const followupDetail = useCrmStore((s) => s.followupDetail);
  const testInbox = useCrmStore((s) => s.testInbox);
  const search = useCrmStore((s) => s.search);
  const loadingList = useCrmStore((s) => s.loadingList);
  const loadingDetail = useCrmStore((s) => s.loadingDetail);
  const setFollowupStatusFilter = useCrmStore((s) => s.setFollowupStatusFilter);
  const loadFollowups = useCrmStore((s) => s.loadFollowups);
  const selectFollowup = useCrmStore((s) => s.selectFollowup);
  const clearSelection = useCrmStore((s) => s.clearSelection);
  const refreshAll = useCrmStore((s) => s.refreshAll);

  const selectedFollowupId = selected?.kind === 'followup' ? selected.id : null;

  const filteredFollowups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return followups;
    return followups.filter(
      (f) =>
        f.subject.toLowerCase().includes(q) ||
        f.recipientEmail.toLowerCase().includes(q) ||
        f.recipientName.toLowerCase().includes(q) ||
        (f.dealTitle ?? '').toLowerCase().includes(q) ||
        (f.companyName ?? '').toLowerCase().includes(q) ||
        (f.contactName ?? '').toLowerCase().includes(q),
    );
  }, [followups, search]);

  const statusChips: Array<{ value: CrmFollowupStatus | ''; label: string }> = [
    { value: '', label: 'All' },
    { value: 'pending_approval', label: 'Needs review' },
    { value: 'scheduled', label: 'Scheduled' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'delivered', label: 'Delivered' },
    { value: 'stopped', label: 'Stopped' },
  ];

  return (
    <div className="relative z-10 flex-1 min-w-0 min-h-0 flex overflow-hidden">
      {/* Left Follow-Ups Queue */}
      <section
        aria-label="Customer follow-ups queue"
        data-testid="crm-followups-queue"
        className={cn(
          'min-h-0 overflow-y-auto mbots-scroll border-r border-border-subtle bg-surface/90 p-3 space-y-2.5',
          selectedFollowupId
            ? 'hidden min-[900px]:flex min-[900px]:flex-col min-[900px]:w-[340px] min-[1180px]:w-[370px] shrink-0'
            : 'flex-1 flex flex-col min-[900px]:flex-none min-[900px]:w-[340px] min-[1180px]:w-[370px] shrink-0',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <Button variant="secondary" size="sm" onClick={onOpenTestInbox}>
            <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Test Inbox ({testInbox.length})</span>
          </Button>
          <Button variant="action" size="sm" onClick={() => onOpenNewFollowup()}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Schedule follow-up</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter follow-ups by status">
          {statusChips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              aria-pressed={followupStatusFilter === chip.value}
              onClick={() => void setFollowupStatusFilter(chip.value)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors duration-fast',
                followupStatusFilter === chip.value
                  ? 'border-fg-primary bg-fg-primary text-canvas'
                  : 'border-border-subtle bg-canvas text-fg-secondary hover:text-fg-primary',
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <p className="text-[11px] text-fg-secondary leading-snug">
          Every customer follow-up stays a draft until you approve it. New drafts default safely to
          the built-in Local Test Inbox.
        </p>

        {loadingList && filteredFollowups.length === 0 ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-fg-secondary">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
            <span>Loading follow-ups…</span>
          </div>
        ) : filteredFollowups.length === 0 ? (
          <div
            data-testid="crm-followups-empty"
            className="my-4 rounded-xl border border-dashed border-border-strong bg-canvas/85 p-5 text-center space-y-2.5"
          >
            <CalendarClock className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
            <p className="text-xs font-semibold text-fg-primary">No follow-ups scheduled yet</p>
            <p className="text-[11px] text-fg-secondary leading-relaxed">
              Schedule a one-time follow-up draft linked to a deal or contact. It shows up once on
              your Calendar and never sends without your approval.
            </p>
            <Button variant="action" size="sm" onClick={() => onOpenNewFollowup()}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Schedule follow-up</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredFollowups.map((f) => {
              const active = selectedFollowupId === f.id;
              const st = followupStatusMeta(f.status);
              const needsRecheck =
                f.hasStaleAttachments ||
                f.recipientEmailDrifted ||
                f.contactConsentStatus === 'opted_out';
              return (
                <button
                  key={f.id}
                  type="button"
                  data-crm-followup-card={f.id}
                  onClick={() => void selectFollowup(f.id)}
                  className={cn(
                    'w-full rounded-xl border p-3 text-left transition-colors duration-fast space-y-1.5',
                    active
                      ? 'border-fg-primary bg-surface-2 shadow-xs'
                      : 'border-border-subtle bg-canvas/95 hover:border-border-strong',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <span
                        className={cn(
                          'rounded-full border px-2 py-px font-mono text-[9.5px] font-semibold uppercase tracking-wider',
                          statusPillClasses(st.tone),
                        )}
                      >
                        {st.label}
                      </span>
                      <span className="rounded-full border border-border-subtle bg-surface px-1.5 py-px font-mono text-[9.5px] text-fg-secondary">
                        v{f.draftRevision}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-fg-secondary">
                      {formatDateTime(f.dueAt)}
                    </span>
                  </div>

                  <p className="text-xs font-semibold text-fg-primary leading-snug line-clamp-2">
                    {f.subject}
                  </p>

                  <p className="text-[11px] text-fg-secondary truncate">
                    To: {f.recipientName ? `${f.recipientName} <${f.recipientEmail}>` : f.recipientEmail}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-fg-muted">
                    {f.dealTitle ? (
                      <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface px-1.5 py-px text-fg-secondary truncate max-w-[160px]">
                        <Columns3 className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{f.dealTitle}</span>
                      </span>
                    ) : null}
                    <span className="rounded border border-border-subtle bg-surface px-1.5 py-px font-mono text-fg-secondary">
                      {f.appName}
                    </span>
                    {f.attachments.length > 0 ? (
                      <span className="inline-flex items-center gap-0.5 font-mono text-fg-secondary">
                        <Paperclip className="h-2.5 w-2.5" aria-hidden="true" />
                        {f.attachments.length}
                      </span>
                    ) : null}
                    {needsRecheck && f.status !== 'delivered' && f.status !== 'stopped' ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-danger-border bg-danger-subtle px-1.5 py-px font-semibold text-danger-ink">
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        Check changes
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}

            {followupsHasMore ? (
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                disabled={loadingList}
                onClick={() => void loadFollowups(true)}
              >
                Load more ({followups.length} of {followupsTotal})
              </Button>
            ) : null}
          </div>
        )}
      </section>

      {/* Right Follow-Up Review Inspector */}
      <section
        aria-label="Follow-up review inspector"
        data-testid="crm-followup-inspector"
        className={cn(
          'flex-1 min-w-0 min-h-0 overflow-y-auto mbots-scroll px-3 min-[900px]:px-6 py-4',
          selectedFollowupId ? 'block' : 'hidden min-[900px]:block',
        )}
      >
        {loadingDetail && !followupDetail ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs text-fg-secondary">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
            <span>Loading follow-up…</span>
          </div>
        ) : !selectedFollowupId || !followupDetail ? (
          <div className="my-12 max-w-md mx-auto rounded-2xl border border-dashed border-border-strong bg-surface/95 p-7 text-center space-y-3">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-fg-primary">
              <Mail className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-semibold text-fg-primary">
              Review, reschedule, and approve every outreach draft
            </h2>
            <p className="text-xs text-fg-secondary leading-relaxed">
              Select a follow-up on the left to change its date, revise the draft, attach Library
              files, or approve a single delivery into your Local Test Inbox.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={onOpenTestInbox}>
                <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open Test Inbox ({testInbox.length})</span>
              </Button>
              <Button variant="action" size="sm" onClick={() => onOpenNewFollowup()}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Schedule follow-up</span>
              </Button>
            </div>
          </div>
        ) : (
          <FollowupInspectorBody
            detail={followupDetail}
            onBack={clearSelection}
            onOpenCompany={onOpenCompany}
            onOpenContact={onOpenContact}
            onOpenDeal={onOpenDeal}
            onOpenCalendar={onOpenCalendar}
            onOpenLibraryItem={onOpenLibraryItem}
            onOpenTestInbox={onOpenTestInbox}
            onRefresh={() => void refreshAll()}
          />
        )}
      </section>
    </div>
  );
}

interface FollowupInspectorBodyProps {
  detail: CrmFollowupDetail;
  onBack: () => void;
  onOpenCompany: (companyId: string) => void;
  onOpenContact: (contactId: string) => void;
  onOpenDeal: (dealId: string) => void;
  onOpenCalendar?: () => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenTestInbox: () => void;
  onRefresh: () => void;
}

function FollowupInspectorBody({
  detail,
  onBack,
  onOpenCompany,
  onOpenContact,
  onOpenDeal,
  onOpenCalendar,
  onOpenLibraryItem,
  onOpenTestInbox,
  onRefresh,
}: FollowupInspectorBodyProps) {
  const f = detail.followup;
  const selectFollowup = useCrmStore((s) => s.selectFollowup);
  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const connectedApps = useAppsStore((s) => s.apps);
  const showToast = useToastStore((s) => s.showToast);

  const roleNameById = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles]);
  const liveConnectedApps = useMemo(
    () => connectedApps.filter((a) => a.status === 'connected'),
    [connectedApps],
  );

  const topRef = useRef<HTMLDivElement | null>(null);

  const [dueLocal, setDueLocal] = useState(() => toDatetimeLocalValue(f.dueAt));
  const [channelKind, setChannelKind] = useState<CrmFollowupChannelKind>(f.channelKind);
  const [appId, setAppId] = useState<string>(f.appId ?? '');
  const [minionId, setMinionId] = useState<string>(f.minionId ?? '');
  const [recipientName, setRecipientName] = useState(f.recipientName);
  const [recipientEmail, setRecipientEmail] = useState(f.recipientEmail);
  const [subject, setSubject] = useState(f.subject);
  const [body, setBody] = useState(f.body);
  const [attachmentIds, setAttachmentIds] = useState<string[]>(
    f.attachments.map((a) => a.libraryItemId),
  );
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setDueLocal(toDatetimeLocalValue(f.dueAt));
    setChannelKind(f.channelKind);
    setAppId(f.appId ?? '');
    setMinionId(f.minionId ?? '');
    setRecipientName(f.recipientName);
    setRecipientEmail(f.recipientEmail);
    setSubject(f.subject);
    setBody(f.body);
    setAttachmentIds(f.attachments.map((a) => a.libraryItemId));
    setDecisionNote('');
    setPickerOpen(false);
  }, [
    f.id,
    f.dueAt,
    f.channelKind,
    f.appId,
    f.minionId,
    f.recipientName,
    f.recipientEmail,
    f.subject,
    f.body,
    f.draftHash,
    f.attachments,
  ]);

  const isTerminal = f.status === 'delivered' || f.status === 'stopped';
  const st = followupStatusMeta(f.status);

  const isDraftDirty =
    channelKind !== f.channelKind ||
    (channelKind === 'connected_app' ? appId : '') !== (f.appId ?? '') ||
    recipientName.trim() !== f.recipientName.trim() ||
    recipientEmail.trim().toLowerCase() !== f.recipientEmail.trim().toLowerCase() ||
    subject.trim() !== f.subject.trim() ||
    body.trim() !== f.body.trim() ||
    JSON.stringify([...attachmentIds].sort()) !==
      JSON.stringify(f.attachments.map((a) => a.libraryItemId).sort());

  const openLibraryPicker = async () => {
    if (pickerOpen) {
      setPickerOpen(false);
      return;
    }
    setPickerOpen(true);
    try {
      const { listLibraryItems } = await import('../lib/libraryApi');
      const res = await listLibraryItems({ limit: 50, offset: 0 });
      setLibraryItems(res.items);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleReschedule = async () => {
    const dueMs = fromDatetimeLocalValue(dueLocal);
    if (!dueMs) {
      showToast('Choose a valid reminder date and time.');
      return;
    }
    setBusy('reschedule');
    try {
      await rescheduleCrmFollowup({ followupId: f.id, dueAt: dueMs });
      showToast('Rescheduled follow-up — Calendar updated in place.');
      await selectFollowup(f.id);
      onRefresh();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveDraft = async (overrides?: {
    recipientEmail?: string;
    attachmentIds?: string[];
    markReady?: boolean;
  }) => {
    const dueMs = fromDatetimeLocalValue(dueLocal) ?? f.dueAt;
    setBusy('save');
    try {
      const updated = await saveCrmFollowup({
        id: f.id,
        dealId: f.dealId,
        companyId: f.companyId,
        contactId: f.contactId,
        minionId: minionId || null,
        dueAt: dueMs,
        channelKind,
        appId: channelKind === 'connected_app' ? appId || null : null,
        recipientName: recipientName.trim(),
        recipientEmail: (overrides?.recipientEmail ?? recipientEmail).trim(),
        subject: subject.trim(),
        body: body.trim(),
        attachmentItemIds: overrides?.attachmentIds ?? attachmentIds,
        markReadyForReview: overrides?.markReady ?? true,
      });
      showToast(
        updated.followup.draftRevision > f.draftRevision
          ? `Saved draft v${updated.followup.draftRevision}. Ready for review.`
          : 'Follow-up draft updated.',
      );
      await selectFollowup(f.id);
      onRefresh();
      topRef.current?.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDecision = async (action: 'reject' | 'approve' | 'approve_and_send') => {
    if (isDraftDirty && action !== 'reject') {
      showToast('Save your draft changes first so you approve the exact latest message.');
      return;
    }
    setBusy(action);
    try {
      const updated = await decideCrmFollowup({
        followupId: f.id,
        action,
        expectedDraftHash: f.draftHash,
        note: decisionNote.trim() || null,
      });
      if (action === 'reject') {
        showToast(`Rejected draft v${f.draftRevision}. Revise before approving.`);
      } else if (action === 'approve') {
        showToast(`Approved draft v${f.draftRevision}.`);
      } else {
        showToast(`Approved and delivered once to ${updated.followup.appName}.`);
      }
      setDecisionNote('');
      await selectFollowup(f.id);
      onRefresh();
    } catch (err) {
      showToast(formatApiError(err));
      await selectFollowup(f.id);
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const handleStop = async () => {
    setBusy('stop');
    try {
      await stopCrmFollowup(f.id, decisionNote.trim() || 'Stopped manually by owner.');
      showToast('Follow-up stopped. No further reminders or sends will occur.');
      await selectFollowup(f.id);
      onRefresh();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const blockedByContactOrDeal =
    f.contactConsentStatus === 'opted_out' ||
    f.dealArchived ||
    f.dealStageOutcome === 'won' ||
    f.dealStageOutcome === 'lost';
  const sendBlockedReason = blockedByContactOrDeal
    ? f.contactConsentStatus === 'opted_out'
      ? 'Contact opted out of outreach.'
      : 'Linked deal is closed.'
    : f.recipientEmailDrifted
      ? `Contact email changed to ${f.contactEmail}. Update recipient and save before approving.`
      : f.hasStaleAttachments
        ? 'An attached Library file changed to a newer version. Refresh attachments and review again before sending.'
        : isDraftDirty
          ? 'Save your draft edits first before approving or sending.'
          : null;

  return (
    <div ref={topRef} className="max-w-3xl mx-auto space-y-4">
      <div className="min-[900px]:hidden">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to queue</span>
        </Button>
      </div>

      {/* Overview Header Card */}
      <div className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                data-testid="crm-followup-status-badge"
                className={cn(
                  'rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider',
                  statusPillClasses(st.tone),
                )}
              >
                {st.label}
              </span>
              <span
                data-testid="crm-followup-revision-badge"
                className="rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-fg-primary"
              >
                Draft v{f.draftRevision}
              </span>
              <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                {f.appName}
              </span>
            </div>
            <h2 className="text-base font-semibold text-fg-primary leading-snug">{f.subject}</h2>
            <p className="flex items-center gap-1.5 font-mono text-xs text-fg-secondary">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Scheduled for {formatDateTime(f.dueAt)}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenCalendar ? (
              <Button variant="secondary" size="sm" onClick={onOpenCalendar}>
                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>View on Calendar</span>
              </Button>
            ) : null}
          </div>
        </div>

        {/* Linked Deal / Contact / Company Chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {f.dealId && f.dealTitle ? (
            <button
              type="button"
              onClick={() => onOpenDeal(f.dealId!)}
              className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 font-medium text-fg-primary hover:border-border-strong"
            >
              <Columns3 className="h-3 w-3" aria-hidden="true" />
              <span>{f.dealTitle}</span>
            </button>
          ) : null}
          {f.contactId && f.contactName ? (
            <button
              type="button"
              onClick={() => onOpenContact(f.contactId!)}
              className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 font-medium text-fg-primary hover:border-border-strong"
            >
              <User className="h-3 w-3" aria-hidden="true" />
              <span>{f.contactName}</span>
            </button>
          ) : null}
          {f.companyId && f.companyName ? (
            <button
              type="button"
              onClick={() => onOpenCompany(f.companyId!)}
              className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 font-medium text-fg-primary hover:border-border-strong"
            >
              <Building2 className="h-3 w-3" aria-hidden="true" />
              <span>{f.companyName}</span>
            </button>
          ) : null}
        </div>

        {/* Live Pre-Send Recheck Banners */}
        {f.status === 'delivered' ? (
          <div
            role="status"
            data-testid="crm-followup-delivered-banner"
            className="rounded-xl border border-border-strong bg-surface-2 px-3 py-2.5 text-xs text-fg-primary flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Delivered once via <strong>{f.appName}</strong> on{' '}
                {f.deliveredAt ? formatDateTime(f.deliveredAt) : 'record'}. This follow-up is
                locked and cannot be sent again.
              </span>
            </div>
            {f.channelKind === 'test_inbox' ? (
              <Button variant="secondary" size="sm" onClick={onOpenTestInbox}>
                View in Test Inbox
              </Button>
            ) : null}
          </div>
        ) : null}

        {f.status === 'stopped' ? (
          <div
            role="status"
            data-testid="crm-followup-stopped-banner"
            className="rounded-xl border border-danger-border bg-danger-subtle px-3 py-2.5 text-xs text-danger-ink flex items-start gap-2"
          >
            <StopCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Future work stopped</p>
              <p>{f.stoppedReason || 'Stopped before delivery.'}</p>
            </div>
          </div>
        ) : null}

        {!isTerminal && f.recipientEmailDrifted && f.contactEmail ? (
          <div
            role="alert"
            className="rounded-xl border border-danger-border bg-danger-subtle px-3 py-2.5 text-xs text-danger-ink flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              Contact email changed to <strong className="font-mono">{f.contactEmail}</strong>{' '}
              (draft targets <span className="font-mono">{f.recipientEmail}</span>).
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => {
                setRecipientEmail(f.contactEmail!);
                void handleSaveDraft({ recipientEmail: f.contactEmail! });
              }}
            >
              Update to {f.contactEmail}
            </Button>
          </div>
        ) : null}

        {!isTerminal && f.hasStaleAttachments ? (
          <div
            role="alert"
            data-testid="crm-followup-stale-banner"
            className="rounded-xl border border-danger-border bg-danger-subtle px-3 py-2.5 text-xs text-danger-ink flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              An attached Library file was updated to a newer version. Refresh attachments and
              review again before sending.
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => void handleSaveDraft({ attachmentIds, markReady: true })}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh to latest version</span>
            </Button>
          </div>
        ) : null}

        {!isTerminal && f.approvedHash && f.approvedRevision === f.draftRevision ? (
          <div
            role="status"
            className="rounded-xl border border-border-strong bg-surface-2 px-3 py-2 text-xs text-fg-primary flex items-center gap-2"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Draft v{f.draftRevision} is approved. Any edit to the message, recipient, or
              attachments will clear this approval automatically.
            </span>
          </div>
        ) : null}
      </div>

      {/* Separate Outcomes Ledger shown above the locked draft once Delivered or Stopped */}
      {isTerminal ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            data-testid="crm-followup-decisions"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-3.5 space-y-2.5"
          >
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Decisions ({detail.decisions.length})
            </h3>
            {detail.decisions.length === 0 ? (
              <p className="text-xs text-fg-muted">No review decisions recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {detail.decisions.map((d) => {
                  const dm = decisionMeta(d.decision);
                  return (
                    <div
                      key={d.id}
                      className="rounded-xl border border-border-subtle bg-canvas px-3 py-2 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-px font-mono text-[9.5px] font-semibold uppercase',
                            statusPillClasses(dm.tone),
                          )}
                        >
                          {dm.label} · v{d.draftRevision}
                        </span>
                        <span className="font-mono text-[10px] text-fg-muted">
                          {formatDateTime(d.decidedAt)}
                        </span>
                      </div>
                      {d.note ? (
                        <p className="text-xs text-fg-secondary leading-snug">{d.note}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div
            data-testid="crm-followup-deliveries"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-3.5 space-y-2.5"
          >
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Confirmed deliveries ({detail.deliveries.length})
            </h3>
            {detail.deliveries.length === 0 ? (
              <p className="text-xs text-fg-muted">No deliveries were made before stopping.</p>
            ) : (
              <div className="space-y-2">
                {detail.deliveries.map((del) => (
                  <div
                    key={del.id}
                    className="rounded-xl border border-border-strong bg-canvas px-3 py-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full border border-border-strong bg-surface-2 px-2 py-px font-mono text-[9.5px] font-semibold text-fg-primary">
                        {del.appNameSnapshot} · v{del.draftRevision}
                      </span>
                      <span className="font-mono text-[10px] text-fg-muted">
                        {formatDateTime(del.deliveredAt)}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-fg-primary">{del.subject}</p>
                    <p className="font-mono text-[10.5px] text-fg-secondary">
                      To {del.recipientEmail} · {formatConsentSnapshot(del.consentSnapshot)}
                    </p>
                    {del.attachments.length > 0 ? (
                      <p className="text-[10.5px] text-fg-secondary">
                        Attachments:{' '}
                        {del.attachments
                          .map((a) => `${a.titleSnapshot} (v${a.versionNumber})`)
                          .join(', ')}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Reschedule In-Place Card (Single Calendar Occurrence Identity) */}
      {!isTerminal ? (
        <div className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Reminder date &amp; time (single Calendar occurrence)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              aria-label="Follow-up reminder date and time"
              value={dueLocal}
              onChange={(e) => setDueLocal(e.target.value)}
              className="h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => void handleReschedule()}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Change date</span>
            </Button>
          </div>
          <p className="text-[11px] text-fg-muted">
            Changing the date moves this one reminder on your Calendar without creating a duplicate.
          </p>
        </div>
      ) : null}

      {/* Draft Content & Attachments Card */}
      <div className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
            Outreach draft (v{f.draftRevision})
          </h3>
          {!isTerminal && isDraftDirty ? (
            <span className="rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-danger-ink">
              Unsaved edits
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-1 text-xs">
            <span className="block text-[11px] font-semibold text-fg-primary">Delivery destination</span>
            <select
              aria-label="Delivery destination"
              disabled={isTerminal}
              value={channelKind === 'test_inbox' ? 'test_inbox' : `app:${appId}`}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'test_inbox') {
                  setChannelKind('test_inbox');
                  setAppId('');
                } else {
                  setChannelKind('connected_app');
                  setAppId(v.replace(/^app:/, ''));
                }
              }}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none disabled:opacity-60"
            >
              <option value="test_inbox">Local Test Inbox (safe — never sends real mail)</option>
              {liveConnectedApps.map((a) => (
                <option key={a.id} value={`app:${a.id}`}>
                  {a.name} (Connected app)
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block text-[11px] font-semibold text-fg-primary">Assigned bot</span>
            <select
              aria-label="Follow-up assigned bot"
              disabled={isTerminal}
              value={minionId}
              onChange={(e) => setMinionId(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none disabled:opacity-60"
            >
              <option value="">Owner only</option>
              {minions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {roleNameById.get(m.roleId) ?? m.roleId}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block text-[11px] font-semibold text-fg-primary">Recipient name</span>
            <input
              type="text"
              aria-label="Recipient name"
              disabled={isTerminal}
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none disabled:opacity-60"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block text-[11px] font-semibold text-fg-primary">Recipient email</span>
            <input
              type="email"
              aria-label="Recipient email"
              disabled={isTerminal}
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none disabled:opacity-60"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="block text-[11px] font-semibold text-fg-primary">Subject</span>
          <input
            type="text"
            aria-label="Follow-up subject"
            disabled={isTerminal}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none disabled:opacity-60"
          />
        </label>

        <label className="block space-y-1 text-xs">
          <span className="block text-[11px] font-semibold text-fg-primary">Message draft</span>
          <textarea
            aria-label="Follow-up message body"
            rows={4}
            disabled={isTerminal}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:border-accent focus:outline-none disabled:opacity-60"
          />
        </label>

        {/* Pinned Library Attachments */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-fg-primary">
              Pinned Library attachments ({attachmentIds.length})
            </span>
            {!isTerminal ? (
              <Button variant="ghost" size="sm" onClick={() => void openLibraryPicker()}>
                <Paperclip className="h-3 w-3" aria-hidden="true" />
                <span>{pickerOpen ? 'Done' : 'Attach Library file'}</span>
              </Button>
            ) : null}
          </div>

          {f.attachments.length === 0 && attachmentIds.length === 0 ? (
            <p className="text-[11px] text-fg-muted">No Library files attached.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {f.attachments
                .filter((a) => attachmentIds.includes(a.libraryItemId))
                .map((att) => (
                  <span
                    key={att.libraryItemId}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px]',
                      att.isStale || att.missingOnDisk
                        ? 'border-danger-border bg-danger-subtle text-danger-ink'
                        : 'border-border-strong bg-canvas text-fg-primary',
                    )}
                  >
                    <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => onOpenLibraryItem?.(att.libraryItemId)}
                      className="hover:underline font-medium"
                    >
                      {att.titleSnapshot}
                    </button>
                    <span className="font-mono text-[10px]">
                      v{att.versionNumber}
                      {att.isStale && att.currentVersion ? ` → v${att.currentVersion}` : ''}
                    </span>
                    {!isTerminal ? (
                      <button
                        type="button"
                        aria-label={`Remove ${att.titleSnapshot}`}
                        onClick={() =>
                          setAttachmentIds((prev) => prev.filter((id) => id !== att.libraryItemId))
                        }
                        className="hover:text-danger-ink"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                ))}
              {attachmentIds
                .filter((id) => !f.attachments.some((a) => a.libraryItemId === id))
                .map((id) => {
                  const found = libraryItems.find((i) => i.id === id);
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-fg-primary bg-surface-2 px-2.5 py-0.5 text-[11px] text-fg-primary"
                    >
                      <FileText className="h-3 w-3" aria-hidden="true" />
                      <span>{found?.title ?? 'Pending attachment'}</span>
                      <span className="font-mono text-[10px]">v{found?.currentVersion ?? 1}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${found?.title ?? 'attachment'}`}
                        onClick={() => setAttachmentIds((prev) => prev.filter((x) => x !== id))}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  );
                })}
            </div>
          )}

          {pickerOpen && !isTerminal ? (
            <div className="rounded-xl border border-border-strong bg-canvas p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
              {libraryItems.length === 0 ? (
                <p className="text-[11px] text-fg-muted">No files in Library yet.</p>
              ) : (
                libraryItems.map((item) => {
                  const checked = attachmentIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-surface cursor-pointer text-xs"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAttachmentIds((prev) =>
                              checked ? prev.filter((x) => x !== item.id) : [...prev, item.id],
                            )
                          }
                        />
                        <span className="truncate font-medium text-fg-primary">{item.title}</span>
                      </span>
                      <span className="font-mono text-[10px] text-fg-secondary shrink-0">
                        v{item.currentVersion ?? 1}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          ) : null}
        </div>

        {!isTerminal ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
            <p className="text-[11px] text-fg-muted">
              {f.approvedHash
                ? 'Editing this draft will clear its prior approval so you review the exact revision before sending.'
                : 'Save revisions before approving.'}
            </p>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => void handleSaveDraft()}
            >
              Save draft revision
            </Button>
          </div>
        ) : null}
      </div>

      {/* Explicit Review & Delivery Action Bar */}
      {!isTerminal ? (
        <div className="rounded-2xl border border-border-strong bg-surface/95 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-fg-primary shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-fg-primary">
              Review decision &amp; approved delivery
            </h3>
          </div>

          <input
            type="text"
            aria-label="Review decision note"
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
            placeholder="Optional review note (recorded separately in customer history)…"
            className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
          />

          {sendBlockedReason ? (
            <p role="status" className="text-[11px] font-medium text-danger-ink">
              {sendBlockedReason}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleDecision('reject')}
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reject draft</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleStop()}
              >
                <StopCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Stop follow-up</span>
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy !== null || Boolean(sendBlockedReason)}
                onClick={() => void handleDecision('approve')}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Approve only</span>
              </Button>
              <Button
                variant="action"
                size="sm"
                disabled={busy !== null || Boolean(sendBlockedReason)}
                onClick={() => void handleDecision('approve_and_send')}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {f.channelKind === 'test_inbox'
                    ? 'Approve & send to Test Inbox'
                    : `Approve & send via ${f.appName}`}
                </span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Separate Ledger: Review Decisions vs Confirmed Deliveries (active drafts) */}
      {!isTerminal ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            data-testid="crm-followup-decisions"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-3.5 space-y-2.5"
          >
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Decisions ({detail.decisions.length})
            </h3>
            {detail.decisions.length === 0 ? (
              <p className="text-xs text-fg-muted">No review decisions recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {detail.decisions.map((d) => {
                  const dm = decisionMeta(d.decision);
                  return (
                    <div
                      key={d.id}
                      className="rounded-xl border border-border-subtle bg-canvas px-3 py-2 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-px font-mono text-[9.5px] font-semibold uppercase',
                            statusPillClasses(dm.tone),
                          )}
                        >
                          {dm.label} · v{d.draftRevision}
                        </span>
                        <span className="font-mono text-[10px] text-fg-muted">
                          {formatDateTime(d.decidedAt)}
                        </span>
                      </div>
                      {d.note ? (
                        <p className="text-xs text-fg-secondary leading-snug">{d.note}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div
            data-testid="crm-followup-deliveries"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-3.5 space-y-2.5"
          >
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
              Confirmed deliveries ({detail.deliveries.length})
            </h3>
            {detail.deliveries.length === 0 ? (
              <p className="text-xs text-fg-muted">
                Not delivered yet. Confirming approval records one delivery here.
              </p>
            ) : (
              <div className="space-y-2">
                {detail.deliveries.map((del) => (
                  <div
                    key={del.id}
                    className="rounded-xl border border-border-strong bg-canvas px-3 py-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full border border-border-strong bg-surface-2 px-2 py-px font-mono text-[9.5px] font-semibold text-fg-primary">
                        {del.appNameSnapshot} · v{del.draftRevision}
                      </span>
                      <span className="font-mono text-[10px] text-fg-muted">
                        {formatDateTime(del.deliveredAt)}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-fg-primary">{del.subject}</p>
                    <p className="font-mono text-[10.5px] text-fg-secondary">
                      To {del.recipientEmail} · {formatConsentSnapshot(del.consentSnapshot)}
                    </p>
                    {del.attachments.length > 0 ? (
                      <p className="text-[10.5px] text-fg-secondary">
                        Attachments:{' '}
                        {del.attachments
                          .map((a) => `${a.titleSnapshot} (v${a.versionNumber})`)
                          .join(', ')}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---- Schedule New Follow-Up Modal ----

export interface FollowupFormModalProps {
  open: boolean;
  preset: FollowupPresetContext | null;
  onClose: () => void;
  onCreated: (followupId: string) => void;
}

export function FollowupFormModal({
  open,
  preset,
  onClose,
  onCreated,
}: FollowupFormModalProps) {
  const companies = useCrmStore((s) => s.companies);
  const contacts = useCrmStore((s) => s.contacts);
  const deals = useCrmStore((s) => s.deals);
  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const connectedApps = useAppsStore((s) => s.apps);
  const showToast = useToastStore((s) => s.showToast);

  const roleNameById = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles]);
  const liveConnectedApps = useMemo(
    () => connectedApps.filter((a) => a.status === 'connected'),
    [connectedApps],
  );

  const dealSelectId = useId();
  const contactSelectId = useId();
  const dueInputId = useId();
  const channelSelectId = useId();
  const botSelectId = useId();
  const emailInputId = useId();
  const subjectInputId = useId();
  const bodyInputId = useId();

  const [dealId, setDealId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [contactId, setContactId] = useState('');
  const [minionId, setMinionId] = useState('');
  const [dueLocal, setDueLocal] = useState('');
  const [channelKind, setChannelKind] = useState<CrmFollowupChannelKind>('test_inbox');
  const [appId, setAppId] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [busy, setBusy] = useState(false);

  const openDeals = useMemo(
    () => deals.filter((d) => !d.archived && d.stageOutcome === 'open'),
    [deals],
  );
  const eligibleContacts = useMemo(
    () => contacts.filter((c) => !c.archived && c.consentStatus !== 'opted_out'),
    [contacts],
  );

  useEffect(() => {
    if (!open) return;
    const storeState = useCrmStore.getState();
    const tomorrow = new Date(Date.now() + 86_400_000);
    tomorrow.setHours(10, 0, 0, 0);
    setDueLocal(toDatetimeLocalValue(tomorrow.getTime()));
    setChannelKind('test_inbox');
    setAppId('');
    setAttachmentIds([]);

    const presetDeal = preset?.dealId
      ? storeState.deals.find((d) => d.id === preset.dealId) ?? null
      : null;
    const initDealId = presetDeal?.id ?? '';
    const initContactId = preset?.contactId ?? presetDeal?.primaryContactId ?? '';
    const initContact = storeState.contacts.find((c) => c.id === initContactId) ?? null;
    const initCompanyId = preset?.companyId ?? presetDeal?.companyId ?? initContact?.companyId ?? '';
    const initMinionId = preset?.minionId ?? presetDeal?.ownerMinionId ?? '';

    setDealId(initDealId);
    setContactId(initContactId);
    setCompanyId(initCompanyId);
    setMinionId(initMinionId);
    setRecipientName(initContact?.fullName ?? '');
    setRecipientEmail(initContact?.email ?? '');
    setSubject(presetDeal ? `Follow-up: ${presetDeal.title}` : '');
    setBody('');

    void import('../lib/libraryApi')
      .then((m) => m.listLibraryItems({ limit: 40, offset: 0 }))
      .then((res) => setLibraryItems(res.items))
      .catch(() => setLibraryItems([]));
  }, [open, preset]);

  const handleDealChange = (nextDealId: string) => {
    setDealId(nextDealId);
    const dl = deals.find((d) => d.id === nextDealId);
    if (!dl) return;
    if (dl.companyId) setCompanyId(dl.companyId);
    if (dl.primaryContactId) {
      setContactId(dl.primaryContactId);
      const ct = contacts.find((c) => c.id === dl.primaryContactId);
      if (ct) {
        setRecipientName(ct.fullName);
        if (ct.email) setRecipientEmail(ct.email);
      }
    }
    if (dl.ownerMinionId && !minionId) setMinionId(dl.ownerMinionId);
    if (!subject.trim()) setSubject(`Follow-up: ${dl.title}`);
  };

  const handleContactChange = (nextContactId: string) => {
    setContactId(nextContactId);
    const ct = contacts.find((c) => c.id === nextContactId);
    if (!ct) return;
    if (ct.companyId) setCompanyId(ct.companyId);
    setRecipientName(ct.fullName);
    if (ct.email) setRecipientEmail(ct.email);
  };

  const handleSubmit = async () => {
    const dueMs = fromDatetimeLocalValue(dueLocal);
    if (!dueMs) {
      showToast('Choose a reminder date and time.');
      return;
    }
    setBusy(true);
    try {
      const created = await saveCrmFollowup({
        dealId: dealId || null,
        companyId: companyId || null,
        contactId: contactId || null,
        minionId: minionId || null,
        dueAt: dueMs,
        channelKind,
        appId: channelKind === 'connected_app' ? appId || null : null,
        recipientName: recipientName.trim() || null,
        recipientEmail: recipientEmail.trim(),
        subject: subject.trim(),
        body: body.trim(),
        attachmentItemIds: attachmentIds,
        markReadyForReview: false,
      });
      showToast('Follow-up draft scheduled on Calendar.');
      onCreated(created.followup.id);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Schedule customer follow-up">
      <div className="space-y-3">
        <p className="text-xs text-fg-secondary leading-relaxed">
          Creates one draft reminder linked across Calendar and CRM. Nothing is sent until you
          explicitly approve it.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor={dealSelectId} className="block text-[11px] font-semibold text-fg-primary">
              Linked deal (optional)
            </label>
            <select
              id={dealSelectId}
              value={dealId}
              onChange={(e) => handleDealChange(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">No deal</option>
              {openDeals.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={contactSelectId} className="block text-[11px] font-semibold text-fg-primary">
              Contact
            </label>
            <select
              id={contactSelectId}
              value={contactId}
              onChange={(e) => handleContactChange(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">Select contact…</option>
              {eligibleContacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                  {c.companyName ? ` (${c.companyName})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={dueInputId} className="block text-[11px] font-semibold text-fg-primary">
              Reminder date &amp; time
            </label>
            <input
              id={dueInputId}
              type="datetime-local"
              value={dueLocal}
              onChange={(e) => setDueLocal(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor={channelSelectId} className="block text-[11px] font-semibold text-fg-primary">
              Delivery destination
            </label>
            <select
              id={channelSelectId}
              value={channelKind === 'test_inbox' ? 'test_inbox' : `app:${appId}`}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'test_inbox') {
                  setChannelKind('test_inbox');
                  setAppId('');
                } else {
                  setChannelKind('connected_app');
                  setAppId(v.replace(/^app:/, ''));
                }
              }}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="test_inbox">Local Test Inbox (safe default)</option>
              {liveConnectedApps.map((a) => (
                <option key={a.id} value={`app:${a.id}`}>
                  {a.name} (Connected app)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={emailInputId} className="block text-[11px] font-semibold text-fg-primary">
              Recipient email
            </label>
            <input
              id={emailInputId}
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="sarah@northstar.studio"
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor={botSelectId} className="block text-[11px] font-semibold text-fg-primary">
              Assigned bot (optional)
            </label>
            <select
              id={botSelectId}
              value={minionId}
              onChange={(e) => setMinionId(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">Owner only</option>
              {minions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {roleNameById.get(m.roleId) ?? m.roleId}
                </option>
              ))}
            </select>
          </div>
        </div>

        {companies.length > 0 && !companyId ? (
          <label className="block space-y-1 text-xs">
            <span className="block text-[11px] font-semibold text-fg-primary">Company (optional)</span>
            <select
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">No company</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="space-y-1">
          <label htmlFor={subjectInputId} className="block text-[11px] font-semibold text-fg-primary">
            Subject
          </label>
          <input
            id={subjectInputId}
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Northstar Studio pricing follow-up"
            className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={bodyInputId} className="block text-[11px] font-semibold text-fg-primary">
            Draft message
          </label>
          <textarea
            id={bodyInputId}
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Hi Sarah, sharing the updated proposal and pricing options for your review…"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        {libraryItems.length > 0 ? (
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold text-fg-primary">
              Pin Library files (optional)
            </span>
            <div className="max-h-28 overflow-y-auto rounded-lg border border-border-subtle bg-canvas p-2 space-y-1">
              {libraryItems.map((item) => {
                const checked = attachmentIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className="flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setAttachmentIds((prev) =>
                            checked ? prev.filter((x) => x !== item.id) : [...prev, item.id],
                          )
                        }
                      />
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span className="font-mono text-[10px] text-fg-secondary">
                      v{item.currentVersion ?? 1}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-subtle">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="action" size="sm" disabled={busy} onClick={() => void handleSubmit()}>
            Schedule follow-up
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---- Local Test Inbox Modal ----

export interface TestInboxModalProps {
  open: boolean;
  deliveries: CrmFollowupDelivery[];
  onClose: () => void;
  onSelectFollowup: (followupId: string) => void;
}

export function TestInboxModal({
  open,
  deliveries,
  onClose,
  onSelectFollowup,
}: TestInboxModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="Local Test Inbox">
      <div data-testid="crm-test-inbox-modal" className="space-y-3">
        <div className="rounded-xl border border-border-strong bg-surface-2 px-3 py-2 text-xs text-fg-secondary flex items-center justify-between gap-2">
          <span>
            Safe local delivery sink — approved test messages are recorded here and{' '}
            <strong className="text-fg-primary">never leave your computer</strong>.
          </span>
          <span className="shrink-0 font-mono text-[11px] font-semibold text-fg-primary">
            {deliveries.length} {deliveries.length === 1 ? 'message' : 'messages'}
          </span>
        </div>

        {deliveries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-strong bg-canvas p-6 text-center space-y-1.5">
            <Inbox className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
            <p className="text-xs font-semibold text-fg-primary">Test Inbox is empty</p>
            <p className="text-[11px] text-fg-secondary">
              Approve and deliver a follow-up draft to inspect the exact message and attachments
              recorded here.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[55vh] overflow-y-auto mbots-scroll pr-1">
            {deliveries.map((del) => (
              <article
                key={del.id}
                data-test-inbox-delivery={del.id}
                className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-border-strong bg-surface-2 px-2 py-px font-mono text-[9.5px] font-semibold text-fg-primary">
                        Delivered · draft v{del.draftRevision}
                      </span>
                      <span className="font-mono text-[10px] text-fg-muted">
                        {formatConsentSnapshot(del.consentSnapshot)}
                      </span>
                    </div>
                    <h4 className="text-xs font-semibold text-fg-primary">{del.subject}</h4>
                    <p className="font-mono text-[10.5px] text-fg-secondary">
                      To:{' '}
                      {del.recipientName
                        ? `${del.recipientName} <${del.recipientEmail}>`
                        : del.recipientEmail}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-[10px] text-fg-muted">
                      {formatDateTime(del.deliveredAt)}
                    </span>
                    <IconButton
                      aria-label={`Open follow-up ${del.subject}`}
                      size="sm"
                      onClick={() => {
                        onClose();
                        onSelectFollowup(del.followupId);
                      }}
                    >
                      <ArrowLeft className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>

                <p className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-xs text-fg-primary whitespace-pre-wrap leading-relaxed">
                  {del.body}
                </p>

                {del.attachments.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {del.attachments.map((att) => (
                      <span
                        key={att.libraryItemId}
                        className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-[10.5px] text-fg-primary"
                      >
                        <FileText className="h-3 w-3 text-fg-muted" aria-hidden="true" />
                        <span>{att.titleSnapshot}</span>
                        <span className="font-mono text-[9.5px] text-fg-secondary">
                          v{att.versionNumber}
                        </span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
