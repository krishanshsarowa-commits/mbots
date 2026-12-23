import {
  Bell,
  CheckCircle2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  VolumeX,
} from 'lucide-react';
import type {
  MuseHeartbeat,
  MuseHeartbeatKind,
  MuseHeartbeatRun,
  SaveMuseHeartbeatInput,
} from '../lib/museApi';
import { Button, cn } from '../ui';

export interface MuseHeartbeatsPanelProps {
  heartbeats: MuseHeartbeat[];
  unreadRuns: MuseHeartbeatRun[];
  busyHeartbeatId: string | null;
  onAddStarter: (input: SaveMuseHeartbeatInput) => void;
  onToggleEnabled: (heartbeatId: string, enabled: boolean) => void;
  onRunNow: (heartbeatId: string) => void;
  onDelete: (heartbeatId: string) => void;
  onDismissRun: (runId: string) => void;
  onActOnRun: (prompt: string, runId: string) => void;
}

const STARTER_HEARTBEATS: ReadonlyArray<{
  kind: MuseHeartbeatKind;
  name: string;
  description: string;
  intervalMinutes: number;
}> = [
  {
    kind: 'approval_nudge',
    name: 'Approval nudge',
    description: 'Only pings when an external action or proposal is waiting.',
    intervalMinutes: 30,
  },
  {
    kind: 'stale_deals',
    name: 'Sales pipeline watch',
    description: 'Surfaces active open CRM deals and follow-up priorities.',
    intervalMinutes: 60,
  },
  {
    kind: 'morning_pulse',
    name: 'Morning pulse',
    description: 'Quiet check-in covering deals, approvals, and schedules.',
    intervalMinutes: 120,
  },
  {
    kind: 'budget_watch',
    name: 'Budget watch',
    description: 'Stays silent unless a usage budget threshold is crossed.',
    intervalMinutes: 60,
  },
];

export function MuseHeartbeatsPanel({
  heartbeats,
  unreadRuns,
  busyHeartbeatId,
  onAddStarter,
  onToggleEnabled,
  onRunNow,
  onDelete,
  onDismissRun,
  onActOnRun,
}: MuseHeartbeatsPanelProps) {
  const existingKinds = new Set(heartbeats.map((h) => h.kind));

  return (
    <div data-testid="muse-heartbeats-panel" className="space-y-4">
      <div className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-[11px] leading-snug text-fg-secondary">
        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
          <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Quiet when calm</span>
        </div>
        <p className="mt-0.5">
          Heartbeats stay off until you enable them, and stay silent whenever everything looks clear.
        </p>
      </div>

      {/* Unread Proactive Updates */}
      {unreadRuns.length > 0 ? (
        <section aria-label="Unread heartbeat alerts" className="space-y-2">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-danger-ink">
            Needs attention ({unreadRuns.length})
          </div>
          {unreadRuns.map((run) => (
            <div
              key={run.id}
              data-testid="muse-hb-drawer-alert"
              className="rounded-lg border border-danger-border bg-danger-subtle p-2.5 space-y-2"
            >
              <div>
                <div className="text-xs font-semibold text-danger-ink">{run.headline}</div>
                {run.detail ? (
                  <p className="mt-0.5 text-[11px] text-danger-ink/90">{run.detail}</p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {run.actionPrompt ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onActOnRun(run.actionPrompt, run.id)}
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Ask M Muse</span>
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="muse-hb-dismiss"
                  onClick={() => onDismissRun(run.id)}
                >
                  <span>Dismiss</span>
                </Button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {/* Configured Heartbeats */}
      <section aria-label="Configured heartbeats" className="space-y-2">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
          Your heartbeats ({heartbeats.length})
        </div>
        {heartbeats.length === 0 ? (
          <p className="text-xs text-fg-secondary">
            None enabled yet. Add a starter check below.
          </p>
        ) : (
          <ul className="space-y-2">
            {heartbeats.map((hb) => {
              const busy = busyHeartbeatId === hb.id;
              const statusLabel =
                hb.lastStatus === 'attention'
                  ? 'Attention'
                  : hb.lastStatus === 'calm'
                    ? 'Calm'
                    : 'Idle';
              return (
                <li
                  key={hb.id}
                  data-testid="muse-heartbeat-card"
                  data-heartbeat-kind={hb.kind}
                  data-heartbeat-status={hb.lastStatus}
                  className="rounded-lg border border-border-subtle bg-surface p-2.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Bell className="h-3 w-3 shrink-0 text-fg-secondary" aria-hidden="true" />
                        <span className="truncate text-xs font-semibold text-fg-primary">
                          {hb.name}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-fg-secondary">
                        Every {hb.intervalMinutes} min · {hb.quietWhenCalm ? 'Quiet when calm' : 'Always report'}
                      </div>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase',
                        hb.lastStatus === 'attention'
                          ? 'border-danger-border bg-danger-subtle text-danger-ink'
                          : 'border-border-subtle bg-canvas text-fg-secondary',
                      )}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  {hb.lastSummary ? (
                    <p className="flex items-center gap-1 text-[11px] text-fg-secondary">
                      <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{hb.lastSummary}</span>
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-border-subtle">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={hb.enabled}
                      data-testid="muse-hb-toggle"
                      disabled={busy}
                      onClick={() => onToggleEnabled(hb.id, !hb.enabled)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors duration-fast',
                        hb.enabled
                          ? 'border-accent bg-accent text-accent-fg'
                          : 'border-border-strong bg-canvas text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      <span>{hb.enabled ? 'On' : 'Off'}</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="muse-hb-run-now"
                        disabled={busy}
                        onClick={() => onRunNow(hb.id)}
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        <span>Run now</span>
                      </Button>
                      <button
                        type="button"
                        aria-label={`Remove ${hb.name}`}
                        disabled={busy}
                        onClick={() => onDelete(hb.id)}
                        className="p-1 rounded text-fg-secondary hover:bg-hover hover:text-danger-ink"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Starter Heartbeat Presets */}
      <section aria-label="Starter heartbeats" className="space-y-1.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
          Add a starter check
        </div>
        <div className="space-y-1.5">
          {STARTER_HEARTBEATS.filter((s) => !existingKinds.has(s.kind)).map((starter) => (
            <button
              key={starter.kind}
              type="button"
              data-testid={`muse-add-hb-${starter.kind}`}
              disabled={busyHeartbeatId === 'new'}
              onClick={() =>
                onAddStarter({
                  name: starter.name,
                  kind: starter.kind,
                  description: starter.description,
                  intervalMinutes: starter.intervalMinutes,
                  quietWhenCalm: true,
                  enabled: true,
                })
              }
              className="w-full flex items-start justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-left hover:border-border-strong hover:bg-hover transition-colors duration-fast"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-fg-primary">{starter.name}</div>
                <div className="text-[11px] leading-snug text-fg-secondary">
                  {starter.description}
                </div>
              </div>
              <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
