import { useEffect, useId, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Globe, Save, ShieldCheck } from 'lucide-react';
import {
  formatApiError,
  type Automation,
  type DeliveryMode,
  type Minion,
  type ScheduleKind,
  type StarterAutomationTemplate,
} from '../lib/api';
import { useAutomationsStore } from '../stores/automationsStore';
import { useBrowserStore } from '../stores/browserStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Modal, cn } from '../ui';
import { formatScheduleSummary, WEEKDAYS } from '../lib/scheduleFormat';

export interface AutomationEditorModalProps {
  open: boolean;
  minions: Minion[];
  editing?: Automation | null;
  template?: StarterAutomationTemplate | null;
  defaultMinionId?: string | null;
  onClose: () => void;
}

export function AutomationEditorModal({
  open,
  minions,
  editing,
  template,
  defaultMinionId,
  onClose,
}: AutomationEditorModalProps) {
  const roles = useRolesStore((s) => s.roles);
  const workflowsByMinionId = useBrowserStore((s) => s.workflowsByMinionId);
  const loadBrowserData = useBrowserStore((s) => s.loadBrowserData);
  const browserLoaded = useBrowserStore((s) => s.loaded);
  const saveAutomationItem = useAutomationsStore((s) => s.saveAutomationItem);
  const showToast = useToastStore((s) => s.showToast);

  const minionSelectId = useId();
  const nameInputId = useId();
  const promptInputId = useId();
  const timeInputId = useId();
  const intervalSelectId = useId();
  const monthDayId = useId();
  const workflowSelectId = useId();
  const deliverySelectId = useId();
  const termsInputId = useId();
  const checkNoteId = useId();

  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles]);

  const pickDefaultMinion = () => {
    if (editing) return editing.minionId;
    if (defaultMinionId && minions.some((m) => m.id === defaultMinionId)) return defaultMinionId;
    if (template) {
      const match = minions.find((m) => m.roleId === template.roleHint);
      if (match) return match.id;
    }
    return minions[0]?.id ?? '';
  };

  const [minionId, setMinionId] = useState<string>(pickDefaultMinion);
  const [name, setName] = useState<string>(editing?.name ?? template?.name ?? '');
  const [prompt, setPrompt] = useState<string>(editing?.prompt ?? template?.prompt ?? '');
  const [scheduleKind, setScheduleKind] = useState<ScheduleKind>(
    editing?.scheduleKind ?? template?.scheduleKind ?? 'weekdays',
  );
  const [scheduleTime, setScheduleTime] = useState<string>(
    editing?.scheduleTime ?? template?.scheduleTime ?? '07:30',
  );
  const [scheduleDays, setScheduleDays] = useState<number[]>(
    editing?.scheduleDays ?? template?.scheduleDays ?? [1],
  );
  const [intervalHours, setIntervalHours] = useState<number>(editing?.intervalHours ?? 4);
  const [workflowId, setWorkflowId] = useState<string>(editing?.workflowId ?? '');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(
    editing?.deliveryMode ?? 'briefing_and_chat',
  );
  const [catchUpMissed, setCatchUpMissed] = useState<boolean>(editing?.catchUpMissed ?? true);
  const [requiredTermsText, setRequiredTermsText] = useState<string>(
    (editing?.finishCheck.requiredTerms ?? template?.requiredTerms ?? []).join(', '),
  );
  const [checkInstructions, setCheckInstructions] = useState<string>(
    editing?.finishCheck.checkInstructions ?? template?.checkInstructions ?? '',
  );
  const [autoRetry, setAutoRetry] = useState<boolean>(
    (editing?.finishCheck.maxRetries ?? 1) > 0,
  );
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (!browserLoaded) {
      void loadBrowserData().catch(() => {});
    }
    const nextMinion = editing
      ? editing.minionId
      : defaultMinionId && minions.some((m) => m.id === defaultMinionId)
        ? defaultMinionId
        : template
          ? (minions.find((m) => m.roleId === template.roleHint)?.id ?? minions[0]?.id ?? '')
          : (minions[0]?.id ?? '');
    setMinionId(nextMinion);
    setName(editing?.name ?? template?.name ?? '');
    setPrompt(editing?.prompt ?? template?.prompt ?? '');
    setScheduleKind(editing?.scheduleKind ?? template?.scheduleKind ?? 'weekdays');
    setScheduleTime(editing?.scheduleTime ?? template?.scheduleTime ?? '07:30');
    setScheduleDays(
      editing?.scheduleDays.length
        ? editing.scheduleDays
        : template?.scheduleDays.length
          ? template.scheduleDays
          : [1],
    );
    setIntervalHours(editing?.intervalHours ?? 4);
    setWorkflowId(editing?.workflowId ?? '');
    setDeliveryMode(editing?.deliveryMode ?? 'briefing_and_chat');
    setCatchUpMissed(editing?.catchUpMissed ?? true);
    setRequiredTermsText(
      (editing?.finishCheck.requiredTerms ?? template?.requiredTerms ?? []).join(', '),
    );
    setCheckInstructions(
      editing?.finishCheck.checkInstructions ?? template?.checkInstructions ?? '',
    );
    setAutoRetry((editing?.finishCheck.maxRetries ?? 1) > 0);
    setErrorText(null);
  }, [open, editing, template, defaultMinionId, minions, browserLoaded, loadBrowserData]);

  const minionWorkflows = useMemo(
    () => (minionId ? (workflowsByMinionId[minionId] ?? []) : []),
    [minionId, workflowsByMinionId],
  );

  const toggleWeekday = (dayId: number) => {
    setScheduleDays((prev) => {
      if (prev.includes(dayId)) {
        return prev.length > 1 ? prev.filter((d) => d !== dayId) : prev;
      }
      return [...prev, dayId];
    });
  };

  const handleSubmit = async () => {
    if (!minionId) {
      setErrorText('Choose a teammate to run this schedule.');
      return;
    }
    if (!name.trim()) {
      setErrorText('Give this automation a short, clear name.');
      return;
    }
    if (!prompt.trim()) {
      setErrorText('Describe what this teammate should do on each run.');
      return;
    }
    setSaving(true);
    setErrorText(null);
    try {
      const terms = requiredTermsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10);
      const saved = await saveAutomationItem({
        id: editing?.id ?? null,
        minionId,
        name: name.trim(),
        prompt: prompt.trim(),
        workflowId: workflowId || null,
        scheduleKind,
        scheduleTime,
        scheduleDays:
          scheduleKind === 'weekly'
            ? scheduleDays
            : scheduleKind === 'monthly'
              ? [scheduleDays[0] ?? 1]
              : [],
        intervalHours,
        enabled: editing?.enabled ?? true,
        catchUpMissed,
        deliveryMode,
        finishCheck: {
          requireNonEmpty: true,
          requiredTerms: terms,
          checkInstructions: checkInstructions.trim(),
          maxRetries: autoRetry ? 1 : 0,
        },
      });
      showToast(editing ? `Updated "${saved.name}".` : `Scheduled "${saved.name}".`);
      onClose();
    } catch (err) {
      setErrorText(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const previewSummary = formatScheduleSummary(
    scheduleKind,
    scheduleTime,
    scheduleDays,
    intervalHours,
  );

  const footer = (
    <>
      <Button variant="ghost" size="sm" onClick={onClose}>
        Cancel
      </Button>
      <Button
        variant="primary"
        size="sm"
        disabled={saving}
        onClick={() => void handleSubmit()}
      >
        <Save className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save schedule'}</span>
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit "${editing.name}"` : 'Schedule an automation'}
      description="Your teammate runs on your local clock and posts results to your Morning Briefing."
      footer={footer}
      size="lg"
    >
      <div className="space-y-4">
        {errorText ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {errorText}
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor={minionSelectId} className="block text-xs font-medium text-fg-primary">
              Teammate
            </label>
            <select
              id={minionSelectId}
              value={minionId}
              onChange={(e) => {
                setMinionId(e.target.value);
                setWorkflowId('');
              }}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-fg-primary focus:border-accent focus:outline-none"
            >
              {minions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({roleMap.get(m.roleId) ?? 'Teammate'})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={nameInputId} className="block text-xs font-medium text-fg-primary">
              Automation name
            </label>
            <input
              id={nameInputId}
              type="text"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Morning cash & invoice check"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </div>
        </div>

        {/* Plain-English Schedule Builder */}
        <div className="rounded-xl border border-border-subtle bg-subtle/40 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
              <CalendarClock className="h-3.5 w-3.5 text-accent dark:text-indigo-300" aria-hidden="true" />
              <span>When should it run?</span>
            </div>
            <span className="rounded-full bg-accent-subtle px-2.5 py-0.5 text-2xs font-medium text-accent dark:text-indigo-300">
              {previewSummary}
            </span>
          </div>

          <div
            role="group"
            aria-label="Schedule frequency"
            className="flex flex-wrap gap-1.5"
          >
            {(
              [
                { id: 'weekdays', label: 'Weekdays' },
                { id: 'daily', label: 'Every day' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'interval_hours', label: 'Every few hours' },
                { id: 'monthly', label: 'Monthly' },
              ] as const
            ).map((opt) => {
              const selected = scheduleKind === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setScheduleKind(opt.id)}
                  className={cn(
                    'rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors',
                    selected
                      ? 'border-accent bg-accent text-white shadow-xs'
                      : 'border-border-subtle bg-surface text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {scheduleKind === 'interval_hours' ? (
              <div className="flex items-center gap-2">
                <label htmlFor={intervalSelectId} className="text-xs text-fg-secondary">
                  Repeat every
                </label>
                <select
                  id={intervalSelectId}
                  value={intervalHours}
                  onChange={(e) => setIntervalHours(Number(e.target.value))}
                  className="h-8 rounded-md border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  {[1, 2, 4, 6, 8, 12, 24].map((hrs) => (
                    <option key={hrs} value={hrs}>
                      {hrs === 1 ? '1 hour' : `${hrs} hours`}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <label htmlFor={timeInputId} className="text-xs text-fg-secondary">
                  Local time
                </label>
                <input
                  id={timeInputId}
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="h-8 rounded-md border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
              </div>
            )}

            {scheduleKind === 'weekly' ? (
              <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Days of week">
                {WEEKDAYS.map((day) => {
                  const active = scheduleDays.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleWeekday(day.id)}
                      className={cn(
                        'rounded-md px-2 py-1 text-2xs font-medium border transition-colors',
                        active
                          ? 'border-accent bg-accent-subtle text-accent dark:text-indigo-300'
                          : 'border-border-subtle bg-surface text-fg-muted hover:text-fg-primary',
                      )}
                    >
                      {day.short}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {scheduleKind === 'monthly' ? (
              <div className="flex items-center gap-2">
                <label htmlFor={monthDayId} className="text-xs text-fg-secondary">
                  Day of month
                </label>
                <select
                  id={monthDayId}
                  value={scheduleDays[0] ?? 1}
                  onChange={(e) => setScheduleDays([Number(e.target.value)])}
                  className="h-8 rounded-md border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      Day {d}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        </div>

        {/* Task Prompt */}
        <div className="space-y-1">
          <label htmlFor={promptInputId} className="block text-xs font-medium text-fg-primary">
            What should they do?
          </label>
          <textarea
            id={promptInputId}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Summarize cash position, flag any overdue invoices, and list our top 3 priorities for today."
            className="w-full rounded-lg border border-border-subtle bg-canvas p-2.5 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>

        {/* Optional Show Me Browser Workflow & Delivery */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label
              htmlFor={workflowSelectId}
              className="flex items-center gap-1.5 text-xs font-medium text-fg-primary"
            >
              <Globe className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Attach Show Me routine (optional)</span>
            </label>
            <select
              id={workflowSelectId}
              value={workflowId}
              onChange={(e) => setWorkflowId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">None (use chat, memory &amp; apps)</option>
              {minionWorkflows.map((wf) => (
                <option key={wf.id} value={wf.id}>
                  {wf.name} ({wf.steps.length} steps)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={deliverySelectId} className="block text-xs font-medium text-fg-primary">
              Where to post updates
            </label>
            <select
              id={deliverySelectId}
              value={deliveryMode}
              onChange={(e) => setDeliveryMode(e.target.value as DeliveryMode)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="briefing_and_chat">Morning Briefing + Main chat</option>
              <option value="dedicated_thread">Morning Briefing + dedicated topic</option>
              <option value="briefing_only">Morning Briefing only</option>
            </select>
          </div>
        </div>

        {/* Finish Checks */}
        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>Finish checks</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor={termsInputId} className="block text-2xs font-medium text-fg-muted">
                Must cover these topics (comma-separated)
              </label>
              <input
                id={termsInputId}
                type="text"
                value={requiredTermsText}
                onChange={(e) => setRequiredTermsText(e.target.value)}
                placeholder="cash, invoice, priorities"
                className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor={checkNoteId} className="block text-2xs font-medium text-fg-muted">
                Quality check note (optional)
              </label>
              <input
                id={checkNoteId}
                type="text"
                value={checkInstructions}
                onChange={(e) => setCheckInstructions(e.target.value)}
                placeholder="Include dollar totals and top 3 actions"
                className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-0.5 text-xs text-fg-secondary">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRetry}
                onChange={(e) => setAutoRetry(e.target.checked)}
                className="rounded border-border-strong text-accent focus:ring-accent"
              />
              <span>Retry once automatically if a check is missed</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={catchUpMissed}
                onChange={(e) => setCatchUpMissed(e.target.checked)}
                className="rounded border-border-strong text-accent focus:ring-accent"
              />
              <span>Catch up if computer was asleep</span>
            </label>
          </div>
        </div>

        {/* Overnight Safety Reassurance */}
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-2xs text-fg-primary">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <p>
            <strong>Safe while you sleep:</strong> sensitive emails, payments, or portal submits never fire unattended — they wait in your Morning Briefing for your one-click approval.
          </p>
        </div>
      </div>
    </Modal>
  );
}
