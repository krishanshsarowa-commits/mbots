import { lazy, Suspense, useEffect, useId, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  MessageSquare,
  Pencil,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Video,
} from 'lucide-react';
import {
  formatApiError,
  type BrowserAccessMode,
  type BrowserWorkflow,
  type Minion,
} from '../lib/api';
import { useBrowserStore } from '../stores/browserStore';
import { useToastStore } from '../stores/toastStore';
import { Button, cn } from '../ui';

const ShowMeModal = lazy(() =>
  import('./ShowMeModal').then((m) => ({ default: m.ShowMeModal })),
);

export interface BrowserSettingsPanelProps {
  minion: Minion;
  onAskInChat?: (prompt: string) => void;
}

function formatHost(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return 'Current tab';
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return trimmed;
  }
}

export function BrowserSettingsPanel({ minion, onAskInChat }: BrowserSettingsPanelProps) {
  const detectedBrowsers = useBrowserStore((s) => s.detectedBrowsers);
  const loaded = useBrowserStore((s) => s.loaded);
  const loadBrowserData = useBrowserStore((s) => s.loadBrowserData);
  const refreshStatus = useBrowserStore((s) => s.refreshStatus);
  const refreshDetectedBrowsers = useBrowserStore((s) => s.refreshDetectedBrowsers);
  const savedSettings = useBrowserStore((s) => s.settingsByMinionId[minion.id]);
  const status = useBrowserStore((s) => s.statusByMinionId[minion.id]);
  const workflows = useBrowserStore((s) => s.workflowsByMinionId[minion.id]);
  const lastReplayByWorkflowId = useBrowserStore((s) => s.lastReplayByWorkflowId);
  const updateSettings = useBrowserStore((s) => s.updateSettings);
  const openBrowser = useBrowserStore((s) => s.openBrowser);
  const closeBrowser = useBrowserStore((s) => s.closeBrowser);
  const clearSession = useBrowserStore((s) => s.clearSession);
  const removeWorkflow = useBrowserStore((s) => s.removeWorkflow);
  const replayWorkflow = useBrowserStore((s) => s.replayWorkflow);
  const showToast = useToastStore((s) => s.showToast);

  const startUrlId = useId();

  const accessMode: BrowserAccessMode = savedSettings?.accessMode ?? 'off';
  const headless = savedSettings?.headless ?? false;
  const persistedStartUrl = savedSettings?.startUrl ?? '';

  const [startUrlDraft, setStartUrlDraft] = useState(persistedStartUrl);
  const [savingSettings, setSavingSettings] = useState(false);
  const [browserBusy, setBrowserBusy] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [deletingWorkflowId, setDeletingWorkflowId] = useState<string | null>(null);
  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [showMeOpen, setShowMeOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<BrowserWorkflow | null>(null);

  useEffect(() => {
    if (!loaded) {
      void loadBrowserData().catch((err) => showToast(formatApiError(err)));
    }
  }, [loaded, loadBrowserData, showToast]);

  useEffect(() => {
    setStartUrlDraft(persistedStartUrl);
  }, [persistedStartUrl]);

  useEffect(() => {
    const refresh = () => void refreshStatus(minion.id).catch((err) => showToast(formatApiError(err)));
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [minion.id, refreshStatus, showToast]);

  const primaryBrowser = detectedBrowsers[0] ?? null;
  const workflowList = useMemo(() => workflows ?? [], [workflows]);
  const isUrlDirty = startUrlDraft.trim() !== persistedStartUrl.trim();

  const handleRecheckBrowsers = async () => {
    setRechecking(true);
    try {
      const found = await refreshDetectedBrowsers();
      showToast(
        found.length > 0
          ? `${found[0]!.name} is ready for Minion Browser.`
          : 'No supported browser found yet. Install Chrome, Edge, or Brave.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRechecking(false);
    }
  };

  const handleSaveSettings = async (
    nextMode: BrowserAccessMode,
    nextHeadless: boolean,
    nextUrl: string,
    toastLabel?: string,
  ) => {
    setSavingSettings(true);
    try {
      await updateSettings({
        minionId: minion.id,
        accessMode: nextMode,
        headless: nextHeadless,
        startUrl: nextUrl.trim(),
      });
      if (toastLabel) showToast(toastLabel);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleOpenBrowser = async () => {
    setBrowserBusy(true);
    try {
      await openBrowser(minion.id, status?.running && !isUrlDirty ? '' : startUrlDraft.trim() || null);
      showToast(`Opened ${minion.name}’s dedicated browser window.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleCloseBrowser = async () => {
    setBrowserBusy(true);
    try {
      await closeBrowser(minion.id);
      showToast(`Closed ${minion.name}’s browser window.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleClearSession = async () => {
    setBrowserBusy(true);
    try {
      await clearSession(minion.id);
      setConfirmClear(false);
      showToast(`Cleared saved sign-ins for ${minion.name}’s browser.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleRunWorkflow = async (wf: BrowserWorkflow) => {
    setRunningWorkflowId(wf.id);
    try {
      const res = await replayWorkflow(minion.id, wf.id);
      showToast(res.summary);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRunningWorkflowId(null);
    }
  };

  const handleDeleteWorkflow = async (wf: BrowserWorkflow) => {
    setDeleting(true);
    try {
      await removeWorkflow(minion.id, wf.id);
      setDeletingWorkflowId(null);
      showToast(`Deleted "${wf.name}".`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="flex flex-col gap-3 [overflow-wrap:anywhere] [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-accent"
      onKeyDown={(event) => {
        if (!showMeOpen && event.key === 'Escape' && (confirmClear || deletingWorkflowId)) {
          event.preventDefault();
          setConfirmClear(false);
          setDeletingWorkflowId(null);
        }
      }}
    >
      {/* Header + Detected Browser strip */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-[190px] flex-1">
          <h2 className="text-sm font-semibold text-fg-primary">
            Dedicated browser for {minion.name}
          </h2>
          <p className="text-xs text-fg-secondary">
            Sign-ins stay separate from your browser and other teammates.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {primaryBrowser ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-2xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              <span>{primaryBrowser.name} ready</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-2xs font-medium text-amber-700 dark:text-amber-300">
              <Globe className="h-3 w-3" aria-hidden="true" />
              <span>{loaded ? 'Install Chrome, Edge, Brave or Chromium' : 'Checking browsers…'}</span>
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={rechecking}
            onClick={() => void handleRecheckBrowsers()}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', rechecking && 'animate-spin')}
              aria-hidden="true"
            />
            <span>Re-check</span>
          </Button>
        </div>
      </div>

      {/* Browser access + visibility card */}
      <div className="rounded-xl border border-border-subtle bg-surface p-4 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 max-w-md">
            <p className="text-sm font-semibold text-fg-primary">Web access level</p>
            <p className="text-xs text-fg-secondary">
              {accessMode === 'off' ? 'Only you can use this browser. Turn on access to let this teammate browse.'
                : accessMode === 'read_only' ? 'Can open and read pages, but cannot click, type or run workflows.'
                  : 'Can click and type. You’ll be asked before payments, messages and form submissions.'}
            </p>
          </div>

          <div
            role="group"
            aria-label={`Browser access for ${minion.name}`}
            className="inline-flex flex-wrap rounded-lg border border-border-subtle bg-subtle p-0.5 text-xs"
          >
            {(
              [
                { value: 'off', label: 'Off' },
                { value: 'read_only', label: 'Browse & read' },
                { value: 'interactive', label: 'Can interact' },
              ] as const
            ).map((opt) => {
              const selected = accessMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={selected}
                  disabled={savingSettings || !loaded}
                  onClick={() =>
                    void handleSaveSettings(
                      opt.value,
                      headless,
                      persistedStartUrl,
                      opt.value === 'off'
                        ? `Turned off browser access for ${minion.name}.`
                        : opt.value === 'read_only'
                          ? `${minion.name} can now browse and read websites.`
                          : `${minion.name} can now interact with websites (with approval for sensitive actions).`,
                    )
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-medium transition-colors duration-fast focus-visible:ring-2 focus-visible:ring-accent',
                    selected
                      ? opt.value === 'interactive'
                        ? 'bg-accent text-white shadow-xs'
                        : opt.value === 'read_only'
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'bg-surface text-fg-primary shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 min-[980px]:grid-cols-2 gap-3 border-t border-border-subtle pt-3.5">
          {/* Window visibility mode */}
          <div className="space-y-1.5">
            <span className="block text-2xs font-medium text-fg-muted">When {minion.name} browses</span>
            <div
              role="group"
              aria-label={`Browser window display mode for ${minion.name}`}
              className="inline-flex flex-wrap rounded-lg border border-border-subtle bg-subtle p-0.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={!headless}
                disabled={savingSettings || !loaded}
                onClick={() =>
                  void handleSaveSettings(
                    accessMode,
                    false,
                    persistedStartUrl,
                    `${minion.name}’s browser will open visibly so you can watch.`,
                  )
                }
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors',
                  !headless
                    ? 'bg-surface text-fg-primary shadow-xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Show window</span>
              </button>
              <button
                type="button"
                aria-pressed={headless}
                disabled={savingSettings || !loaded}
                onClick={() =>
                  void handleSaveSettings(
                    accessMode,
                    true,
                    persistedStartUrl,
                    `${minion.name}’s browser will run quietly in the background.`,
                  )
                }
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors',
                  headless
                    ? 'bg-surface text-fg-primary shadow-xs'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Background</span>
              </button>
            </div>
          </div>

          {/* Default start URL */}
          <div className="space-y-1.5">
            <label htmlFor={startUrlId} className="block text-2xs font-medium text-fg-muted">
              Default portal or website (optional)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id={startUrlId}
                type="text"
                inputMode="url"
                value={startUrlDraft}
                maxLength={2048}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && isUrlDirty && !savingSettings) {
                    void handleSaveSettings(accessMode, headless, startUrlDraft, 'Saved default website.');
                  }
                }}
                onChange={(e) => setStartUrlDraft(e.target.value)}
                placeholder="https://portal.your-supplier.com"
                className="min-w-0 flex-1 h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
              />
              {isUrlDirty ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={savingSettings || !loaded}
                  onClick={() =>
                    void handleSaveSettings(
                      accessMode,
                      headless,
                      startUrlDraft,
                      'Saved default website.',
                    )
                  }
                >
                  Save
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        {/* Dedicated browser session actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3.5">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <span
              className={cn(
                'h-2 w-2 shrink-0 rounded-full',
                status?.running ? 'bg-emerald-500' : 'bg-fg-muted/40',
              )}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <span className="font-medium text-fg-primary">
                {status?.running ? 'Browser open' : 'Browser closed'}
              </span>
              {status?.running && status.currentTitle ? (
                <span className="ml-1.5 text-fg-secondary truncate">
                  · {status.currentTitle}
                </span>
              ) : status?.profileExists ? (
                <span className="ml-1.5 text-fg-muted">· Saved sign-ins ready</span>
              ) : (
                <span className="ml-1.5 text-fg-muted">· Separate profile ready</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status?.running ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={browserBusy || !!runningWorkflowId}
                onClick={() => void handleCloseBrowser()}
              >
                <Square className="h-3 w-3" aria-hidden="true" />
                <span>Close browser</span>
              </Button>
            ) : null}

            <Button
              variant="secondary"
              size="sm"
              disabled={browserBusy || !!runningWorkflowId || !primaryBrowser}
              onClick={() => void handleOpenBrowser()}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {browserBusy
                  ? 'Please wait…'
                  : status?.running
                    ? isUrlDirty ? 'Open website' : 'Show browser'
                    : 'Open browser to sign in'}
              </span>
            </Button>

            {confirmClear ? (
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs">
                <span className="text-rose-700 dark:text-rose-300">Close the browser and clear {minion.name}’s browsing data?</span>
                <button
                  type="button"
                  disabled={browserBusy}
                  onClick={() => void handleClearSession()}
                  className="rounded bg-rose-600 px-2 py-0.5 text-2xs font-medium text-white hover:bg-rose-700"
                >
                  Clear
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmClear(false)}
                  className="rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:text-fg-primary"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={browserBusy || !!runningWorkflowId}
                onClick={() => { setDeletingWorkflowId(null); setConfirmClear(true); }}
                title={`Clear cookies and logins in ${minion.name}’s separate browser profile only`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear logins</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Saved Show Me Workflows */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-[190px] flex-1">
            <h3 className="text-sm font-semibold text-fg-primary">
              Saved “Show Me” workflows
            </h3>
            <p className="text-xs text-fg-secondary">
              Show a task once, then review and reuse the steps.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            className="shrink-0"
            disabled={browserBusy || !!runningWorkflowId || !primaryBrowser}
            onClick={() => {
              setEditingWorkflow(null);
              setShowMeOpen(true);
            }}
          >
            <Video className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Record with Show Me</span>
          </Button>
        </div>

        {workflowList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center space-y-2">
            <Circle className="mx-auto h-5 w-5 text-accent dark:text-indigo-300" aria-hidden="true" />
            <p className="text-sm font-medium text-fg-primary">
              No Show Me workflows recorded yet
            </p>
            <p className="text-xs text-fg-secondary max-w-md mx-auto">
              Show {minion.name} how to check orders, export a report, or update a portal once. You can run it here or ask in chat.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {workflowList.map((wf) => {
              const replay = lastReplayByWorkflowId[wf.id];
              const isRunning = runningWorkflowId === wf.id;
              const isConfirmDelete = deletingWorkflowId === wf.id;
              return (
                <div
                  key={wf.id}
                  className="rounded-xl border border-border-subtle bg-surface p-3.5 shadow-xs space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-fg-primary">
                          {wf.name}
                        </span>
                        <span className="rounded-full bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-secondary">
                          {wf.steps.length} {wf.steps.length === 1 ? 'step' : 'steps'}
                        </span>
                        <span className="text-2xs text-fg-muted">
                          {formatHost(wf.startUrl)}
                        </span>
                      </div>
                      {wf.description ? (
                        <p className="text-xs text-fg-secondary">{wf.description}</p>
                      ) : null}
                      {wf.steps.some((s) => s.sensitive) ? (
                        <p className="inline-flex items-center gap-1 text-2xs text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Private fields skipped</span>
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={browserBusy || !!runningWorkflowId || deleting || !primaryBrowser}
                        onClick={() => void handleRunWorkflow(wf)}
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        <span>{isRunning ? 'Running…' : 'Run now'}</span>
                      </Button>

                      {onAskInChat && accessMode === 'interactive' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            onAskInChat(
                              `Please run the saved "${wf.name}" workflow in your browser and summarize what you find.`,
                            )
                          }
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Ask in chat</span>
                        </Button>
                      ) : null}

                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!!runningWorkflowId || deleting}
                        aria-label={`Edit ${wf.name}`}
                        onClick={() => {
                          setEditingWorkflow(wf);
                          setShowMeOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>

                      {isConfirmDelete ? (
                        <div className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-2xs">
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => void handleDeleteWorkflow(wf)}
                            className="rounded bg-rose-600 px-2 py-0.5 font-medium text-white hover:bg-rose-700"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            autoFocus
                            onClick={() => setDeletingWorkflowId(null)}
                            className="px-1 text-fg-secondary hover:text-fg-primary"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!!runningWorkflowId || deleting}
                          aria-label={`Delete ${wf.name}`}
                          onClick={() => { setConfirmClear(false); setDeletingWorkflowId(wf.id); }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {replay ? (
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs text-fg-primary flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <span className="truncate">{replay.summary}</span>
                      </div>
                      {replay.screenshotDataUrl ? (
                        <img
                          src={replay.screenshotDataUrl}
                          alt={`Result screenshot of ${wf.name}`}
                          className="h-10 w-16 shrink-0 rounded border border-border-subtle object-cover"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showMeOpen ? (
        <Suspense fallback={null}>
          <ShowMeModal
            key={editingWorkflow?.id ?? minion.id}
            open={showMeOpen}
            minion={minion}
            editingWorkflow={editingWorkflow}
            defaultStartUrl={startUrlDraft}
            onClose={() => {
              setShowMeOpen(false);
              setEditingWorkflow(null);
            }}
            onSaved={accessMode === 'interactive' && onAskInChat ? (saved, ask) => {
              if (ask && onAskInChat) {
                onAskInChat(
                  `Please run the saved "${saved.name}" workflow in your browser and summarize what you find.`,
                );
              }
            } : undefined}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
