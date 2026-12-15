import { useEffect, useRef, useState, type ReactElement, type Ref } from 'react';
import { Bell, Pencil, Plus, Trash2 } from 'lucide-react';
import { formatApiError, type CliProviderId } from '../lib/api';
import {
  formatBudgetUnits,
  formatMicrosForInput,
  parseTokenStringToUnits,
  parseUsdStringToMicros,
  type BudgetInput,
  type BudgetMetric,
  type BudgetPatch,
  type BudgetPeriod,
  type BudgetProgress,
  type BudgetScopeKind,
  type BudgetSourceMode,
  type ProviderHistoryAccess,
} from '../lib/usageApi';
import { useMinionsStore } from '../stores/minionsStore';
import { PROVIDER_LABELS } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Button, LedMeter, Modal, cn } from '../ui';

export interface UsageBudgetsPanelProps {
  budgets: BudgetProgress[];
  loading: boolean;
  error: string | null;
  accounts: ProviderHistoryAccess[];
  sectionRef?: Ref<HTMLElement>;
  onSaveBudget: (payload: {
    id?: string;
    input?: BudgetInput;
    patch?: BudgetPatch;
  }) => Promise<BudgetProgress>;
  onDeleteBudget: (id: string) => Promise<void>;
  onRetry: () => void;
}

const PROVIDERS: CliProviderId[] = ['codex', 'claude', 'opencode', 'antigravity'];

function formatDateShort(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function metricLabel(metric: BudgetMetric): string {
  if (metric === 'tokens') return 'Measured tokens';
  if (metric === 'estimated_usd') return 'Estimated USD';
  return 'Reported USD';
}

function statusBadge(status: BudgetProgress['status']): { label: string; tone: string } {
  switch (status) {
    case 'exceeded':
      return {
        label: 'Over limit',
        tone: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'warning':
      return {
        label: 'Warning reached',
        tone: 'border-border-strong bg-accent text-accent-fg',
      };
    case 'ok':
      return {
        label: 'On track',
        tone: 'border-border-subtle bg-subtle text-fg-primary',
      };
    case 'disabled':
      return {
        label: 'Disabled',
        tone: 'border-border-subtle bg-canvas text-fg-muted',
      };
    case 'unavailable':
      return {
        label: 'Target unavailable',
        tone: 'border-border-subtle bg-canvas text-fg-muted',
      };
    default:
      return {
        label: 'Unknown',
        tone: 'border-border-subtle bg-canvas text-fg-muted',
      };
  }
}

export function UsageBudgetsPanel({
  budgets,
  loading,
  error,
  accounts,
  sectionRef,
  onSaveBudget,
  onDeleteBudget,
  onRetry,
}: UsageBudgetsPanelProps): ReactElement {
  const minions = useMinionsStore((s) => s.minions);
  const showToast = useToastStore((s) => s.showToast);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetProgress | null>(null);
  const [scopeKind, setScopeKind] = useState<BudgetScopeKind>('workspace');
  const [scopeId, setScopeId] = useState<string>('');
  const [sourceMode, setSourceMode] = useState<BudgetSourceMode>('mbots');
  const [metric, setMetric] = useState<BudgetMetric>('estimated_usd');
  const [period, setPeriod] = useState<BudgetPeriod>('month');
  const [limitText, setLimitText] = useState<string>('50');
  const [warningText, setWarningText] = useState<string>('80');
  const [enabled, setEnabled] = useState<boolean>(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState<BudgetProgress | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const openerRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!editorOpen && !deleting && openerRef.current) {
      const target = openerRef.current;
      openerRef.current = null;
      requestAnimationFrame(() => {
        if (document.contains(target)) target.focus();
        else addButtonRef.current?.focus();
      });
    }
  }, [editorOpen, deleting]);

  const openCreate = () => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditing(null);
    setScopeKind('workspace');
    setScopeId('');
    setSourceMode('mbots');
    setMetric('estimated_usd');
    setPeriod('month');
    setLimitText('50');
    setWarningText('80');
    setEnabled(true);
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (b: BudgetProgress) => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditing(b);
    setScopeKind(b.scopeKind);
    setScopeId(b.scopeId);
    setSourceMode(b.sourceMode);
    setMetric(b.metric);
    setPeriod(b.period);
    setLimitText(
      b.metric === 'tokens' ? String(b.limitUnits) : formatMicrosForInput(b.limitUnits),
    );
    setWarningText(String(b.warningPercent));
    setEnabled(b.enabled);
    setFormError(null);
    setEditorOpen(true);
  };

  const handleScopeKindChange = (next: BudgetScopeKind) => {
    setScopeKind(next);
    setFormError(null);
    if (next === 'workspace') setScopeId('');
    else if (next === 'provider') setScopeId('codex');
    else if (next === 'account') setScopeId(accounts[0]?.accountId ?? '');
    else setScopeId(minions[0]?.id ?? '');
  };

  const handleSubmit = async () => {
    setFormError(null);
    const parsedLimit =
      metric === 'tokens'
        ? parseTokenStringToUnits(limitText)
        : parseUsdStringToMicros(limitText);
    if (parsedLimit === null) {
      setFormError(
        metric === 'tokens'
          ? 'Enter a whole positive number of tokens.'
          : 'Enter a positive USD amount with up to 6 decimal places (for example 50 or 12.50).',
      );
      return;
    }
    const warnNum = Number(warningText.trim());
    if (!Number.isInteger(warnNum) || warnNum < 1 || warnNum > 100) {
      setFormError('Warning threshold must be a whole percentage from 1% to 100%.');
      return;
    }
    if (!editing && scopeKind !== 'workspace' && !scopeId.trim()) {
      setFormError('Select a target for this budget.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await onSaveBudget({
          id: editing.id,
          patch: {
            limitUnits: parsedLimit,
            warningPercent: warnNum,
            enabled,
          },
        });
        showToast(`Updated budget for ${editing.label}`);
      } else {
        const created = await onSaveBudget({
          input: {
            scopeKind,
            scopeId: scopeKind === 'workspace' ? '' : scopeId.trim(),
            sourceMode,
            metric,
            period,
            limitUnits: parsedLimit,
            warningPercent: warnNum,
            enabled,
          },
        });
        showToast(`Saved budget for ${created.label}`);
      }
      setEditorOpen(false);
    } catch (err) {
      // Preserve edits on failure and display clear inline message.
      setFormError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (b: BudgetProgress) => {
    setTogglingId(b.id);
    try {
      await onSaveBudget({
        id: b.id,
        patch: {
          limitUnits: b.limitUnits,
          warningPercent: b.warningPercent,
          enabled: !b.enabled,
        },
      });
      showToast(b.enabled ? `Disabled budget for ${b.label}` : `Enabled budget for ${b.label}`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await onDeleteBudget(deleting.id);
      showToast(`Deleted budget for ${deleting.label}`);
      setDeleting(null);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <section
      ref={sectionRef}
      id="usage-budgets-section"
      tabIndex={-1}
      aria-label="Budgets and warnings"
      className="space-y-3 focus:outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">Budgets &amp; warnings</h2>
          <p className="text-xs text-fg-muted">
            Warn-only local budgets evaluated on each budget’s calendar period regardless of active chart filters. Work is never paused or blocked.
          </p>
        </div>
        <Button ref={addButtonRef} variant="primary" size="sm" onClick={openCreate}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add budget</span>
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink"
        >
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : null}

      {loading && budgets.length === 0 ? (
        <div className="rounded-xl border border-border-subtle bg-surface p-5 text-xs text-fg-muted">
          Loading budgets…
        </div>
      ) : budgets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center space-y-2">
          <Bell className="mx-auto h-5 w-5 text-fg-muted" aria-hidden="true" />
          <p className="text-sm font-semibold text-fg-primary">No budgets configured yet</p>
          <p className="text-xs text-fg-secondary max-w-md mx-auto">
            Set a daily or monthly spend or token warning for your workspace, a provider, an account, or a bot.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {budgets.map((b) => {
            const badge = statusBadge(b.status);
            const rawPct =
              b.usedUnits !== null && b.limitUnits > 0
                ? Math.round((b.usedUnits / b.limitUnits) * 1000) / 10
                : null;
            const partialCount = b.partialCount ?? 0;
            const incomplete =
              b.recordCount > 0 && (b.knownCount < b.recordCount || partialCount > 0);
            const meterTone =
              b.status === 'disabled' || b.status === 'unavailable'
                ? 'muted'
                : b.status === 'exceeded' || b.status === 'warning'
                  ? 'alert'
                  : 'neutral';
            const usedSummary =
              rawPct !== null
                ? `${Math.round(rawPct)}% used (${formatBudgetUnits(b.metric, b.usedUnits)} of ${formatBudgetUnits(b.metric, b.limitUnits)})`
                : 'Unknown — no known measurements yet';
            return (
              <article
                key={b.id}
                className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-2.5"
              >
                <div className="flex flex-col min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-semibold text-fg-primary truncate">{b.label}</h3>
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[11px] font-medium',
                          badge.tone,
                        )}
                      >
                        {badge.label}
                      </span>
                      <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] text-fg-secondary">
                        {b.period === 'day' ? 'Daily' : 'Monthly'} · {metricLabel(b.metric)}
                      </span>
                      <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[11px] text-fg-muted">
                        {b.sourceMode === 'all' ? 'M Bots + imported' : 'M Bots only'}
                      </span>
                    </div>
                    <p className="text-2xs text-fg-muted">
                      {formatDateShort(b.startsAt)} – resets {formatDateShort(b.resetsAt)} · Warn at{' '}
                      {b.warningPercent}% (warn-only)
                      {b.alertDismissed ? ' · Warning dismissed for this period' : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Edit budget for ${b.label}`}
                      onClick={() => openEdit(b)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={togglingId === b.id}
                      aria-label={`${b.enabled ? 'Disable' : 'Enable'} budget for ${b.label}`}
                      onClick={() => void handleToggleEnabled(b)}
                    >
                      {b.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      aria-label={`Delete budget for ${b.label}`}
                      onClick={() => {
                        openerRef.current =
                          document.activeElement instanceof HTMLElement
                            ? document.activeElement
                            : null;
                        setDeleting(b);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </Button>
                  </div>
                </div>

                {/* LED dot-matrix budget bar (used %, distinct from remaining quota) with warning threshold mark */}
                <div className="space-y-1.5">
                  <LedMeter
                    label={`${b.label} budget used`}
                    percent={rawPct}
                    valueText={usedSummary}
                    thresholdPercent={b.warningPercent}
                    tone={meterTone}
                    compact
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-fg-secondary">
                    <span>
                      Used:{' '}
                      <strong className="text-fg-primary">
                        {formatBudgetUnits(b.metric, b.usedUnits)}
                      </strong>{' '}
                      / {formatBudgetUnits(b.metric, b.limitUnits)}
                      {rawPct !== null ? ` (${Math.round(rawPct)}% used)` : ''}
                    </span>
                    <span>
                      {b.overageUnits > 0
                        ? `Over by ${formatBudgetUnits(b.metric, b.overageUnits)}`
                        : b.remainingUnits !== null
                          ? `${formatBudgetUnits(b.metric, b.remainingUnits)} remaining`
                          : 'No known measurements yet'}
                    </span>
                  </div>
                  {incomplete ? (
                    <p className="text-[11px] text-fg-muted">
                      {partialCount > 0
                        ? `Known subtotal covers ${b.knownCount} measured and ${partialCount} partial of ${b.recordCount} attempts in this period.`
                        : `Known subtotal covers ${b.knownCount} of ${b.recordCount} attempts in this period.`}
                    </p>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit budget modal */}
      <Modal
        open={editorOpen}
        onClose={() => {
          if (!saving) setEditorOpen(false);
        }}
        title={editing ? `Edit budget · ${editing.label}` : 'Add usage budget'}
        description="Warn only — crossing the threshold shows one in-app warning per calendar period and never pauses runs or changes models."
        size="lg"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditorOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleSubmit()}
              disabled={saving}
            >
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Save budget'}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5 text-xs">
          {!editing ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="font-medium text-fg-primary">Applies to</span>
                  <select
                    aria-label="Budget scope"
                    value={scopeKind}
                    onChange={(e) => handleScopeKindChange(e.target.value as BudgetScopeKind)}
                    className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="workspace">Whole workspace</option>
                    <option value="provider">One provider</option>
                    <option value="account">One AI account</option>
                    <option value="bot">One bot</option>
                  </select>
                </label>

                {scopeKind !== 'workspace' ? (
                  <label className="space-y-1 block">
                    <span className="font-medium text-fg-primary">Target</span>
                    <select
                      aria-label="Budget target"
                      value={scopeId}
                      onChange={(e) => setScopeId(e.target.value)}
                      className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {scopeKind === 'provider'
                        ? PROVIDERS.map((p) => (
                            <option key={p} value={p}>
                              {PROVIDER_LABELS[p]}
                            </option>
                          ))
                        : scopeKind === 'account'
                          ? accounts.map((a) => (
                              <option key={a.accountId} value={a.accountId}>
                                {a.accountName}
                              </option>
                            ))
                          : minions.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                    </select>
                  </label>
                ) : (
                  <div className="rounded-lg border border-border-subtle bg-subtle px-3 py-2 text-fg-secondary self-end">
                    Includes all computers recorded in this local ledger.
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="font-medium text-fg-primary">Measure</span>
                  <select
                    aria-label="Budget measurement"
                    value={metric}
                    onChange={(e) => {
                      const next = e.target.value as BudgetMetric;
                      setMetric(next);
                      setLimitText(next === 'tokens' ? '100000' : '50');
                    }}
                    className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="estimated_usd">Estimated USD</option>
                    <option value="reported_usd">Reported USD</option>
                    <option value="tokens">Measured tokens</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="font-medium text-fg-primary">Period</span>
                  <select
                    aria-label="Budget period"
                    value={period}
                    onChange={(e) => setPeriod(e.target.value as BudgetPeriod)}
                    className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="month">Monthly (local calendar month)</option>
                    <option value="day">Daily (local calendar day)</option>
                  </select>
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="font-medium text-fg-primary">Records included</span>
                <select
                  aria-label="Budget source"
                  value={sourceMode}
                  onChange={(e) => setSourceMode(e.target.value as BudgetSourceMode)}
                  className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="mbots">M Bots work only (default)</option>
                  <option value="all">Include already imported outside history</option>
                </select>
              </label>
            </>
          ) : (
            <div className="rounded-lg border border-border-subtle bg-subtle px-3 py-2 text-fg-secondary">
              <strong className="text-fg-primary">{editing.label}</strong> ·{' '}
              {editing.period === 'day' ? 'Daily' : 'Monthly'} · {metricLabel(editing.metric)} ·{' '}
              {editing.sourceMode === 'all' ? 'M Bots + imported' : 'M Bots only'}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="font-medium text-fg-primary">
                {metric === 'tokens' ? 'Token limit' : 'Budget limit (USD)'}
              </span>
              <input
                type="text"
                inputMode={metric === 'tokens' ? 'numeric' : 'decimal'}
                aria-label={metric === 'tokens' ? 'Token limit' : 'Budget limit (USD)'}
                value={limitText}
                onChange={(e) => {
                  setLimitText(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder={metric === 'tokens' ? '100000' : '50.00'}
                className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 font-mono text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>

            <label className="space-y-1 block">
              <span className="font-medium text-fg-primary">Warn at (%)</span>
              <input
                type="number"
                min={1}
                max={100}
                step={1}
                aria-label="Warn at (%)"
                value={warningText}
                onChange={(e) => {
                  setWarningText(e.target.value);
                  if (formError) setFormError(null);
                }}
                className="w-full rounded-lg border border-border-strong bg-canvas px-2.5 py-2 font-mono text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 pt-1 text-fg-primary cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-border-strong"
            />
            <span>Enabled</span>
          </label>

          {formError ? (
            <p role="alert" className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-danger-ink">
              {formError}
            </p>
          ) : null}
        </div>
      </Modal>

      {/* Delete confirmation modal */}
      <Modal
        open={Boolean(deleting)}
        onClose={() => {
          if (!deletingBusy) setDeleting(null);
        }}
        title={deleting ? `Delete budget for ${deleting.label}?` : 'Delete budget'}
        description="Removing this budget clears its warning history only. All M Bots usage records and imported history stay intact."
        size="md"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleting(null)} disabled={deletingBusy}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void handleConfirmDelete()}
              disabled={deletingBusy}
            >
              {deletingBusy ? 'Deleting…' : 'Delete budget'}
            </Button>
          </>
        }
      >
        <p className="text-xs text-fg-secondary">
          You can recreate a budget for this target at any time.
        </p>
      </Modal>
    </section>
  );
}
