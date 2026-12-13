import { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Globe,
  KeyRound,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  formatApiError,
  type ConnectedApp,
  type StarterAppCatalogItem,
} from '../lib/api';
import { useAppsStore } from '../stores/appsStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Input, Modal, cn } from '../ui';
import { AppIcon } from './AppIcon';

export interface ConnectedAppsModalProps {
  open: boolean;
  onClose: () => void;
}

type ModalTab = 'starter' | 'direct';

function summarizeTools(app: ConnectedApp): { readCount: number; gatedCount: number } {
  let readCount = 0;
  let gatedCount = 0;
  for (const t of app.tools) {
    if (t.riskLevel === 'read') readCount += 1;
    else gatedCount += 1;
  }
  return { readCount, gatedCount };
}

function parseDirectSummary(app: ConnectedApp): string {
  try {
    const parsed = JSON.parse(app.configJson) as {
      url?: string;
      command?: string;
      args?: string[];
    };
    if (app.kind === 'mcp_http' && parsed.url) return parsed.url;
    if (app.kind === 'mcp_stdio' && parsed.command) {
      return [parsed.command, ...(parsed.args ?? [])].join(' ');
    }
  } catch {
    // ignore malformed config
  }
  return app.kind === 'mcp_http' ? 'Remote MCP server' : 'Local MCP command';
}

export function ConnectedAppsModal({ open, onClose }: ConnectedAppsModalProps) {
  const starterApps = useAppsStore((s) => s.starterApps);
  const composioStatus = useAppsStore((s) => s.composioStatus);
  const apps = useAppsStore((s) => s.apps);
  const loadApps = useAppsStore((s) => s.loadApps);
  const saveComposioKey = useAppsStore((s) => s.saveComposioKey);
  const connectComposio = useAppsStore((s) => s.connectComposio);
  const saveDirectMcp = useAppsStore((s) => s.saveDirectMcp);
  const testApp = useAppsStore((s) => s.testApp);
  const removeApp = useAppsStore((s) => s.removeApp);
  const showToast = useToastStore((s) => s.showToast);

  const [tab, setTab] = useState<ModalTab>('starter');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [busyAppSlug, setBusyAppSlug] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [expandedToolAppId, setExpandedToolAppId] = useState<string | null>(null);

  // Direct MCP form state
  const [showAddDirect, setShowAddDirect] = useState(false);
  const [directKind, setDirectKind] = useState<'mcp_http' | 'mcp_stdio'>('mcp_http');
  const [directName, setDirectName] = useState('');
  const [directUrl, setDirectUrl] = useState('');
  const [directHeaderName, setDirectHeaderName] = useState('Authorization');
  const [directHeaderValue, setDirectHeaderValue] = useState('');
  const [directCommand, setDirectCommand] = useState('');
  const [directArgs, setDirectArgs] = useState('');
  const [directEnvKey, setDirectEnvKey] = useState('');
  const [directEnvValue, setDirectEnvValue] = useState('');
  const [savingDirect, setSavingDirect] = useState(false);

  const apiKeyInputId = useId();
  const directNameId = useId();
  const directUrlId = useId();
  const directCmdId = useId();

  useEffect(() => {
    if (!open) return;
    void loadApps().catch((err) => showToast(formatApiError(err)));
  }, [open, loadApps, showToast]);

  const composioAppsBySlug = useMemo(() => {
    const map = new Map<string, ConnectedApp>();
    for (const app of apps) {
      if (app.kind === 'composio') {
        map.set(app.slug, app);
      }
    }
    return map;
  }, [apps]);

  const directApps = useMemo(
    () => apps.filter((a) => a.kind === 'mcp_http' || a.kind === 'mcp_stdio'),
    [apps],
  );

  const handleSaveKey = async () => {
    const trimmed = apiKeyDraft.trim();
    if (!trimmed) {
      showToast('Enter your Composio API key first.');
      return;
    }
    setSavingKey(true);
    try {
      await saveComposioKey(trimmed);
      setApiKeyDraft('');
      setEditingKey(false);
      showToast('Composio connected');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearKey = async () => {
    setSavingKey(true);
    try {
      await saveComposioKey('');
      setEditingKey(false);
      showToast('Composio API key cleared');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingKey(false);
    }
  };

  const handleConnectStarter = async (item: StarterAppCatalogItem) => {
    if (busyAppSlug) return;
    setBusyAppSlug(item.slug);
    try {
      const res = await connectComposio({
        toolkit: item.toolkit,
        name: item.name,
        category: item.category,
        iconKey: item.iconKey,
      });
      if (res.app.status === 'connected') {
        showToast(`${item.name} is connected`);
      } else if (res.authUrl) {
        showToast(`Opened ${item.name} sign-in in your browser. Click Refresh once finished.`);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAppSlug(null);
    }
  };

  const handleTest = async (app: ConnectedApp) => {
    if (testingId) return;
    setTestingId(app.id);
    try {
      const updated = await testApp(app.id);
      if (updated.status === 'connected') {
        showToast(`${updated.name}: ${updated.tools.length} actions ready`);
      } else if (updated.lastError) {
        showToast(updated.lastError);
      } else {
        showToast(`Finish signing in to ${updated.name}, then click Refresh.`);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setTestingId(null);
    }
  };

  const handleRemove = async (app: ConnectedApp) => {
    if (removingId) return;
    setRemovingId(app.id);
    try {
      await removeApp(app.id);
      showToast(`Disconnected ${app.name}`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRemovingId(null);
    }
  };

  const resetDirectForm = () => {
    setDirectName('');
    setDirectUrl('');
    setDirectHeaderName('Authorization');
    setDirectHeaderValue('');
    setDirectCommand('');
    setDirectArgs('');
    setDirectEnvKey('');
    setDirectEnvValue('');
    setShowAddDirect(false);
  };

  const handleSaveDirect = async () => {
    if (savingDirect) return;
    const name = directName.trim();
    if (!name) {
      showToast('Give this app a short name.');
      return;
    }
    setSavingDirect(true);
    try {
      const headers =
        directKind === 'mcp_http' && directHeaderName.trim() && directHeaderValue.trim()
          ? { [directHeaderName.trim()]: directHeaderValue.trim() }
          : undefined;
      const env =
        directKind === 'mcp_stdio' && directEnvKey.trim() && directEnvValue.trim()
          ? { [directEnvKey.trim()]: directEnvValue.trim() }
          : undefined;
      const parsedArgs = directArgs
        .trim()
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const saved = await saveDirectMcp({
        kind: directKind,
        name,
        category: 'custom',
        iconKey: directKind === 'mcp_http' ? 'globe' : 'terminal',
        url: directKind === 'mcp_http' ? directUrl.trim() : undefined,
        headers,
        command: directKind === 'mcp_stdio' ? directCommand.trim() : undefined,
        args: directKind === 'mcp_stdio' ? parsedArgs : undefined,
        env,
        replaceSecrets: true,
      });
      if (saved.status === 'connected') {
        showToast(`${saved.name} connected (${saved.tools.length} actions discovered)`);
        resetDirectForm();
      } else {
        showToast(saved.lastError ?? `${saved.name} saved — check settings and click Test.`);
        resetDirectForm();
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingDirect(false);
    }
  };

  const connectedCount = apps.filter((a) => a.status === 'connected').length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Connected Apps"
      description="Give minions safe access to your business tools. Turn apps on per minion inside each minion’s profile."
      size="lg"
    >
      <div className="space-y-4">
        {/* Safety guarantee callout */}
        <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-100">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong>Built-in safety gate:</strong> Newly enabled apps start as{' '}
            <strong>Read only</strong> for each minion. Sending external messages, moving money, or changing external data{' '}
            <strong>always pauses for your Approval Card</strong> — even when a minion has Full access.
          </p>
        </div>

        {/* Section tabs */}
        <div role="tablist" aria-label="Connected app sources" className="flex items-center gap-1 border-b border-border-subtle">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'starter'}
            onClick={() => setTab('starter')}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors duration-fast',
              tab === 'starter'
                ? 'border-accent text-accent dark:text-indigo-300'
                : 'border-transparent text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Plug className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Business Apps (Composio)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'direct'}
            onClick={() => setTab('direct')}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors duration-fast',
              tab === 'direct'
                ? 'border-accent text-accent dark:text-indigo-300'
                : 'border-transparent text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Direct MCP Servers</span>
            {directApps.length > 0 ? (
              <span className="rounded-full bg-subtle px-1.5 py-0.5 text-2xs text-fg-secondary">
                {directApps.length}
              </span>
            ) : null}
          </button>
          <div className="ml-auto pb-1.5 text-2xs text-fg-muted">
            {connectedCount} connected
          </div>
        </div>

        {tab === 'starter' ? (
          <div className="space-y-3.5">
            {/* Composio API key bar */}
            <div className="rounded-lg border border-border-subtle bg-subtle/60 p-3">
              {composioStatus.configured && !editingKey ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span className="font-medium text-fg-primary">Composio key saved</span>
                    <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-2xs text-fg-muted border border-border-subtle">
                      {composioStatus.maskedKey}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="secondary" size="sm" onClick={() => setEditingKey(true)}>
                      Update key
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={savingKey}
                      onClick={() => void handleClearKey()}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor={apiKeyInputId} className="flex items-center gap-1.5 text-xs font-medium text-fg-primary">
                      <KeyRound className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      <span>Composio API key (1-click OAuth for business apps)</span>
                    </label>
                    {editingKey ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingKey(false);
                          setApiKeyDraft('');
                        }}
                        className="text-2xs text-fg-muted hover:text-fg-primary"
                      >
                        Cancel
                      </button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id={apiKeyInputId}
                      type="password"
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder="Paste your Composio API key (stored privately on this PC)"
                      className="min-w-0 flex-1"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={savingKey || !apiKeyDraft.trim()}
                      onClick={() => void handleSaveKey()}
                    >
                      {savingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      <span>Save & verify</span>
                    </Button>
                  </div>
                  <p className="text-2xs text-fg-muted">
                    Get a free API key at composio.dev. Keys are stored privately on your PC and never shared with AI models.
                  </p>
                </div>
              )}
            </div>

            {/* Starter apps 2-column grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {starterApps.map((item) => {
                const existing = composioAppsBySlug.get(item.slug);
                const isConnected = existing?.status === 'connected';
                const needsAuth = existing?.status === 'needs_auth';
                const isBusy = busyAppSlug === item.slug;
                const counts = existing ? summarizeTools(existing) : null;

                return (
                  <div
                    key={item.slug}
                    className={cn(
                      'flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition-colors duration-fast',
                      isConnected
                        ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-800/70 dark:bg-emerald-950/20'
                        : 'border-border-subtle bg-surface',
                    )}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={cn(
                              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                              isConnected
                                ? 'border-emerald-200 bg-emerald-100/80 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                                : 'border-border-subtle bg-subtle text-fg-secondary',
                            )}
                          >
                            <AppIcon iconKey={item.iconKey} className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-fg-primary truncate">
                              {item.name}
                            </div>
                            <div className="text-2xs text-fg-muted">
                              {isConnected && counts
                                ? `${counts.readCount} read · ${counts.gatedCount} approval-gated`
                                : needsAuth
                                  ? 'Waiting for browser sign-in'
                                  : item.sampleReadAction}
                            </div>
                          </div>
                        </div>

                        {isConnected ? (
                          <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-2xs font-medium text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Connected
                          </span>
                        ) : needsAuth ? (
                          <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-2xs font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                            Sign in
                          </span>
                        ) : null}
                      </div>

                      <p className="text-xs leading-relaxed text-fg-secondary">
                        {item.description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-border-subtle/60">
                      {existing ? (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={testingId === existing.id}
                            onClick={() => void handleTest(existing)}
                          >
                            <RefreshCw
                              className={cn('h-3 w-3', testingId === existing.id && 'animate-spin')}
                              aria-hidden="true"
                            />
                            <span>{needsAuth ? 'Check sign-in' : 'Refresh'}</span>
                          </Button>
                          <Button
                            variant="dangerGhost"
                            size="sm"
                            disabled={removingId === existing.id}
                            onClick={() => void handleRemove(existing)}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Disconnect</span>
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant={composioStatus.configured ? 'primary' : 'secondary'}
                          size="sm"
                          disabled={isBusy || !composioStatus.configured}
                          onClick={() => void handleConnectStarter(item)}
                          className="w-full"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {composioStatus.configured ? `Connect ${item.name}` : 'Save Composio key above'}
                          </span>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Existing direct MCP servers */}
            {directApps.length > 0 ? (
              <div className="space-y-2">
                {directApps.map((app) => {
                  const counts = summarizeTools(app);
                  const expanded = expandedToolAppId === app.id;
                  return (
                    <div
                      key={app.id}
                      className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-subtle text-fg-secondary">
                            <AppIcon iconKey={app.iconKey} className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-fg-primary truncate">
                                {app.name}
                              </span>
                              {app.status === 'connected' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-2xs font-medium text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  Connected
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-2xs font-medium text-rose-800 dark:bg-rose-900/50 dark:text-rose-200">
                                  <AlertCircle className="h-3 w-3" aria-hidden="true" />
                                  Needs attention
                                </span>
                              )}
                            </div>
                            <p className="text-2xs text-fg-muted truncate max-w-md">
                              {parseDirectSummary(app)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={testingId === app.id}
                            onClick={() => void handleTest(app)}
                          >
                            <RefreshCw
                              className={cn('h-3 w-3', testingId === app.id && 'animate-spin')}
                              aria-hidden="true"
                            />
                            <span>Test</span>
                          </Button>
                          <Button
                            variant="dangerGhost"
                            size="sm"
                            disabled={removingId === app.id}
                            onClick={() => void handleRemove(app)}
                            aria-label={`Remove ${app.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>

                      {app.lastError ? (
                        <p className="rounded-md bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">
                          {app.lastError}
                        </p>
                      ) : null}

                      {app.tools.length > 0 ? (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedToolAppId(expanded ? null : app.id)
                            }
                            aria-expanded={expanded}
                            className="inline-flex items-center gap-1 text-2xs font-medium text-fg-secondary hover:text-fg-primary"
                          >
                            {expanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            <span>
                              {app.tools.length} discovered actions ({counts.readCount} read · {counts.gatedCount} approval-gated)
                            </span>
                          </button>
                          {expanded ? (
                            <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {app.tools.map((t) => (
                                <li
                                  key={t.name}
                                  className="flex items-center justify-between gap-2 rounded-md border border-border-subtle/70 bg-subtle/50 px-2 py-1 text-2xs"
                                >
                                  <span className="truncate font-medium text-fg-primary">
                                    {t.title}
                                  </span>
                                  <span
                                    className={cn(
                                      'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                                      t.riskLevel === 'read'
                                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
                                        : t.riskLevel === 'money'
                                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200'
                                          : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
                                    )}
                                  >
                                    {t.riskLevel === 'read'
                                      ? 'Read'
                                      : t.riskLevel === 'money'
                                        ? 'Money · Approval'
                                        : t.riskLevel === 'send'
                                          ? 'Send · Approval'
                                          : 'Write · Approval'}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : !showAddDirect ? (
              <div className="rounded-xl border border-dashed border-border-strong bg-subtle/40 p-6 text-center space-y-2">
                <Globe className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
                <p className="text-sm font-medium text-fg-primary">
                  Connect any custom tool via MCP
                </p>
                <p className="text-xs text-fg-secondary max-w-md mx-auto">
                  Attach a remote HTTPS tool server or a local command-line tool. M Bots discovers its actions automatically and guards writes behind Approval Cards.
                </p>
              </div>
            ) : null}

            {/* Add Direct MCP Server form */}
            {showAddDirect ? (
              <div className="rounded-xl border border-border-subtle bg-subtle/50 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-fg-primary">
                    Add Direct MCP Server
                  </span>
                  <div className="inline-flex rounded-md border border-border-subtle bg-surface p-0.5 text-2xs">
                    <button
                      type="button"
                      onClick={() => setDirectKind('mcp_http')}
                      className={cn(
                        'rounded px-2 py-1 font-medium transition-colors',
                        directKind === 'mcp_http'
                          ? 'bg-accent text-white'
                          : 'text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      Remote URL
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirectKind('mcp_stdio')}
                      className={cn(
                        'rounded px-2 py-1 font-medium transition-colors',
                        directKind === 'mcp_stdio'
                          ? 'bg-accent text-white'
                          : 'text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      Local Command
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label htmlFor={directNameId} className="block text-2xs font-medium text-fg-secondary mb-1">
                      App name
                    </label>
                    <Input
                      id={directNameId}
                      value={directName}
                      onChange={(e) => setDirectName(e.target.value)}
                      placeholder="e.g., Company CRM, Linear, Local Files"
                    />
                  </div>

                  {directKind === 'mcp_http' ? (
                    <>
                      <div>
                        <label htmlFor={directUrlId} className="block text-2xs font-medium text-fg-secondary mb-1">
                          Server URL
                        </label>
                        <Input
                          id={directUrlId}
                          value={directUrl}
                          onChange={(e) => setDirectUrl(e.target.value)}
                          placeholder="https://mcp.yourcompany.com/mcp"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-2xs font-medium text-fg-secondary mb-1">
                            Auth header name (optional)
                          </label>
                          <Input
                            value={directHeaderName}
                            onChange={(e) => setDirectHeaderName(e.target.value)}
                            placeholder="Authorization"
                          />
                        </div>
                        <div>
                          <label className="block text-2xs font-medium text-fg-secondary mb-1">
                            Secret value (optional)
                          </label>
                          <Input
                            type="password"
                            value={directHeaderValue}
                            onChange={(e) => setDirectHeaderValue(e.target.value)}
                            placeholder="Bearer ..."
                          />
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label htmlFor={directCmdId} className="block text-2xs font-medium text-fg-secondary mb-1">
                            Command
                          </label>
                          <Input
                            id={directCmdId}
                            value={directCommand}
                            onChange={(e) => setDirectCommand(e.target.value)}
                            placeholder="npx"
                          />
                        </div>
                        <div>
                          <label className="block text-2xs font-medium text-fg-secondary mb-1">
                            Arguments (space-separated)
                          </label>
                          <Input
                            value={directArgs}
                            onChange={(e) => setDirectArgs(e.target.value)}
                            placeholder="-y @modelcontextprotocol/server-github"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-2xs font-medium text-fg-secondary mb-1">
                            Secret env var name (optional)
                          </label>
                          <Input
                            value={directEnvKey}
                            onChange={(e) => setDirectEnvKey(e.target.value)}
                            placeholder="GITHUB_TOKEN"
                          />
                        </div>
                        <div>
                          <label className="block text-2xs font-medium text-fg-secondary mb-1">
                            Secret value (optional)
                          </label>
                          <Input
                            type="password"
                            value={directEnvValue}
                            onChange={(e) => setDirectEnvValue(e.target.value)}
                            placeholder="Stored privately on this PC"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button variant="ghost" size="sm" onClick={resetDirectForm}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={savingDirect}
                    onClick={() => void handleSaveDirect()}
                  >
                    {savingDirect ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>Connect & discover tools</span>
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowAddDirect(true)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Direct MCP Server</span>
              </Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
