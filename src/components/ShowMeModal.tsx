import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Circle,
  Globe,
  KeyRound,
  Lock,
  MessageSquare,
  MousePointerClick,
  Plus,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Type,
} from 'lucide-react';
import {
  formatApiError,
  type BrowserWorkflow,
  type BrowserWorkflowStep,
  type Minion,
} from '../lib/api';
import { useBrowserStore } from '../stores/browserStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Modal, cn } from '../ui';

export interface ShowMeModalProps {
  open: boolean;
  minion: Minion;
  editingWorkflow?: BrowserWorkflow | null;
  defaultStartUrl?: string;
  onClose: () => void;
  onSaved?: (workflow: BrowserWorkflow, askInChat?: boolean) => void;
}

type ModalPhase = 'setup' | 'recording' | 'review';

function StepIcon({ kind, sensitive }: { kind: BrowserWorkflowStep['kind']; sensitive: boolean }) {
  if (sensitive) {
    return <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />;
  }
  switch (kind) {
    case 'navigate':
      return <Globe className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />;
    case 'click':
      return <MousePointerClick className="h-3.5 w-3.5 text-accent dark:text-indigo-300" aria-hidden="true" />;
    case 'fill':
    case 'select':
      return <Type className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />;
    case 'press_key':
      return <KeyRound className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />;
    default:
      return <CheckCircle2 className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />;
  }
}

export function ShowMeModal({
  open,
  minion,
  editingWorkflow,
  defaultStartUrl = '',
  onClose,
  onSaved,
}: ShowMeModalProps) {
  const startShowMe = useBrowserStore((s) => s.startShowMe);
  const stopShowMe = useBrowserStore((s) => s.stopShowMe);
  const saveWorkflow = useBrowserStore((s) => s.saveWorkflow);
  const liveSteps = useBrowserStore((s) => s.liveStepsByMinionId[minion.id]);
  const recording = useBrowserStore((s) => s.statusByMinionId[minion.id]?.recording);
  const mounted = useRef(false);
  const ownsRecording = useRef(false);
  const [discard, setDiscard] = useState(false);
  const showToast = useToastStore((s) => s.showToast);

  const stopId = useId();
  const urlInputId = useId();
  const nameInputId = useId();
  const descInputId = useId();

  const [phase, setPhase] = useState<ModalPhase>(editingWorkflow ? 'review' : 'setup');
  const [startUrl, setStartUrl] = useState<string>(
    editingWorkflow?.startUrl ?? defaultStartUrl,
  );
  const [name, setName] = useState<string>(editingWorkflow?.name ?? '');
  const [description, setDescription] = useState<string>(editingWorkflow?.description ?? '');
  const [draftSteps, setDraftSteps] = useState<BrowserWorkflowStep[]>(
    editingWorkflow?.steps ?? [],
  );
  const [removedLiveIds, setRemovedLiveIds] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (ownsRecording.current) {
        ownsRecording.current = false;
        void stopShowMe(minion.id).catch((err) => showToast(formatApiError(err)));
      }
    };
  }, [minion.id, showToast, stopShowMe]);

  const visibleLiveSteps = useMemo(
    () => (liveSteps ?? []).filter((step) => !removedLiveIds[step.id]),
    [liveSteps, removedLiveIds],
  );

  useEffect(() => {
    if (phase !== 'recording' || busy || recording !== false) return;
    ownsRecording.current = false;
    setDraftSteps(visibleLiveSteps);
    setDiscard(false);
    setErrorText('The browser closed. Review the steps collected so far or record again.');
    setPhase('review');
  }, [phase, busy, recording, visibleLiveSteps]);

  useEffect(() => {
    if (busy) return;
    if (phase === 'review') document.getElementById(nameInputId)?.focus();
    if (phase === 'recording') document.getElementById(stopId)?.focus();
  }, [phase, nameInputId, stopId, busy]);

  const handleClose = async (confirmed = false) => {
    if (busy || saving) return;
    if (!confirmed && (phase === 'recording' || (phase === 'review' && !editingWorkflow && draftSteps.length))) {
      setDiscard((prev) => !prev);
      return;
    }
    if (ownsRecording.current) {
      setBusy(true);
      try {
        await stopShowMe(minion.id);
        ownsRecording.current = false;
      } catch (err) {
        setErrorText(formatApiError(err));
        return;
      } finally {
        setBusy(false);
      }
    }
    onClose();
  };

  const handleStartRecording = async () => {
    setBusy(true);
    setErrorText(null);
    setRemovedLiveIds({});
    try {
      await startShowMe(minion.id, startUrl.trim() || null);
      if (!mounted.current) {
        await stopShowMe(minion.id);
        return;
      }
      ownsRecording.current = true;
      setPhase('recording');
    } catch (err) {
      setErrorText(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStopRecording = async () => {
    setBusy(true);
    setErrorText(null);
    try {
      const recorded = await stopShowMe(minion.id);
      ownsRecording.current = false;
      setDiscard(false);
      const filtered = (recorded.length > 0 ? recorded : visibleLiveSteps).filter(
        (step) => !removedLiveIds[step.id],
      );
      setDraftSteps(filtered);
      if (!name.trim()) {
        const firstUrl = filtered.find((s) => s.url)?.url ?? startUrl;
        let host = 'website routine';
        if (firstUrl) {
          try {
            const parsed = new URL(
              /^https?:\/\//i.test(firstUrl) ? firstUrl : `https://${firstUrl}`,
            );
            host = parsed.hostname.replace(/^www\./, '');
          } catch {
            // Keep default label
          }
        }
        setName(`Check ${host}`);
      }
      setPhase('review');
    } catch (err) {
      setErrorText(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMoveStep = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= draftSteps.length) return;
    const copy = [...draftSteps];
    const [item] = copy.splice(index, 1);
    if (!item) return;
    copy.splice(nextIdx, 0, item);
    setDraftSteps(copy);
  };

  const handleRemoveDraftStep = (id: string) => {
    setDraftSteps((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddWaitStep = () => {
    setDraftSteps((prev) => [
      ...prev,
      {
        id: `step-${Date.now()}-${prev.length}`,
        kind: 'wait',
        label: 'Wait briefly for page to finish loading',
        sensitive: false,
      },
    ]);
  };

  const handleSave = async (askInChat = false) => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorText('Give this workflow a clear name first.');
      return;
    }
    if (draftSteps.length === 0) {
      setErrorText('Record or keep at least one step before saving.');
      return;
    }
    setSaving(true);
    setErrorText(null);
    try {
      const saved = await saveWorkflow({
        id: editingWorkflow?.id ?? null,
        minionId: minion.id,
        name: trimmedName,
        description: description.trim(),
        startUrl: startUrl.trim(),
        steps: draftSteps,
      });
      if (!mounted.current) return;
      showToast(
        editingWorkflow
          ? `Updated "${saved.name}".`
          : `Saved "${saved.name}" for ${minion.name}.`,
      );
      onSaved?.(saved, askInChat);
      onClose();
    } catch (err) {
      setErrorText(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const title = editingWorkflow
    ? `Edit "${editingWorkflow.name}"`
    : phase === 'recording'
      ? `Showing ${minion.name} live…`
      : phase === 'review'
        ? `Save workflow for ${minion.name}`
        : `Show ${minion.name} a web routine`;

  const subtitle =
    phase === 'setup'
      ? `Walk through a task once in ${minion.name}’s browser. You can review the steps before saving.`
      : phase === 'recording'
        ? `Perform the routine in ${minion.name}’s browser window. Steps appear here automatically as you go.`
        : `Review the recorded steps, remove anything extra, and save it for ${minion.name} to reuse anytime.`;

  return (
    <Modal open={open} onClose={() => void handleClose()} title={title} description={subtitle} size="lg">
      <div className="space-y-3">
        {/* Password privacy assurance */}
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2.5 text-xs text-fg-primary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong>Passwords are never recorded.</strong> Sign in before recording. Show Me skips private fields such as card numbers and login codes. Review other entries before saving.
          </p>
        </div>

        {discard ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 p-2 text-xs text-fg-primary">
            <span className="mr-auto">Discard these unsaved steps?</span>
            <Button autoFocus size="sm" onClick={() => setDiscard(false)}>Keep steps</Button>
            <Button size="sm" variant="danger" onClick={() => void handleClose(true)}>Discard</Button>
          </div>
        ) : null}

        {errorText ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {errorText}
          </div>
        ) : null}

        {phase === 'setup' ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor={urlInputId} className="block text-xs font-medium text-fg-primary">
                Starting website (optional)
              </label>
              <input
                id={urlInputId}
                type="url"
                value={startUrl}
                onChange={(e) => setStartUrl(e.target.value)}
                placeholder="https://portal.your-supplier.com/orders"
                className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
              <p className="text-2xs text-fg-muted">
                Leave blank to start from whatever tab is already open in {minion.name}’s browser.
              </p>
            </div>

            <div className="rounded-xl border border-border-subtle bg-subtle/50 p-3.5 text-xs text-fg-secondary space-y-1.5">
              <p className="font-medium text-fg-primary">How Show Me works</p>
              <ol className="list-decimal pl-4 space-y-1">
                <li>M Bots opens {minion.name}’s dedicated browser window.</li>
                <li>Click buttons, apply filters, and navigate normally — watch each step appear here live.</li>
                <li>Click <strong>Stop &amp; review</strong>, name the workflow, and save it to run again.</li>
              </ol>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => void handleClose()}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void handleStartRecording()}
              >
                <Circle className="h-3 w-3 fill-current text-rose-300" aria-hidden="true" />
                <span>{busy ? 'Opening browser…' : 'Start Show Me'}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {phase === 'recording' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/8 px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                <span>Recording in {minion.name}’s browser window</span>
              </div>
              <span className="text-2xs font-medium text-fg-secondary">
                {visibleLiveSteps.length} {visibleLiveSteps.length === 1 ? 'step' : 'steps'} captured
              </span>
            </div>

            {(liveSteps?.length ?? 0) >= 100 && <p role="alert">Recording limit reached. Stop and review your first 100 steps.</p>}
            <div
              aria-live="polite"
              className="max-h-[min(32vh,260px)] overflow-y-auto mbots-scroll rounded-xl border border-border-subtle bg-canvas p-2.5 space-y-1.5"
            >
              {visibleLiveSteps.length === 0 ? (
                <div className="py-8 text-center text-xs text-fg-muted">
                  Waiting for your first click or page visit in {minion.name}’s browser…
                </div>
              ) : (
                visibleLiveSteps.map((step, idx) => (
                  <div
                    key={step.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-subtle text-2xs font-semibold text-fg-muted">
                        {idx + 1}
                      </span>
                      <StepIcon kind={step.kind} sensitive={step.sensitive} />
                      <span className="break-words [overflow-wrap:anywhere] text-fg-primary">{step.label}</span>
                      {step.sensitive ? (
                        <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-2xs font-medium text-amber-700 dark:text-amber-300">
                          Private — not saved
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove step ${idx + 1}`}
                      onClick={() =>
                        setRemovedLiveIds((prev) => ({ ...prev, [step.id]: true }))
                      }
                      className="rounded p-1 text-fg-muted hover:bg-subtle hover:text-fg-primary"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 bg-surface py-1">
              <Button variant="ghost" size="sm" onClick={() => void handleClose()}>
                Cancel recording
              </Button>
              <Button
                variant="primary"
                size="sm"
                id={stopId}
                disabled={busy}
                onClick={() => void handleStopRecording()}
              >
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>{busy ? 'Finishing…' : 'Stop & review steps'}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {phase === 'review' ? (
          <fieldset disabled={saving} className="min-w-0 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor={nameInputId} className="block text-xs font-medium text-fg-primary">
                  Workflow name
                </label>
                <input
                  id={nameInputId}
                  type="text"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Check weekly supplier orders"
                  className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor={urlInputId} className="block text-xs font-medium text-fg-primary">
                  Starting website
                </label>
                <input
                  id={urlInputId}
                  type="url"
                  value={startUrl}
                  onChange={(e) => setStartUrl(e.target.value)}
                  placeholder="https://portal.your-supplier.com/orders"
                  className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor={descInputId} className="block text-xs font-medium text-fg-primary">
                Short note (optional)
              </label>
              <input
                id={descInputId}
                type="text"
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Filters pending shipments and exports this week's summary"
                className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-primary">
                  Recorded steps ({draftSteps.length})
                </span>
                <button
                  type="button"
                  disabled={saving || draftSteps.length >= 100}
                  onClick={handleAddWaitStep}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs font-medium text-accent dark:text-indigo-300 hover:bg-accent-subtle transition-colors"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>Add pause step</span>
                </button>
              </div>

              <div className="max-h-[min(28vh,210px)] overflow-y-auto mbots-scroll rounded-xl border border-border-subtle bg-canvas p-2 space-y-1.5">
                {draftSteps.length === 0 ? (
                  <p className="py-6 text-center text-xs text-fg-muted">
                    No steps yet. Start Show Me again or add a step to save this workflow.
                  </p>
                ) : (
                  draftSteps.map((step, idx) => (
                    <div
                      key={step.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-subtle text-2xs font-semibold text-fg-muted">
                          {idx + 1}
                        </span>
                        <StepIcon kind={step.kind} sensitive={step.sensitive} />
                        <span className="break-words [overflow-wrap:anywhere] text-fg-primary">{step.label}</span>
                        {step.sensitive ? (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-2xs font-medium text-amber-700 dark:text-amber-300">
                            Skipped safely
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`Move step ${idx + 1} up`}
                          onClick={() => handleMoveStep(idx, -1)}
                          className={cn(
                            'rounded p-1 text-fg-muted hover:bg-subtle hover:text-fg-primary',
                            idx === 0 && 'opacity-30 pointer-events-none',
                          )}
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draftSteps.length - 1}
                          aria-label={`Move step ${idx + 1} down`}
                          onClick={() => handleMoveStep(idx, 1)}
                          className={cn(
                            'rounded p-1 text-fg-muted hover:bg-subtle hover:text-fg-primary',
                            idx === draftSteps.length - 1 && 'opacity-30 pointer-events-none',
                          )}
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete step ${idx + 1}`}
                          onClick={() => handleRemoveDraftStep(step.id)}
                          className="rounded p-1 text-fg-muted hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 bg-surface py-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setDiscard(false);
                  if (editingWorkflow) {
                    void handleClose();
                  } else {
                    setPhase('setup');
                  }
                }}
              >
                {editingWorkflow ? 'Cancel' : 'Record again'}
              </Button>
              <div className="flex items-center gap-2">
                {!editingWorkflow && onSaved ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={saving || draftSteps.length === 0}
                    onClick={() => void handleSave(true)}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Save &amp; ask {minion.name}</span>
                  </Button>
                ) : null}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={saving || draftSteps.length === 0}
                  onClick={() => void handleSave(false)}
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{saving ? 'Saving…' : 'Save workflow'}</span>
                </Button>
              </div>
            </div>
          </fieldset>
        ) : null}
      </div>
    </Modal>
  );
}
