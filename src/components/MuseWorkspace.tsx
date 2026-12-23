import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Bot,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  FolderOpen,
  Layers,
  LayoutGrid,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  PanelLeft,
  Pin,
  Plus,
  Send,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Trash2,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { formatApiError, type ActionApproval } from '../lib/api';
import type {
  CreateScheduleProposalPayload,
  HireBotProposalPayload,
  MuseCitation,
  MuseMessage,
  MuseTask,
} from '../lib/museApi';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { useMinionsStore } from '../stores/minionsStore';
import {
  ensureMuseEventSubscription,
  teardownMuseEventSubscription,
  useMuseStore,
} from '../stores/museStore';
import { useRolesStore } from '../stores/rolesStore';
import { useThemeStore } from '../stores/themeStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, DotText, IconButton, cn } from '../ui';
import { ActionApprovalCard } from './ActionApprovalCard';
import { MuseHeartbeatsPanel } from './MuseHeartbeatsPanel';
import { MuseMessengersModal } from './MuseMessengersModal';
import { MuseSpaceView } from './MuseSpaceView';
import { MuseVoiceModal } from './MuseVoiceModal';
import {
  isSpeechRecognitionSupported,
  startVoiceRecognition,
  type RecognitionHandle,
} from '../lib/museVoiceEngine';

export type MuseJumpTarget =
  | { kind: 'team'; minionId?: string }
  | { kind: 'crm'; dealId?: string }
  | { kind: 'library'; itemId?: string }
  | { kind: 'automations' }
  | { kind: 'briefing' }
  | { kind: 'apps'; appId?: string }
  | { kind: 'phone' };

export interface MuseWorkspaceProps {
  onSwitchToFull: (target?: MuseJumpTarget) => void;
  onManageApprovalPermissions?: (approval: ActionApproval) => void;
}

const STARTER_CARDS: ReadonlyArray<{
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
  icon: 'pulse' | 'team' | 'hire' | 'schedule';
}> = [
  {
    id: 'snapshot',
    title: 'Today at a glance',
    subtitle: 'Live CRM deals, active schedules, Library files, and approvals.',
    prompt: 'Give me a live summary of my business across CRM, schedules, and files.',
    icon: 'pulse',
  },
  {
    id: 'coordinate',
    title: 'Coordinate my team',
    subtitle: 'Delegate across specialist bots and combine their updates in one card.',
    prompt: "Coordinate my team to review open deals and prepare today's follow-up plan.",
    icon: 'team',
  },
  {
    id: 'hire',
    title: 'Hire a specialist bot',
    subtitle: 'Draft a tailored new bot proposal — nothing is hired until you approve.',
    prompt: 'Hire a new Marketing bot to draft our weekly customer updates.',
    icon: 'hire',
  },
  {
    id: 'schedule',
    title: 'Create a schedule',
    subtitle: 'Set up a recurring morning or weekly digest with your confirmation.',
    prompt: 'Schedule a weekday 9:00 AM pipeline digest for my team.',
    icon: 'schedule',
  },
];

function formatDollars(minor: number): string {
  const dollars = Math.trunc(minor / 100);
  return `$${dollars.toLocaleString('en-US')}`;
}

function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-fg-primary">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderFormattedText(content: string): ReactNode {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];

  const flushBullets = (keyPrefix: string) => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-ul`} className="my-1.5 space-y-1 pl-4 list-disc text-fg-primary">
        {bullets.map((b, i) => (
          <li key={i} className="text-[13px] leading-relaxed">
            {renderInlineBold(b)}
          </li>
        ))}
      </ul>,
    );
    bullets = [];
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      flushBullets(`b-${idx}`);
      return;
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
      bullets.push(trimmed.slice(2));
    } else {
      flushBullets(`p-${idx}`);
      blocks.push(
        <p key={`p-${idx}`} className="text-[13px] leading-relaxed text-fg-primary">
          {renderInlineBold(trimmed)}
        </p>,
      );
    }
  });
  flushBullets('end');
  return <div className="space-y-1.5">{blocks}</div>;
}

function statusPillMeta(status: string): { label: string; className: string } {
  switch (status) {
    case 'awaiting_approval':
      return {
        label: 'Needs approval',
        className: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'running':
    case 'planning':
      return {
        label: 'In progress',
        className: 'border-border-strong bg-subtle text-fg-primary',
      };
    case 'needs_review':
      return {
        label: 'Needs review',
        className: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'stopped':
    case 'declined':
      return {
        label: status === 'declined' ? 'Declined' : 'Stopped',
        className: 'border-border-subtle bg-subtle text-fg-secondary',
      };
    default:
      return {
        label: 'Completed',
        className: 'border-border-strong bg-subtle text-fg-primary',
      };
  }
}

interface TaskCardProps {
  task: MuseTask;
  busy: boolean;
  onStop: (taskId: string) => void;
  onResolveProposal: (taskId: string, decision: 'approve' | 'decline') => void;
  onJump: (target: MuseJumpTarget) => void;
}

function MuseTaskCard({
  task,
  busy,
  onStop,
  onResolveProposal,
  onJump,
}: TaskCardProps) {
  const pill = statusPillMeta(task.status);
  const isPendingProposal =
    task.proposalStatus === 'pending' &&
    (task.proposalKind === 'hire_bot' || task.proposalKind === 'create_schedule');
  const canStop =
    task.status === 'running' ||
    task.status === 'planning' ||
    (task.status === 'awaiting_approval' && !isPendingProposal);

  const hirePayload =
    task.proposalKind === 'hire_bot'
      ? (task.proposalPayload as unknown as Partial<HireBotProposalPayload>)
      : null;
  const schedulePayload =
    task.proposalKind === 'create_schedule'
      ? (task.proposalPayload as unknown as Partial<CreateScheduleProposalPayload>)
      : null;

  return (
    <div
      data-testid="muse-task-card"
      data-task-id={task.id}
      data-task-status={task.status}
      className="mt-2.5 rounded-xl border border-border-strong bg-canvas p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-fg-primary">
            {task.title}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide',
              pill.className,
            )}
          >
            {pill.label}
          </span>
          {canStop ? (
            <Button
              variant="ghost"
              size="sm"
              data-testid="muse-stop-task"
              disabled={busy}
              onClick={() => onStop(task.id)}
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              <span>Stop</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Ordered task / delegation steps */}
      {task.steps.length > 0 ? (
        <ol className="space-y-1.5">
          {task.steps.map((step) => {
            const StepIcon =
              step.status === 'completed'
                ? CheckCircle2
                : step.status === 'awaiting_approval'
                  ? ShieldAlert
                  : step.status === 'declined' || step.status === 'stopped'
                    ? XCircle
                    : Loader2;
            return (
              <li
                key={step.id}
                data-testid="muse-task-step"
                className="flex items-start gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
              >
                <StepIcon
                  className={cn(
                    'mt-0.5 h-3.5 w-3.5 shrink-0',
                    step.status === 'awaiting_approval'
                      ? 'text-danger-ink'
                      : step.status === 'completed'
                        ? 'text-fg-primary'
                        : 'text-fg-secondary',
                  )}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-medium text-fg-primary">
                      {step.title}
                    </span>
                    <span className="font-mono text-[10px] text-fg-secondary">
                      {step.computerName || 'This computer'}
                    </span>
                  </div>
                  {step.detail ? (
                    <p className="mt-0.5 text-[11px] leading-snug text-fg-secondary">
                      {step.detail}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      {/* Owner-approved Hire Bot Proposal Card */}
      {hirePayload ? (
        <div
          data-testid="muse-proposal-card"
          data-proposal-kind="hire_bot"
          data-proposal-status={task.proposalStatus ?? 'pending'}
          className="rounded-lg border border-border-strong bg-surface p-3 space-y-2.5"
        >
          <div className="flex items-center gap-3">
            <Avatar
              characterId={(hirePayload.characterId as MinionCharacterId) || 'mochi'}
              paletteId={(hirePayload.paletteId as MinionPaletteId) || 'mint'}
              expression={isPendingProposal ? 'waiting' : 'idle'}
              staticFace
              size="md"
              name={hirePayload.name || 'New bot'}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-fg-primary">
                {hirePayload.name || 'New specialist'} · {hirePayload.roleName || 'Specialist'}
              </div>
              {hirePayload.instructions ? (
                <p className="mt-0.5 text-[11px] text-fg-secondary line-clamp-2">
                  {hirePayload.instructions}
                </p>
              ) : null}
            </div>
          </div>

          {isPendingProposal ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                data-testid="muse-approve-proposal"
                disabled={busy}
                onClick={() => onResolveProposal(task.id, 'approve')}
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busy ? 'Hiring…' : 'Approve & Hire'}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-testid="muse-decline-proposal"
                disabled={busy}
                onClick={() => onResolveProposal(task.id, 'decline')}
              >
                <span>Decline</span>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary">
              <span>{task.summaryText}</span>
              {task.proposalStatus === 'approved' ? (
                <button
                  type="button"
                  onClick={() => onJump({ kind: 'team' })}
                  className="inline-flex items-center gap-1 font-medium text-fg-primary underline underline-offset-2 hover:opacity-80"
                >
                  <span>Open in Team</span>
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* Owner-approved Create Schedule Proposal Card */}
      {schedulePayload ? (
        <div
          data-testid="muse-proposal-card"
          data-proposal-kind="create_schedule"
          data-proposal-status={task.proposalStatus ?? 'pending'}
          className="rounded-lg border border-border-strong bg-surface p-3 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-subtle text-fg-primary">
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-fg-primary">
                {schedulePayload.name || 'Scheduled brief'}
              </div>
              <div className="mt-0.5 text-[11px] text-fg-secondary">
                {schedulePayload.cadenceLabel || schedulePayload.scheduleKind || 'Weekdays'} at{' '}
                {schedulePayload.scheduleTime || '09:00'} · Run by{' '}
                {schedulePayload.minionName || 'your team'}
              </div>
            </div>
          </div>

          {isPendingProposal ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                data-testid="muse-approve-proposal"
                disabled={busy}
                onClick={() => onResolveProposal(task.id, 'approve')}
              >
                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busy ? 'Saving…' : 'Approve & Schedule'}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-testid="muse-decline-proposal"
                disabled={busy}
                onClick={() => onResolveProposal(task.id, 'decline')}
              >
                <span>Decline</span>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary">
              <span>{task.summaryText}</span>
              {task.proposalStatus === 'approved' ? (
                <button
                  type="button"
                  onClick={() => onJump({ kind: 'automations' })}
                  className="inline-flex items-center gap-1 font-medium text-fg-primary underline underline-offset-2 hover:opacity-80"
                >
                  <span>Open Schedules</span>
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {task.status === 'needs_review' ? (
        <div className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-subtle px-2.5 py-2 text-xs text-danger-ink">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{task.summaryText}</span>
        </div>
      ) : null}
    </div>
  );
}

export function MuseWorkspace({
  onSwitchToFull,
  onManageApprovalPermissions,
}: MuseWorkspaceProps) {
  const overview = useMuseStore((s) => s.overview);
  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const activeSpaceId = useMuseStore((s) => s.activeSpaceId);
  const messagesByThreadId = useMuseStore((s) => s.messagesByThreadId);
  const sending = useMuseStore((s) => s.sending);
  const busyTaskId = useMuseStore((s) => s.busyTaskId);
  const busySpaceId = useMuseStore((s) => s.busySpaceId);
  const busyHeartbeatId = useMuseStore((s) => s.busyHeartbeatId);
  const voiceConfig = useMuseStore((s) => s.voiceConfig);
  const busyVoice = useMuseStore((s) => s.busyVoice);
  const messengersOverview = useMuseStore((s) => s.messengersOverview);
  const busyMessenger = useMuseStore((s) => s.busyMessenger);
  const latestPairingCode = useMuseStore((s) => s.latestPairingCode);
  const error = useMuseStore((s) => s.error);
  const loadOverview = useMuseStore((s) => s.loadOverview);
  const loadVoiceConfig = useMuseStore((s) => s.loadVoiceConfig);
  const updateVoiceConfig = useMuseStore((s) => s.updateVoiceConfig);
  const setVoiceApiKey = useMuseStore((s) => s.setVoiceApiKey);
  const loadMessengersOverview = useMuseStore((s) => s.loadMessengersOverview);
  const updateMessengerConfig = useMuseStore((s) => s.updateMessengerConfig);
  const setMessengerSecret = useMuseStore((s) => s.setMessengerSecret);
  const createPairingCode = useMuseStore((s) => s.createPairingCode);
  const revokeMessenger = useMuseStore((s) => s.revokeMessenger);
  const dispatchMessengerApproval = useMuseStore((s) => s.dispatchMessengerApproval);
  const simulateMessengerInbound = useMuseStore((s) => s.simulateMessengerInbound);
  const selectThread = useMuseStore((s) => s.selectThread);
  const openSpace = useMuseStore((s) => s.openSpace);
  const createThread = useMuseStore((s) => s.createThread);
  const deleteThread = useMuseStore((s) => s.deleteThread);
  const togglePinThread = useMuseStore((s) => s.togglePinThread);
  const sendMessage = useMuseStore((s) => s.sendMessage);
  const stopTask = useMuseStore((s) => s.stopTask);
  const resolveProposal = useMuseStore((s) => s.resolveProposal);
  const createSpaceFromPrompt = useMuseStore((s) => s.createSpaceFromPrompt);
  const toggleSpacePin = useMuseStore((s) => s.toggleSpacePin);
  const deleteSpace = useMuseStore((s) => s.deleteSpace);
  const toggleChecklistItem = useMuseStore((s) => s.toggleChecklistItem);
  const saveHeartbeat = useMuseStore((s) => s.saveHeartbeat);
  const setHeartbeatEnabled = useMuseStore((s) => s.setHeartbeatEnabled);
  const deleteHeartbeat = useMuseStore((s) => s.deleteHeartbeat);
  const runHeartbeatNow = useMuseStore((s) => s.runHeartbeatNow);
  const acknowledgeHeartbeatRun = useMuseStore((s) => s.acknowledgeHeartbeatRun);

  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const livePendingApprovals = useAppsStore((s) => s.pendingApprovals);
  const resolvedTheme = useThemeStore((s) => s.resolved);
  const setTheme = useThemeStore((s) => s.setTheme);
  const showToast = useToastStore((s) => s.showToast);

  const [draft, setDraft] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true,
  );
  const [activityOpen, setActivityOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'team' | 'heartbeats'>('team');
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [spacePrompt, setSpacePrompt] = useState('');
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [messengersModalOpen, setMessengersModalOpen] = useState(false);
  const [dictating, setDictating] = useState(false);
  const dictateRef = useRef<RecognitionHandle | null>(null);
  const streamEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    void loadOverview();
    void loadVoiceConfig();
    void loadMessengersOverview();
    void ensureMuseEventSubscription();
    return () => {
      dictateRef.current?.abort();
      dictateRef.current = null;
      teardownMuseEventSubscription();
    };
  }, [loadMessengersOverview, loadOverview, loadVoiceConfig]);

  const messages: MuseMessage[] = useMemo(
    () => (activeThreadId ? messagesByThreadId[activeThreadId] ?? [] : []),
    [activeThreadId, messagesByThreadId],
  );

  const tasksById = useMemo(() => {
    const map = new Map<string, MuseTask>();
    for (const t of overview?.recentTasks ?? []) {
      map.set(t.id, t);
    }
    return map;
  }, [overview?.recentTasks]);

  // Merge live pending approvals from appsStore (reactive in browser + Tauri) with overview.
  const pendingApprovals = useMemo(() => {
    const map = new Map<string, ActionApproval>();
    for (const a of overview?.pendingApprovals ?? []) {
      if (a.status === 'pending') map.set(a.id, a);
    }
    for (const a of livePendingApprovals) {
      if (a.status === 'pending') map.set(a.id, a);
    }
    return Array.from(map.values());
  }, [livePendingApprovals, overview?.pendingApprovals]);

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r.name])),
    [roles],
  );

  useEffect(() => {
    if (messages.length > 0) {
      streamEndRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'end' });
    }
  }, [messages.length]);

  const handleSend = useCallback(
    async (textOverride?: string) => {
      const value = (textOverride ?? draft).trim();
      if (!value || sending) return;
      if (!textOverride) setDraft('');
      try {
        await sendMessage(value);
      } catch (err) {
        showToast(formatApiError(err));
      }
    },
    [draft, sendMessage, sending, showToast],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  };

  const handleResolveProposal = useCallback(
    async (taskId: string, decision: 'approve' | 'decline') => {
      try {
        const res = await resolveProposal(taskId, decision);
        showToast(res.note);
      } catch (err) {
        showToast(formatApiError(err));
      }
    },
    [resolveProposal, showToast],
  );

  const handleStopTask = useCallback(
    async (taskId: string) => {
      try {
        await stopTask(taskId);
        showToast('Task stopped.');
      } catch (err) {
        showToast(formatApiError(err));
      }
    },
    [showToast, stopTask],
  );

  const handleCitationClick = useCallback(
    (citation: MuseCitation) => {
      if (citation.kind === 'space' && citation.id) {
        openSpace(citation.id);
        return;
      }
      if (citation.kind === 'crm') {
        onSwitchToFull({ kind: 'crm', dealId: citation.id ?? undefined });
      } else if (citation.kind === 'library') {
        onSwitchToFull({ kind: 'library', itemId: citation.id ?? undefined });
      } else if (citation.kind === 'schedule') {
        onSwitchToFull({ kind: 'automations' });
      } else if (citation.kind === 'bot') {
        onSwitchToFull({ kind: 'team', minionId: citation.id ?? undefined });
      } else {
        onSwitchToFull({ kind: 'team' });
      }
    },
    [onSwitchToFull, openSpace],
  );

  const handleCreateSpace = useCallback(async () => {
    const clean = spacePrompt.trim();
    if (!clean) return;
    try {
      const created = await createSpaceFromPrompt(clean);
      setSpacePrompt('');
      setNewSpaceOpen(false);
      showToast(`Pinned "${created.title}" to Spaces.`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  }, [createSpaceFromPrompt, showToast, spacePrompt]);

  const handleRunHeartbeatNow = useCallback(
    async (heartbeatId: string) => {
      try {
        const res = await runHeartbeatNow(heartbeatId);
        if (res.stayedQuiet) {
          showToast(`${res.heartbeat.name}: all calm — stayed quiet.`);
        } else if (res.run) {
          showToast(`${res.heartbeat.name}: ${res.run.headline}`);
        }
      } catch (err) {
        showToast(formatApiError(err));
      }
    },
    [runHeartbeatNow, showToast],
  );

  const handleActOnHeartbeat = useCallback(
    async (prompt: string, runId: string) => {
      await acknowledgeHeartbeatRun(runId).catch(() => {});
      openSpace(null);
      await handleSend(prompt);
    },
    [acknowledgeHeartbeatRun, handleSend, openSpace],
  );

  const handleToggleDictation = useCallback(() => {
    if (dictating) {
      dictateRef.current?.stop();
      dictateRef.current = null;
      setDictating(false);
      return;
    }
    if (!isSpeechRecognitionSupported()) {
      setVoiceModalOpen(true);
      showToast('Opened Live Voice mode — type or connect a microphone there.');
      return;
    }
    const handle = startVoiceRecognition({
      lang: voiceConfig?.language ?? 'en-US',
      continuous: false,
      onInterim: (text) => setDraft(text),
      onFinal: (text) => {
        setDraft((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
        setDictating(false);
        composerRef.current?.focus();
      },
      onError: (msg) => {
        setDictating(false);
        showToast(msg);
      },
      onEnd: () => {
        dictateRef.current = null;
        setDictating(false);
      },
    });
    if (handle) {
      dictateRef.current = handle;
      setDictating(true);
    }
  }, [dictating, showToast, voiceConfig?.language]);

  const spaces = useMemo(() => overview?.spaces ?? [], [overview?.spaces]);
  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) ?? null : null),
    [activeSpaceId, spaces],
  );
  const heartbeats = useMemo(() => overview?.heartbeats ?? [], [overview?.heartbeats]);
  const unreadHeartbeatRuns = useMemo(
    () => overview?.unreadHeartbeatRuns ?? [],
    [overview?.unreadHeartbeatRuns],
  );

  const pulse = overview?.pulse;
  const needsYouCount =
    pendingApprovals.length +
    (pulse?.pendingProposalsCount ?? 0) +
    unreadHeartbeatRuns.length;

  return (
    <div
      data-testid="muse-workspace"
      className="flex h-full w-full flex-col overflow-hidden bg-canvas text-fg-primary"
    >
      {/* Top Bar */}
      <header className="h-12 shrink-0 border-b border-border-subtle bg-sidebar px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <IconButton
            aria-label={sidebarOpen ? 'Hide conversations' : 'Show conversations'}
            aria-expanded={sidebarOpen}
            size="sm"
            onClick={() => setSidebarOpen((prev) => !prev)}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </IconButton>

          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface"
            >
              <span className="h-2 w-2 rounded-full bg-danger" />
            </span>
            <DotText text="M MUSE" className="text-xs font-semibold tracking-wider text-fg-primary" />
            <span className="hidden sm:inline-flex items-center rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-fg-secondary">
              Simple Mode
            </span>
          </div>
        </div>

        {/* Live Pulse Strip (desktop) */}
        <div className="hidden min-[900px]:flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSwitchToFull({ kind: 'team' })}
            className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary hover:border-border-strong hover:text-fg-primary transition-colors duration-fast"
          >
            <Bot className="h-3 w-3" aria-hidden="true" />
            <span>
              {pulse?.teamCount ?? minions.length}{' '}
              {(pulse?.teamCount ?? minions.length) === 1 ? 'bot' : 'bots'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onSwitchToFull({ kind: 'crm' })}
            className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary hover:border-border-strong hover:text-fg-primary transition-colors duration-fast"
          >
            <Users className="h-3 w-3" aria-hidden="true" />
            <span>
              {pulse?.openDealsCount ?? 0}{' '}
              {(pulse?.openDealsCount ?? 0) === 1 ? 'deal' : 'deals'}
              {(pulse?.openDealsValueMinor ?? 0) > 0
                ? ` · ${formatDollars(pulse?.openDealsValueMinor ?? 0)}`
                : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onSwitchToFull({ kind: 'automations' })}
            className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary hover:border-border-strong hover:text-fg-primary transition-colors duration-fast"
          >
            <CalendarClock className="h-3 w-3" aria-hidden="true" />
            <span>
              {pulse?.activeSchedulesCount ?? 0}{' '}
              {(pulse?.activeSchedulesCount ?? 0) === 1 ? 'schedule' : 'schedules'}
            </span>
          </button>
          {needsYouCount > 0 ? (
            <span
              data-testid="muse-needs-you-badge"
              className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2.5 py-1 text-[11px] font-semibold text-danger-ink"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-danger" aria-hidden="true" />
              <span>{needsYouCount} needs you</span>
            </span>
          ) : null}
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative">
            <IconButton
              aria-label="Open Telegram and WhatsApp messaging"
              title="Telegram & WhatsApp"
              size="sm"
              data-testid="muse-open-messengers"
              onClick={() => {
                void loadMessengersOverview();
                setMessengersModalOpen(true);
              }}
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
            </IconButton>
            {(messengersOverview?.telegram.paired || messengersOverview?.whatsapp.paired) ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-fg-primary ring-2 ring-sidebar"
              />
            ) : null}
          </div>

          <IconButton
            aria-label="Open Live Voice conversation"
            title="Live Voice mode"
            size="sm"
            data-testid="muse-open-voice"
            onClick={() => {
              dictateRef.current?.stop();
              setDictating(false);
              setVoiceModalOpen(true);
            }}
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
          </IconButton>

          <div className="relative">
            <IconButton
              aria-label="Open Heartbeats"
              size="sm"
              data-testid="muse-open-heartbeats"
              onClick={() => {
                setDrawerTab('heartbeats');
                setActivityOpen((prev) => (drawerTab === 'heartbeats' ? !prev : true));
              }}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
            </IconButton>
            {unreadHeartbeatRuns.length > 0 ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-danger ring-2 ring-sidebar"
              />
            ) : null}
          </div>

          <IconButton
            aria-label={activityOpen ? 'Hide team and activity' : 'Show team and activity'}
            aria-expanded={activityOpen}
            size="sm"
            data-testid="muse-toggle-activity"
            onClick={() => {
              setDrawerTab('team');
              setActivityOpen((prev) => (drawerTab === 'team' ? !prev : true));
            }}
          >
            <Activity className="h-4 w-4" aria-hidden="true" />
          </IconButton>

          <IconButton
            aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            size="sm"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </IconButton>

          <Button
            variant="secondary"
            size="sm"
            data-testid="switch-to-full-mode"
            aria-label="Switch to Full M Bots workspace"
            onClick={() => onSwitchToFull()}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Full M Bots</span>
          </Button>
        </div>
      </header>

      {/* Main Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Collapsible Conversations & Quick Links Sidebar */}
        {sidebarOpen ? (
          <aside
            aria-label="M Muse conversations"
            className="w-[228px] shrink-0 h-full border-r border-border-subtle bg-sidebar flex flex-col min-h-0"
          >
            <div className="p-2.5 border-b border-border-subtle">
              <Button
                variant="primary"
                size="sm"
                data-testid="muse-new-chat"
                className="w-full justify-center"
                onClick={() => {
                  void createThread().then(() => composerRef.current?.focus());
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New conversation</span>
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto mbots-scroll p-2 space-y-4">
              {needsYouCount > 0 ? (
                <section aria-label="Items needing your attention">
                  <div className="px-2 pb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Needs you
                  </div>
                  <div className="rounded-lg border border-danger-border bg-danger-subtle px-2.5 py-2 text-xs text-danger-ink">
                    {pendingApprovals.length > 0 ? (
                      <div>
                        {pendingApprovals.length} external{' '}
                        {pendingApprovals.length === 1 ? 'action' : 'actions'} awaiting approval
                      </div>
                    ) : null}
                    {(pulse?.pendingProposalsCount ?? 0) > 0 ? (
                      <div>
                        {pulse?.pendingProposalsCount}{' '}
                        {pulse?.pendingProposalsCount === 1 ? 'proposal' : 'proposals'} ready to
                        review
                      </div>
                    ) : null}
                    {unreadHeartbeatRuns.length > 0 ? (
                      <div>
                        {unreadHeartbeatRuns.length}{' '}
                        {unreadHeartbeatRuns.length === 1 ? 'heartbeat alert' : 'heartbeat alerts'}
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}

              <section aria-label="Pinned spaces">
                <div className="px-2 pb-1 flex items-center justify-between gap-1">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Spaces ({spaces.length})
                  </span>
                  <button
                    type="button"
                    data-testid="muse-new-space-btn"
                    aria-label="Create new Space"
                    onClick={() => setNewSpaceOpen((prev) => !prev)}
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>New</span>
                  </button>
                </div>

                {newSpaceOpen ? (
                  <div className="mb-2 rounded-lg border border-border-strong bg-surface p-2 space-y-1.5">
                    <input
                      type="text"
                      data-testid="muse-space-prompt-input"
                      aria-label="Describe what this Space should track"
                      placeholder="e.g. Sales deals & approvals"
                      value={spacePrompt}
                      onChange={(e) => setSpacePrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleCreateSpace();
                        }
                      }}
                      className="w-full rounded-md border border-border-subtle bg-canvas px-2 py-1 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setNewSpaceOpen(false);
                          setSpacePrompt('');
                        }}
                      >
                        <span>Cancel</span>
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="muse-space-create-submit"
                        disabled={busySpaceId === 'new' || !spacePrompt.trim()}
                        onClick={() => void handleCreateSpace()}
                      >
                        <span>Build Space</span>
                      </Button>
                    </div>
                  </div>
                ) : null}

                {spaces.length === 0 ? (
                  <div className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-[11px] leading-snug text-fg-secondary">
                    Pin live tracker cards for deals, schedules, or approvals. Click{' '}
                    <strong className="font-semibold text-fg-primary">+ New</strong> or ask M Muse
                    to build a Space.
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {spaces.map((space) => {
                      const active = space.id === activeSpaceId;
                      return (
                        <li key={space.id} className="group flex items-center gap-1">
                          <button
                            type="button"
                            data-testid="muse-space-item"
                            onClick={() => openSpace(space.id)}
                            className={cn(
                              'flex-1 min-w-0 flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors duration-fast',
                              active
                                ? 'bg-accent text-accent-fg font-medium'
                                : 'text-fg-primary hover:bg-hover',
                            )}
                          >
                            <Layers className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                            <span className="truncate flex-1">{space.title}</span>
                            {space.badgeCount > 0 ? (
                              <span
                                className={cn(
                                  'shrink-0 rounded-full px-1.5 py-px font-mono text-[9.5px] font-semibold',
                                  active
                                    ? 'bg-accent-fg/15 text-accent-fg'
                                    : 'border border-border-subtle bg-surface text-fg-primary',
                                )}
                              >
                                {space.badgeCount}
                              </span>
                            ) : null}
                          </button>
                          <button
                            type="button"
                            aria-label={space.pinned ? `Unpin ${space.title}` : `Pin ${space.title}`}
                            onClick={() => void toggleSpacePin(space.id)}
                            className="p-1 rounded text-fg-secondary opacity-70 hover:opacity-100 hover:bg-hover hover:text-fg-primary"
                          >
                            <Pin className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section aria-label="Recent conversations">
                <div className="px-2 pb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                  Recent
                </div>
                {(overview?.threads.length ?? 0) === 0 ? (
                  <p className="px-2 py-1 text-xs text-fg-secondary">
                    Start a conversation or pick a starter card.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {overview?.threads.map((thread) => {
                      const active = thread.id === activeThreadId;
                      return (
                        <li key={thread.id} className="group flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void selectThread(thread.id)}
                            className={cn(
                              'flex-1 min-w-0 flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors duration-fast',
                              active
                                ? 'bg-accent text-accent-fg font-medium'
                                : 'text-fg-primary hover:bg-hover',
                            )}
                          >
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                            <span className="truncate flex-1">{thread.title}</span>
                            {thread.pinned ? (
                              <Pin className="h-3 w-3 shrink-0" aria-label="Pinned" />
                            ) : null}
                          </button>
                          <button
                            type="button"
                            aria-label={thread.pinned ? `Unpin ${thread.title}` : `Pin ${thread.title}`}
                            onClick={() => void togglePinThread(thread.id)}
                            className="p-1 rounded text-fg-secondary opacity-70 hover:opacity-100 hover:bg-hover hover:text-fg-primary"
                          >
                            <Pin className="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${thread.title}`}
                            onClick={() => void deleteThread(thread.id)}
                            className="p-1 rounded text-fg-secondary opacity-70 hover:opacity-100 hover:bg-hover hover:text-danger-ink"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            {/* Quick Open in Full M Bots */}
            <div className="border-t border-border-subtle p-2 space-y-1">
              <div className="px-2 pb-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                Open workspace
              </div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onSwitchToFull({ kind: 'crm' })}
                  className="flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover"
                >
                  <Briefcase className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">CRM</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchToFull({ kind: 'library' })}
                  className="flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover"
                >
                  <FolderOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Library</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchToFull({ kind: 'automations' })}
                  className="flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover"
                >
                  <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Schedules</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchToFull({ kind: 'briefing' })}
                  className="flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover"
                >
                  <Sun className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Briefing</span>
                </button>
              </div>
              <button
                type="button"
                data-testid="muse-open-phone-access"
                onClick={() => onSwitchToFull({ kind: 'phone' })}
                className="w-full flex items-center justify-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover"
              >
                <Smartphone className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Mobile App · Phone Access</span>
              </button>
            </div>
          </aside>
        ) : null}

        {/* Central Assistant Stage */}
        <main
          aria-label="M Muse assistant"
          className="flex-1 min-w-0 h-full flex flex-col bg-canvas overflow-hidden"
        >
          <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-4 py-4 sm:px-6">
            {activeSpace ? (
              <MuseSpaceView
                space={activeSpace}
                busy={busySpaceId === activeSpace.id}
                onBack={() => openSpace(null)}
                onTogglePin={(id) => void toggleSpacePin(id)}
                onDelete={(id) => void deleteSpace(id)}
                onToggleChecklistItem={(wid, iid) => void toggleChecklistItem(wid, iid)}
                onAskAboutSpace={(prompt) => {
                  openSpace(null);
                  void handleSend(prompt);
                }}
                onJump={onSwitchToFull}
              />
            ) : (
            <div className="mx-auto w-full max-w-3xl space-y-4">
              {error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
                >
                  {error}
                </div>
              ) : null}

              {/* Proactive Unread Heartbeat Alerts */}
              {unreadHeartbeatRuns.length > 0 ? (
                <section
                  aria-label="Proactive heartbeat updates"
                  data-testid="muse-heartbeat-alerts"
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                      Proactive Heartbeat update
                    </h2>
                    <span className="font-mono text-[11px] text-danger-ink font-semibold">
                      {unreadHeartbeatRuns.length} unread
                    </span>
                  </div>
                  {unreadHeartbeatRuns.slice(0, 2).map((run) => (
                    <div
                      key={run.id}
                      data-testid="muse-heartbeat-alert-card"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-danger-ink">
                          <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{run.heartbeatName} · {run.headline}</span>
                        </div>
                        {run.detail ? (
                          <p className="mt-0.5 text-[11px] text-danger-ink/90">{run.detail}</p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {run.actionPrompt ? (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => void handleActOnHeartbeat(run.actionPrompt, run.id)}
                          >
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            <span>Handle</span>
                          </Button>
                        ) : null}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void acknowledgeHeartbeatRun(run.id)}
                        >
                          <span>Dismiss</span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}

              {/* Inline Pending Connected App Approvals */}
              {pendingApprovals.length > 0 ? (
                <section
                  aria-label="Pending action approvals"
                  data-testid="muse-pending-approvals"
                  className="space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                      Action waiting for your approval
                    </h2>
                    <span className="font-mono text-[11px] text-danger-ink font-semibold">
                      {pendingApprovals.length} pending
                    </span>
                  </div>
                  {pendingApprovals.map((approval) => (
                    <ActionApprovalCard
                      key={approval.id}
                      approval={approval}
                      onManagePermissions={onManageApprovalPermissions}
                    />
                  ))}
                </section>
              ) : null}

              {messages.length === 0 ? (
                <div
                  className={cn(
                    pendingApprovals.length > 0 ? 'py-2 space-y-4' : 'py-4 sm:py-8 space-y-6',
                  )}
                >
                  <div className="text-center space-y-2 max-w-xl mx-auto">
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                      <Sparkles className="h-3 w-3 text-danger" aria-hidden="true" />
                      <span>M Muse · M-World Orchestrator</span>
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-fg-primary">
                      What can we handle today?
                    </h1>
                    <p className="text-sm leading-relaxed text-fg-secondary">
                      Ask M Muse directly, or let it coordinate your specialist bots across CRM,
                      Library, Calendar, Schedules, and Connected Apps.
                    </p>
                  </div>

                  {/* Compact mobile/narrow pulse strip */}
                  <div className="flex flex-wrap items-center justify-center gap-2 min-[900px]:hidden">
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary">
                      <Bot className="h-3 w-3" aria-hidden="true" />
                      {pulse?.teamCount ?? minions.length} bots
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary">
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {pulse?.openDealsCount ?? 0} open deals
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary">
                      <CalendarClock className="h-3 w-3" aria-hidden="true" />
                      {pulse?.activeSchedulesCount ?? 0} schedules
                    </span>
                  </div>

                  {/* 4 Starter Intent Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {STARTER_CARDS.map((card) => {
                      const CardIcon =
                        card.icon === 'pulse'
                          ? Sparkles
                          : card.icon === 'team'
                            ? Users
                            : card.icon === 'hire'
                              ? UserPlus
                              : CalendarClock;
                      return (
                        <button
                          key={card.id}
                          type="button"
                          data-testid={`muse-starter-${card.id}`}
                          disabled={sending}
                          onClick={() => void handleSend(card.prompt)}
                          className="group flex flex-col items-start gap-1.5 rounded-xl border border-border-subtle bg-surface p-3.5 text-left transition-colors duration-fast hover:border-border-strong hover:bg-hover disabled:opacity-50"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-sm font-semibold text-fg-primary">
                              <CardIcon className="h-4 w-4 text-fg-secondary group-hover:text-fg-primary" aria-hidden="true" />
                              <span>{card.title}</span>
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-fg-secondary opacity-60 group-hover:opacity-100" aria-hidden="true" />
                          </div>
                          <p className="text-xs leading-relaxed text-fg-secondary">
                            {card.subtitle}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-4" data-testid="muse-message-list">
                  {messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const task = msg.taskId ? tasksById.get(msg.taskId) ?? null : null;
                    const modeLabel =
                      msg.mode === 'orchestrated'
                        ? 'Team orchestration'
                        : msg.mode === 'proposal'
                          ? 'Proposal'
                          : 'Direct';
                    return (
                      <article
                        key={msg.id}
                        data-testid={isUser ? 'muse-user-message' : 'muse-assistant-message'}
                        className={cn(
                          'flex flex-col',
                          isUser ? 'items-end' : 'items-start',
                        )}
                      >
                        <div
                          className={cn(
                            'rounded-2xl border px-4 py-3 max-w-[92%] sm:max-w-[86%]',
                            isUser
                              ? 'border-accent bg-accent text-accent-fg'
                              : 'border-border-subtle bg-surface text-fg-primary',
                          )}
                        >
                          {!isUser ? (
                            <div className="mb-1.5 flex items-center gap-2">
                              <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
                              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                                M Muse · {modeLabel}
                              </span>
                            </div>
                          ) : null}

                          {isUser ? (
                            <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
                              {msg.content}
                            </p>
                          ) : (
                            renderFormattedText(msg.content)
                          )}

                          {task ? (
                            <MuseTaskCard
                              task={task}
                              busy={busyTaskId === task.id}
                              onStop={(id) => void handleStopTask(id)}
                              onResolveProposal={(id, d) => void handleResolveProposal(id, d)}
                              onJump={onSwitchToFull}
                            />
                          ) : null}

                          {!isUser && msg.citations.length > 0 ? (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pt-2 border-t border-border-subtle">
                              {msg.citations.map((cit, i) => (
                                <button
                                  key={`${cit.kind}-${cit.id ?? i}`}
                                  type="button"
                                  onClick={() => handleCitationClick(cit)}
                                  className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:border-border-strong hover:text-fg-primary transition-colors duration-fast"
                                >
                                  <span>{cit.label}</span>
                                  <span className="text-[10px] opacity-75">· {cit.detail}</span>
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                  <div ref={streamEndRef} />
                </div>
              )}
            </div>
            )}
          </div>

          {/* Bottom Composer */}
          <div className="shrink-0 border-t border-border-subtle bg-sidebar px-4 py-3 sm:px-6">
            <div className="mx-auto w-full max-w-3xl">
              <div className="flex items-end gap-2 rounded-xl border border-border-strong bg-surface p-2 focus-within:ring-2 focus-within:ring-accent/30">
                <textarea
                  ref={composerRef}
                  rows={1}
                  data-testid="muse-composer-input"
                  aria-label="Message M Muse"
                  placeholder="Ask M Muse, coordinate bots, hire, or schedule…"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  className="flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-fg-primary placeholder:text-fg-secondary focus:outline-none max-h-32"
                />
                <IconButton
                  aria-label={dictating ? 'Stop voice dictation' : 'Dictate message with voice'}
                  title={dictating ? 'Stop dictating' : 'Push-to-talk dictation'}
                  size="sm"
                  data-testid="muse-dictate-btn"
                  onClick={handleToggleDictation}
                  className={cn(dictating && 'bg-danger-subtle text-danger-ink border border-danger-border')}
                >
                  {dictating ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </IconButton>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="muse-send-button"
                  disabled={sending || !draft.trim()}
                  onClick={() => void handleSend()}
                >
                  {sending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Send</span>
                </Button>
              </div>
              <p className="mt-1.5 text-center text-[11px] text-fg-secondary">
                M Muse stays local-first and always asks for your approval before external actions,
                hiring a bot, or starting a schedule.
              </p>
            </div>
          </div>
        </main>

        {/* Right Collapsible Activity, Team & Heartbeats Drawer */}
        {activityOpen ? (
          <aside
            aria-label="M-world team, tasks, and heartbeats"
            data-testid="muse-activity-drawer"
            className="w-[272px] shrink-0 h-full border-l border-border-subtle bg-sidebar flex flex-col min-h-0"
          >
            <div className="h-11 shrink-0 border-b border-border-subtle px-2.5 flex items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-lg border border-border-subtle bg-surface p-0.5">
                <button
                  type="button"
                  data-testid="muse-drawer-tab-team"
                  aria-pressed={drawerTab === 'team'}
                  onClick={() => setDrawerTab('team')}
                  className={cn(
                    'rounded-md px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                    drawerTab === 'team'
                      ? 'bg-accent text-accent-fg'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  Team
                </button>
                <button
                  type="button"
                  data-testid="muse-drawer-tab-heartbeats"
                  aria-pressed={drawerTab === 'heartbeats'}
                  onClick={() => setDrawerTab('heartbeats')}
                  className={cn(
                    'rounded-md px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                    drawerTab === 'heartbeats'
                      ? 'bg-accent text-accent-fg'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  Heartbeats{unreadHeartbeatRuns.length > 0 ? ` (${unreadHeartbeatRuns.length})` : ''}
                </button>
              </div>
              <IconButton
                aria-label="Close team and activity drawer"
                size="sm"
                onClick={() => setActivityOpen(false)}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            </div>

            <div className="flex-1 overflow-y-auto mbots-scroll p-3 space-y-4">
              {drawerTab === 'heartbeats' ? (
                <MuseHeartbeatsPanel
                  heartbeats={heartbeats}
                  unreadRuns={unreadHeartbeatRuns}
                  busyHeartbeatId={busyHeartbeatId}
                  onAddStarter={(input) => {
                    void saveHeartbeat(input)
                      .then((hb) => showToast(`Added "${hb.name}" Heartbeat.`))
                      .catch((err) => showToast(formatApiError(err)));
                  }}
                  onToggleEnabled={(id, enabled) => {
                    void setHeartbeatEnabled(id, enabled).catch((err) =>
                      showToast(formatApiError(err)),
                    );
                  }}
                  onRunNow={(id) => void handleRunHeartbeatNow(id)}
                  onDelete={(id) => {
                    void deleteHeartbeat(id)
                      .then(() => showToast('Heartbeat removed.'))
                      .catch((err) => showToast(formatApiError(err)));
                  }}
                  onDismissRun={(runId) => void acknowledgeHeartbeatRun(runId)}
                  onActOnRun={(prompt, runId) => void handleActOnHeartbeat(prompt, runId)}
                />
              ) : (
                <>
              <section aria-label="Your bots">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Your M-world bots ({minions.length})
                  </span>
                </div>
                {minions.length === 0 ? (
                  <p className="text-xs text-fg-secondary">
                    No bots hired yet. Ask M Muse to hire your first specialist.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {minions.map((m) => (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => onSwitchToFull({ kind: 'team', minionId: m.id })}
                          className="w-full flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-left hover:border-border-strong hover:bg-hover transition-colors duration-fast"
                        >
                          <Avatar
                            characterId={m.characterId}
                            paletteId={m.paletteId}
                            expression="idle"
                            staticFace
                            size="sm"
                            name={m.name}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-fg-primary">
                              {m.name}
                            </div>
                            <div className="truncate text-[11px] text-fg-secondary">
                              {roleNameById.get(m.roleId) ?? m.roleId}
                            </div>
                          </div>
                          <ArrowUpRight className="h-3 w-3 shrink-0 text-fg-secondary" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-label="Recent M Muse tasks">
                <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                  Recent tasks ({overview?.recentTasks.length ?? 0})
                </div>
                {(overview?.recentTasks.length ?? 0) === 0 ? (
                  <p className="text-xs text-fg-secondary">
                    Orchestrated tasks and proposals appear here with full step history.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {overview?.recentTasks.slice(0, 8).map((task) => {
                      const pill = statusPillMeta(task.status);
                      return (
                        <li
                          key={task.id}
                          className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-medium text-fg-primary">
                              {task.title}
                            </span>
                            <span
                              className={cn(
                                'shrink-0 rounded-full border px-1.5 py-px font-mono text-[9px] font-medium uppercase',
                                pill.className,
                              )}
                            >
                              {pill.label}
                            </span>
                          </div>
                          {task.summaryText ? (
                            <p className="text-[11px] text-fg-secondary line-clamp-2">
                              {task.summaryText}
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
                </>
              )}
            </div>
          </aside>
        ) : null}
      </div>

      <MuseVoiceModal
        open={voiceModalOpen}
        config={voiceConfig}
        busyConfig={busyVoice}
        sending={sending}
        messages={messages}
        onClose={() => setVoiceModalOpen(false)}
        onSendVoiceTurn={async (text) => {
          openSpace(null);
          const res = await sendMessage(text);
          return res.assistantMessage;
        }}
        onUpdateConfig={async (input) => {
          try {
            await updateVoiceConfig(input);
          } catch (err) {
            showToast(formatApiError(err));
          }
        }}
        onSaveApiKey={async (provider, key) => {
          try {
            await setVoiceApiKey(provider, key);
            showToast(key ? 'Provider key saved to your OS vault.' : 'Provider key cleared.');
          } catch (err) {
            showToast(formatApiError(err));
          }
        }}
      />

      <MuseMessengersModal
        open={messengersModalOpen}
        overview={messengersOverview}
        busy={busyMessenger}
        latestPairingCode={latestPairingCode}
        onClose={() => setMessengersModalOpen(false)}
        onUpdateConfig={async (input) => {
          await updateMessengerConfig(input);
        }}
        onSaveSecret={async (platform, secret) => {
          await setMessengerSecret(platform, secret);
          showToast(secret ? 'Token saved to your OS vault.' : 'Token cleared from OS vault.');
        }}
        onCreatePairingCode={async (platform) => {
          try {
            const code = await createPairingCode(platform);
            showToast(`6-digit ${platform === 'telegram' ? 'Telegram' : 'WhatsApp'} pairing code ready.`);
            return code;
          } catch (err) {
            showToast(formatApiError(err));
            return null;
          }
        }}
        onRevoke={async (platform) => {
          try {
            await revokeMessenger(platform);
            showToast('Paired account revoked immediately.');
          } catch (err) {
            showToast(formatApiError(err));
          }
        }}
        onDispatchApproval={async (input) => {
          return dispatchMessengerApproval(input);
        }}
        onSimulateInbound={async (platform, senderId, senderName, text) => {
          return simulateMessengerInbound(platform, senderId, senderName, text);
        }}
      />
    </div>
  );
}
