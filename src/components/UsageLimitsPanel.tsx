import {
  lazy,
  Suspense,
  useMemo,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import {
  AlertTriangle,
  Bell,
  Gauge,
  Laptop,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { CliProviderId } from '../lib/api';
import { plainText } from '../lib/ownerText';
import { formatRelativeTime } from '../lib/starterPrompts';
import {
  formatBudgetUnits,
  type BudgetAlert,
  type BudgetInput,
  type BudgetPatch,
  type BudgetProgress,
  type CollapsedQuotaLimit,
  type ProviderHistoryAccess,
} from '../lib/usageApi';
import { PROVIDER_LABELS } from '../stores/providersStore';
import { Button, DotText, LedMeter, cn } from '../ui';

const UsageBudgetsPanel = lazy(() =>
  import('./UsageBudgetsPanel').then((m) => ({ default: m.UsageBudgetsPanel })),
);

export interface UsageLimitsPanelProps {
  limits: CollapsedQuotaLimit[];
  accounts: ProviderHistoryAccess[];
  busyAccountIds: Record<string, boolean>;
  budgets: BudgetProgress[];
  budgetsLoading: boolean;
  budgetsError: string | null;
  alerts: BudgetAlert[];
  alertsError?: string | null;
  dashboardError?: string | null;
  budgetCheckError?: string | null;
  budgetsSectionRef: Ref<HTMLElement>;
  onRefreshQuota: (row: ProviderHistoryAccess) => Promise<void>;
  onSaveBudget: (payload: {
    id?: string;
    input?: BudgetInput;
    patch?: BudgetPatch;
  }) => Promise<BudgetProgress>;
  onDeleteBudget: (id: string) => Promise<void>;
  onAcknowledgeAlert: (id: string) => Promise<void>;
  onRetryAll: () => void;
}

function supportsQuotaCheck(providerId: CliProviderId): boolean {
  return providerId === 'codex' || providerId === 'antigravity';
}

function formatResetTime(ts: number | null): string | null {
  if (!ts) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return null;
  }
}

function formatDateOnly(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function UsageLimitsPanel({
  limits,
  accounts,
  busyAccountIds,
  budgets,
  budgetsLoading,
  budgetsError,
  alerts,
  alertsError,
  dashboardError,
  budgetCheckError,
  budgetsSectionRef,
  onRefreshQuota,
  onSaveBudget,
  onDeleteBudget,
  onAcknowledgeAlert,
  onRetryAll,
}: UsageLimitsPanelProps): ReactElement {
  const [dismissingAlertId, setDismissingAlertId] = useState<string | null>(null);

  const groupedLimits = useMemo(() => {
    const order: CliProviderId[] = ['antigravity', 'codex', 'claude', 'opencode'];
    const map = new Map<CliProviderId, CollapsedQuotaLimit[]>();
    for (const lim of limits) {
      const pid = lim.providerId;
      const list = map.get(pid) ?? [];
      list.push(lim);
      map.set(pid, list);
    }
    return order
      .map((pid) => ({ providerId: pid, items: map.get(pid) ?? [] }))
      .filter((g) => g.items.length > 0);
  }, [limits]);

  const refreshableLocalAccounts = useMemo(
    () => accounts.filter((a) => supportsQuotaCheck(a.providerId)),
    [accounts],
  );

  const handleDismiss = async (id: string) => {
    setDismissingAlertId(id);
    try {
      await onAcknowledgeAlert(id);
    } finally {
      setDismissingAlertId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Active budget warnings (non-blocking, one status region, dismiss once per period) */}
      {alerts.length > 0 ? (
        <section
          role="status"
          aria-live="polite"
          aria-label="Active budget warnings"
          className="rounded-xl border border-border-strong bg-surface p-3.5 space-y-2.5"
        >
          <div className="flex items-center gap-2">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--action-red)] text-white"
              aria-hidden="true"
            >
              <Bell className="h-3.5 w-3.5" />
            </span>
            <p className="text-xs font-semibold text-fg-primary">
              {alerts.length === 1
                ? '1 budget warning reached (warn-only)'
                : `${alerts.length} budget warnings reached (warn-only)`}
            </p>
          </div>
          <div className="space-y-2">
            {alerts.map((alert) => {
              const p = alert.progress;
              const partialCount = p.partialCount ?? 0;
              const incomplete =
                p.recordCount > 0 && (p.knownCount < p.recordCount || partialCount > 0);
              const coverage = incomplete
                ? partialCount > 0
                  ? ` · Known subtotal (${p.knownCount} measured, ${partialCount} partial of ${p.recordCount})`
                  : ` · Known subtotal (${p.knownCount} of ${p.recordCount} attempts)`
                : '';
              return (
                <div
                  key={alert.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-fg-primary">
                      {p.label}:{' '}
                      <span className="font-mono">
                        {formatBudgetUnits(p.metric, p.usedUnits)} /{' '}
                        {formatBudgetUnits(p.metric, p.limitUnits)}
                      </span>{' '}
                      ({p.warningPercent}% warning)
                    </p>
                    <p className="text-2xs text-fg-muted">
                      Resets {formatDateOnly(p.resetsAt)}
                      {coverage}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={dismissingAlertId === alert.id}
                    aria-label={`Dismiss warning for ${p.label}`}
                    onClick={() => void handleDismiss(alert.id)}
                  >
                    {dismissingAlertId === alert.id ? 'Dismissing…' : 'Dismiss'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {dashboardError || alertsError || budgetCheckError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{dashboardError ?? alertsError ?? budgetCheckError}</span>
          </span>
          <Button variant="secondary" size="sm" onClick={onRetryAll}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* Paired Subscription Limits & Spend Budgets (stacked Subscription Limits first on narrow viewports) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Subscription Limits */}
        <section
          aria-label="Subscription limits"
          className="xl:col-span-7 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-fg-primary">Subscription limits</h2>
              <p className="text-xs text-fg-muted">
                Latest reported remaining allowance per verified subscription window. Refresh supported local accounts manually.
              </p>
            </div>
            {refreshableLocalAccounts.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {refreshableLocalAccounts.map((acct) => {
                  const busy = Boolean(busyAccountIds[acct.accountId]);
                  const hasDuplicateProvider =
                    refreshableLocalAccounts.filter((other) => other.providerId === acct.providerId)
                      .length > 1;
                  const label = hasDuplicateProvider
                    ? acct.accountName
                    : (PROVIDER_LABELS[acct.providerId] ?? acct.accountName);
                  return (
                    <Button
                      key={acct.accountId}
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      aria-label={`Refresh quota for ${acct.accountName}`}
                      onClick={() => void onRefreshQuota(acct)}
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span className="max-w-[180px] truncate">Refresh {label}</span>
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {groupedLimits.length === 0 ? (
            <div className="rounded-xl border border-border-subtle bg-surface px-4 py-4 text-xs text-fg-muted">
              No matching accounts for the selected environment, provider, or account filters.
            </div>
          ) : (
            <div className="space-y-4">
              {groupedLimits.map((group) => (
                <div key={group.providerId} className="space-y-2">
                  <div className="flex items-center gap-2 px-0.5 text-fg-primary">
                    <Gauge className="h-4 w-4 shrink-0 text-fg-secondary" aria-hidden="true" />
                    <h3 className="font-mono text-sm font-semibold tracking-tight">
                      {PROVIDER_LABELS[group.providerId] ?? group.providerId}
                    </h3>
                  </div>

                  <div className="space-y-2.5">
                    {group.items.map((lim) => {
                      const resetText = formatResetTime(lim.resetsAt);
                      const checkedText =
                        lim.capturedAt && lim.capturedAt > 0
                          ? formatRelativeTime(lim.capturedAt)
                          : null;
                      const isAvailable =
                        lim.status === 'available' && lim.remainingPercent !== null;
                      const remPct = isAvailable ? Math.round(lim.remainingPercent!) : null;
                      const isLow = remPct !== null && remPct <= 25;
                      const isMultiComputer =
                        lim.sharedVerified &&
                        new Set(lim.members.map((m) => m.computerId)).size > 1;
                      const statusLabel =
                        lim.status === 'expired'
                          ? 'Expired'
                          : lim.status === 'error'
                            ? 'Check failed'
                            : 'Unknown';

                      return (
                        <article
                          key={lim.id}
                          className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold text-fg-primary">
                                  {lim.windowLabel}
                                </span>
                                {lim.planLabel ? (
                                  <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                                    {lim.planLabel}
                                  </span>
                                ) : null}
                              </div>

                              {isAvailable && remPct !== null ? (
                                <div className="flex items-baseline gap-2 pt-0.5">
                                  <span
                                    className={cn(
                                      isLow ? 'text-[var(--action-red)]' : 'text-fg-primary',
                                    )}
                                  >
                                    <DotText
                                      text={`${remPct}%`}
                                      label={`${remPct}% remaining`}
                                      height={24}
                                    />
                                  </span>
                                  <span className="font-mono text-xs text-fg-secondary">left</span>
                                </div>
                              ) : (
                                <span
                                  className={cn(
                                    'inline-flex rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium',
                                    lim.status === 'error'
                                      ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                      : 'border-border-subtle bg-canvas text-fg-muted',
                                  )}
                                >
                                  {statusLabel}
                                </span>
                              )}
                            </div>

                            <div className="text-right font-mono text-[11px] text-fg-muted space-y-0.5">
                              {resetText ? <p>Resets {resetText}</p> : null}
                              <p>
                                {isAvailable && lim.usedPercent !== null
                                  ? `${Math.round(lim.usedPercent)}% used · `
                                  : ''}
                                {checkedText
                                  ? `Checked ${checkedText}`
                                  : 'Observation time unavailable'}
                              </p>
                            </div>
                          </div>

                          {/* LED dot-matrix remaining allowance meter — ONLY numeric meter when status === 'available' */}
                          <LedMeter
                            label={`${PROVIDER_LABELS[lim.providerId] ?? lim.providerId} ${lim.windowLabel} remaining`}
                            percent={isAvailable ? lim.remainingPercent : null}
                            valueText={
                              isAvailable && remPct !== null
                                ? `${remPct}% remaining${lim.usedPercent !== null ? ` (${Math.round(lim.usedPercent)}% used)` : ''}`
                                : `${statusLabel} — ${plainText(lim.note ?? 'Remaining allowance is unavailable.')}`
                            }
                            tone={isLow ? 'alert' : 'neutral'}
                          />

                          {isAvailable && lim.note ? (
                            <p className="text-[11px] text-fg-muted">{plainText(lim.note)}</p>
                          ) : null}

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-secondary">
                            {isMultiComputer ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-canvas px-2 py-0.5 text-[10px] font-medium text-fg-primary">
                                <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>
                                  Shared subscription across {lim.members.length} accounts
                                </span>
                              </span>
                            ) : !lim.sharedVerified ? (
                              <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[10px] text-fg-muted">
                                Shared account unverified
                              </span>
                            ) : null}
                            {lim.members.map((m) => (
                              <span
                                key={`${m.computerId}:${m.accountId}`}
                                className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[10px] text-fg-secondary"
                              >
                                <Laptop className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {m.accountName} ({m.computerLabel})
                                </span>
                              </span>
                            ))}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Spend Budgets & Warnings */}
        <div className="xl:col-span-5">
          <Suspense
            fallback={
              <div className="rounded-xl border border-border-subtle bg-surface p-5 text-xs text-fg-muted">
                Loading budgets…
              </div>
            }
          >
            <UsageBudgetsPanel
              budgets={budgets}
              loading={budgetsLoading}
              error={budgetsError}
              accounts={accounts}
              sectionRef={budgetsSectionRef}
              onSaveBudget={onSaveBudget}
              onDeleteBudget={onDeleteBudget}
              onRetry={onRetryAll}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
