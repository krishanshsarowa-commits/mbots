import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plug,
  KeyRound,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatApiError,
  type ConnectedApp,
  type Minion,
  type StarterAppCatalogItem,
} from '../lib/api';
import {
  getCustomPublicDescription,
  groupApps,
  isAppAttention,
  parseDirectSummary,
  starterSummary,
} from '../lib/appGroups';
import { useAppsStore } from '../stores/appsStore';
import { useBotExpression } from '../stores/botActivityStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, DotText, IconButton, IndustrialBackdrop, Input, Modal, cn } from '../ui';
import { AppAccessControl } from './AppAccessControl';
import { AppIcon } from './AppIcon';
import {
  ComposioKeyCard,
  DirectMcpFormModal,
} from './AppConnectionForms';

export type AppsGroupFilter = 'all' | 'connected' | 'available' | 'custom';

export interface ConnectedAppsViewProps {
  onClose: () => void;
  /** 'workspace' for primary rail full view; 'modal' when reused inside contextual ConnectedAppsModal. */
  mode?: 'workspace' | 'modal';
  /** Optional connected app ID to focus/open immediately. */
  initialAppId?: string | null;
}

function summarizeTools(app: ConnectedApp): { readCount: number; gatedCount: number } {
  let readCount = 0;
  let gatedCount = 0;
  for (const t of app.tools) {
    if (t.riskLevel === 'read') readCount += 1;
    else gatedCount += 1;
  }
  return { readCount, gatedCount };
}

function attentionReason(app: ConnectedApp): string {
  if (app.lastError?.trim()) return app.lastError.trim();
  if (app.status === 'needs_auth') return 'Sign in again';
  if (app.status === 'disabled') return 'Connection disabled';
  return 'Connection error';
}

const PermissionBotRow = memo(function PermissionBotRow({
  appId,
  minion,
  roleName,
}: {
  appId: string;
  minion: Minion;
  roleName: string;
}) {
  const expression = useBotExpression(minion.id);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border-subtle bg-surface-2 px-3 py-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <Avatar
          characterId={minion.characterId}
          paletteId={minion.paletteId}
          expression={expression}
          size="sm"
          name={minion.name}
        />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-fg-primary truncate">{minion.name}</div>
          <div className="text-2xs text-fg-muted truncate">{roleName}</div>
        </div>
      </div>
      <AppAccessControl appId={appId} minionId={minion.id} />
    </div>
  );
});

export function ConnectedAppsView({
  onClose,
  mode = 'workspace',
  initialAppId = null,
}: ConnectedAppsViewProps): ReactElement {
  const starterApps = useAppsStore((s) => s.starterApps);
  const composioStatus = useAppsStore((s) => s.composioStatus);
  const apps = useAppsStore((s) => s.apps);
  const permissionsByMinionId = useAppsStore((s) => s.permissionsByMinionId);
  const loadApps = useAppsStore((s) => s.loadApps);
  const connectComposio = useAppsStore((s) => s.connectComposio);
  const testApp = useAppsStore((s) => s.testApp);
  const removeApp = useAppsStore((s) => s.removeApp);
  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const showToast = useToastStore((s) => s.showToast);

  const [groupFilter, setGroupFilter] = useState<AppsGroupFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [groupsCollapsed, setGroupsCollapsed] = useState(false);

  const [busyAppSlug, setBusyAppSlug] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const [detailAppId, setDetailAppId] = useState<string | null>(initialAppId);
  const [botFilterQuery, setBotFilterQuery] = useState('');
  const [confirmDisconnectApp, setConfirmDisconnectApp] = useState<ConnectedApp | null>(null);
  const [expandedTools, setExpandedTools] = useState(false);
  const [directFormOpen, setDirectFormOpen] = useState(false);
  const [editingDirectApp, setEditingDirectApp] = useState<ConnectedApp | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadApps().catch((err) => showToast(formatApiError(err)));
  }, [loadApps, showToast]);

  useEffect(() => {
    if (initialAppId) {
      setDetailAppId(initialAppId);
    }
  }, [initialAppId]);

  const detailApp = useMemo(
    () => (detailAppId ? apps.find((a) => a.id === detailAppId) ?? null : null),
    [apps, detailAppId],
  );

  // Close workspace on Escape when no sub-dialog is open
  useEffect(() => {
    if (mode !== 'workspace') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (
        detailApp ||
        directFormOpen ||
        confirmDisconnectApp ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      if (
        document.activeElement === searchInputRef.current &&
        searchQuery.trim().length > 0
      ) {
        event.preventDefault();
        setSearchQuery('');
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDisconnectApp, detailApp, directFormOpen, mode, onClose, searchQuery]);

  const unfiltered = useMemo(
    () => groupApps(starterApps, apps, ''),
    [starterApps, apps],
  );
  const filtered = useMemo(
    () => groupApps(starterApps, apps, searchQuery),
    [starterApps, apps, searchQuery],
  );

  const connectedAttentionCount = useMemo(
    () => unfiltered.connected.filter(isAppAttention).length,
    [unfiltered.connected],
  );
  const customAttentionCount = useMemo(
    () => unfiltered.custom.filter(isAppAttention).length,
    [unfiltered.custom],
  );
  const quickAccessApps = useMemo(
    () => [...unfiltered.connected, ...unfiltered.custom],
    [unfiltered.connected, unfiltered.custom],
  );

  const totalCount =
    unfiltered.connected.length + unfiltered.available.length + unfiltered.custom.length;

  const describeAppAccess = (app: ConnectedApp): string => {
    const granted: Array<{ name: string; mode: 'read_only' | 'ask_to_act' }> = [];
    for (const minion of minions) {
      const m = permissionsByMinionId[minion.id]?.[app.id];
      if (m) granted.push({ name: minion.name, mode: m });
    }
    if (granted.length === 0) return 'No bots with access';
    if (granted.length === 1) {
      const only = granted[0]!;
      return `${only.name} · ${only.mode === 'ask_to_act' ? 'Can act' : 'Read only'}`;
    }
    return `${granted.length} bots with access`;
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
      } else if (res.signInOpened) {
        showToast(`Opened ${item.name} sign-in in your browser. Click Refresh once finished.`);
      } else if (res.app.lastError) {
        showToast(res.app.lastError);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAppSlug(null);
    }
  };

  const handleReconnectComposio = async (app: ConnectedApp) => {
    if (busyAppSlug) return;
    const starter = starterApps.find((s) => s.slug === app.slug);
    let toolkit = starter?.toolkit ?? app.slug;
    try {
      const parsed = JSON.parse(app.configJson) as { toolkit?: string };
      if (parsed.toolkit) toolkit = parsed.toolkit;
    } catch {
      // fallback to starter/slug
    }
    setBusyAppSlug(app.slug);
    try {
      const res = await connectComposio({
        toolkit,
        name: app.name,
        category: app.category,
        iconKey: app.iconKey,
      });
      if (res.app.status === 'connected') {
        showToast(`${app.name} is connected`);
      } else if (res.signInOpened) {
        showToast(`Opened ${app.name} sign-in in your browser. Click Refresh once finished.`);
      } else if (res.app.lastError) {
        showToast(res.app.lastError);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAppSlug(null);
    }
  };

  const handleTest = async (app: ConnectedApp) => {
    if (testingId === app.id) return;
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
      setTestingId((cur) => (cur === app.id ? null : cur));
    }
  };

  const handleRemove = async (app: ConnectedApp) => {
    if (removingId === app.id) return;
    setRemovingId(app.id);
    try {
      await removeApp(app.id);
      setConfirmDisconnectApp(null);
      if (detailAppId === app.id) setDetailAppId(null);
      showToast(`Disconnected ${app.name}`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRemovingId((cur) => (cur === app.id ? null : cur));
    }
  };

  const affectedBotsForConfirm = useMemo(() => {
    if (!confirmDisconnectApp) return [];
    return minions
      .map((m) => {
        const mode = permissionsByMinionId[m.id]?.[confirmDisconnectApp.id];
        return mode ? { id: m.id, name: m.name, mode } : null;
      })
      .filter((entry): entry is { id: string; name: string; mode: 'read_only' | 'ask_to_act' } =>
        Boolean(entry),
      );
  }, [confirmDisconnectApp, minions, permissionsByMinionId]);

  const openAddCustom = () => {
    setEditingDirectApp(null);
    setDirectFormOpen(true);
  };

  const openEditDirect = (app: ConnectedApp) => {
    setEditingDirectApp(app);
    setDirectFormOpen(true);
  };

  const roleNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of roles) map.set(r.id, r.name);
    return map;
  }, [roles]);

  const filteredPermissionBots = useMemo(() => {
    const q = botFilterQuery.trim().toLowerCase();
    if (!q) return minions;
    return minions.filter((m) => {
      const roleName = roleNameById.get(m.roleId) ?? '';
      return m.name.toLowerCase().includes(q) || roleName.toLowerCase().includes(q);
    });
  }, [botFilterQuery, minions, roleNameById]);

  const openAppDetail = (app: ConnectedApp) => {
    setExpandedTools(false);
    setBotFilterQuery('');
    setDetailAppId(app.id);
  };

  const groupItems: ReadonlyArray<{
    id: AppsGroupFilter;
    title: string;
    sub: string;
    count: number;
    alert?: boolean;
  }> = [
    {
      id: 'all',
      title: 'All integrations',
      sub: `${starterApps.length || 8} apps plus custom tools`,
      count: totalCount,
    },
    {
      id: 'connected',
      title: 'Connected',
      sub: 'Manage access',
      count: unfiltered.connected.length,
      alert: connectedAttentionCount > 0,
    },
    {
      id: 'available',
      title: 'Available',
      sub: 'Ready to connect',
      count: unfiltered.available.length,
    },
    {
      id: 'custom',
      title: 'Custom',
      sub: 'Direct connections',
      count: unfiltered.custom.length,
      alert: customAttentionCount > 0,
    },
  ];

  const showConnected = groupFilter === 'all' || groupFilter === 'connected';
  const showAvailable = groupFilter === 'all' || groupFilter === 'available';
  const showCustom = groupFilter === 'all' || groupFilter === 'custom';
  const hasQuery = searchQuery.trim().length > 0;

  const visibleCount =
    (showConnected ? filtered.connected.length : 0) +
    (showAvailable ? filtered.available.length : 0) +
    (showCustom ? filtered.custom.length : 0);

  const renderConfiguredCard = (app: ConnectedApp) => {
    const attention = isAppAttention(app);
    const isCustom = app.kind !== 'composio';
    const actionLabel = attention ? 'Reconnect' : 'Permissions';
    const detailLine = attention
      ? `Needs attention · ${attentionReason(app)}`
      : describeAppAccess(app);

    return (
      <article
        key={app.id}
        data-app-card={app.id}
        className={cn(
          'group flex items-center gap-2.5 rounded-xl p-2 transition-colors duration-fast hover:bg-hover',
          attention && 'bg-danger-subtle/20',
        )}
      >
        <AppIcon
          iconKey={app.iconKey}
          slug={app.slug}
          kind={app.kind}
          name={app.name}
          attention={attention}
          className="h-10 w-10"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <span className="text-sm font-semibold text-fg-primary [overflow-wrap:anywhere]">{app.name}</span>
            {isCustom ? (
              <span className="shrink-0 rounded-full border border-border-subtle bg-subtle px-1.5 py-px text-[10px] font-medium text-fg-secondary">
                {app.kind === 'mcp_http' ? 'Remote MCP' : 'Local MCP'}
              </span>
            ) : null}
          </div>
          <p
            className={cn(
              'mt-0.5 text-xs leading-snug [overflow-wrap:anywhere]',
              attention ? 'text-danger-ink font-medium' : 'text-fg-secondary',
            )}
          >
            {detailLine}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isCustom ? (
            <Button
              variant="ghost"
              size="sm"
              className="w-7 !px-0"
              aria-label={`Edit ${app.name}`}
              onClick={() => openEditDirect(app)}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          ) : null}
          <Button
            variant={attention ? 'dangerGhost' : 'secondary'}
            size="sm"
            aria-label={attention ? `Reconnect ${app.name}` : `Permissions for ${app.name}`}
            onClick={() => openAppDetail(app)}
          >
            {actionLabel}
          </Button>
        </div>
      </article>
    );
  };

  const renderAvailableCard = (item: StarterAppCatalogItem) => {
    const isBusy = busyAppSlug === item.slug;
    return (
      <article
        key={item.slug}
        data-starter-card={item.slug}
        className="flex items-center gap-2.5 rounded-xl p-2 transition-colors duration-fast hover:bg-hover"
      >
        <AppIcon
          iconKey={item.iconKey}
          slug={item.slug}
          kind="composio"
          name={item.name}
          className="h-10 w-10"
        />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-fg-primary">{item.name}</div>
          <p title={item.description} className="mt-0.5 text-xs leading-snug text-fg-secondary">
            {starterSummary(item)}
          </p>
        </div>
        <Button
          variant={composioStatus.configured ? 'primary' : 'secondary'}
          size="sm"
          disabled={isBusy || !composioStatus.configured}
          aria-label={`Connect ${item.name}`}
          title={
            composioStatus.configured
              ? `Connect ${item.name}`
              : 'Save your Composio API key above to connect'
          }
          onClick={() => void handleConnectStarter(item)}
          className="shrink-0"
        >
          {isBusy ? (
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
          ) : null}
          <span>Connect</span>
        </Button>
      </article>
    );
  };

  const content = (
    <>
      {mode === 'workspace' ? (
        <header className="shrink-0 border-b border-border-subtle bg-surface px-3 min-[900px]:px-5 py-2.5 min-[900px]:py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <IconButton
                aria-label={groupsCollapsed ? 'Show app groups' : 'Hide app groups'}
                aria-expanded={!groupsCollapsed}
                title={groupsCollapsed ? 'Show app groups' : 'Hide app groups'}
                size="sm"
                onClick={() => setGroupsCollapsed((prev) => !prev)}
              >
                {groupsCollapsed ? (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                )}
              </IconButton>
              <div className="min-w-0">
                <h1 className="inline-flex items-center text-fg-primary">
                  <DotText text="CONNECTED APPS" label="Connected Apps" height={16} />
                </h1>
                <p className="mt-0.5 text-xs text-fg-secondary truncate">
                  Choose the tools each bot can use
                </p>
              </div>
            </div>

            <Button variant="action" size="sm" onClick={openAddCustom}>
              <span>+ Add custom</span>
            </Button>
          </div>
        </header>
      ) : (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface px-5 py-2.5">
          <div
            role="group"
            aria-label="App groups"
            className="flex flex-wrap items-center gap-1"
          >
            {groupItems.map((g) => {
              const selected = groupFilter === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setGroupFilter(g.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border transition-colors duration-fast',
                    selected
                      ? 'border-accent bg-accent text-accent-fg'
                      : 'border-border-subtle bg-surface-2 text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <span>{g.title}</span>
                  <span
                    className={cn(
                      'font-mono text-[10px]',
                      selected
                        ? 'text-accent-fg/80'
                        : g.alert
                          ? 'text-danger-ink'
                          : 'text-fg-muted',
                    )}
                  >
                    {g.count}
                  </span>
                </button>
              );
            })}
          </div>
          <Button variant="action" size="sm" onClick={openAddCustom}>
            <span>+ Add custom</span>
          </Button>
        </div>
      )}

      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <IndustrialBackdrop />
        <div className="relative z-10 flex-1 min-h-0 overflow-y-auto mbots-scroll px-3 min-[900px]:px-5 py-4">
          <div className="max-w-5xl mx-auto space-y-4">
          {/* Search toolbar */}
          <div className="flex items-center gap-2">
            <Input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search apps and connections"
              aria-label="Search apps and connections"
              wrapperClassName="flex-1 min-w-0 !h-10 !rounded-full px-3.5 bg-surface"
              className="text-sm [&::-webkit-search-cancel-button]:hidden"
              leadingIcon={<Search className="h-4 w-4" aria-hidden="true" />}
              trailingSlot={
                searchQuery ? (
                  <IconButton
                    aria-label="Clear app search"
                    size="sm"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="h-6 w-6"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </IconButton>
                ) : null
              }
            />
            {groupFilter !== 'custom' && composioStatus.configured ? (
              <Button
                variant="secondary"
                size="sm"
                aria-label="Manage Composio key"
                aria-expanded={showKey}
                onClick={() => setShowKey((value) => !value)}
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Composio</span>
                {!showKey && <span className="font-mono text-2xs text-fg-muted">{composioStatus.maskedKey}</span>}
                <ChevronDown className={cn('h-3 w-3', showKey && 'rotate-180')} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
          {/* Composio API key setup / masked status */}
          {groupFilter !== 'custom' && (!composioStatus.configured || showKey) ? <ComposioKeyCard /> : null}

          {hasQuery && visibleCount === 0 ? (
            <div className="rounded-xl border border-border-subtle bg-surface p-6 text-center space-y-1.5">
              <p className="text-sm font-medium text-fg-primary">
                No apps or connections match your search.
              </p>
              <p className="text-xs text-fg-secondary">
                Try another app name, or clear the search to see all integrations.
              </p>
            </div>
          ) : (
            <>
              {showConnected && (filtered.connected.length > 0 || groupFilter === 'connected') ? (
                <section aria-label="Connected apps" className="space-y-2">
                  <div className="border-b border-border-subtle pb-2">
                    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-secondary">
                      Connected ({filtered.connected.length})
                    </h2>
                  </div>
                  {filtered.connected.length > 0 ? (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-x-5 gap-y-1">
                      {filtered.connected.map(renderConfiguredCard)}
                    </div>
                  ) : (
                    <p className="py-2 text-xs text-fg-muted">
                      {hasQuery
                        ? 'No connected apps match your search.'
                        : 'No built-in apps connected yet. Choose one from Available below.'}
                    </p>
                  )}
                </section>
              ) : null}

              {showAvailable && (filtered.available.length > 0 || groupFilter === 'available') ? (
                <section aria-label="Available apps" className="space-y-2">
                  <div className="border-b border-border-subtle pb-2">
                    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-secondary">
                      Available ({filtered.available.length})
                    </h2>
                  </div>
                  {filtered.available.length > 0 ? (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-x-5 gap-y-1">
                      {filtered.available.map(renderAvailableCard)}
                    </div>
                  ) : (
                    <p className="py-2 text-xs text-fg-muted">
                      {hasQuery
                        ? 'No available apps match your search.'
                        : 'All built-in starter apps are already connected.'}
                    </p>
                  )}
                </section>
              ) : null}

              {showCustom ? (
                <section aria-label="Custom MCP connections" className="space-y-2">
                  <div className="border-b border-border-subtle pb-2">
                    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-secondary">
                      Custom connections ({filtered.custom.length})
                    </h2>
                  </div>
                  {filtered.custom.length > 0 ? (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-x-5 gap-y-1">
                      {filtered.custom.map(renderConfiguredCard)}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border-strong bg-surface/60 p-5 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-xs font-semibold text-fg-primary">
                          Connect any custom tool via Direct MCP
                        </p>
                        <p className="text-xs text-fg-secondary">
                          Only add servers you trust. A local command runs with your account’s permissions.
                        </p>
                      </div>
                      <Button variant="secondary" size="sm" onClick={openAddCustom}>
                        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Direct MCP Server</span>
                      </Button>
                    </div>
                  )}
                </section>
              ) : null}
            </>
          )}
          </div>
        </div>
      </div>

      {/* App detail, repair & permissions modal */}
      <Modal
        open={Boolean(detailApp)}
        onClose={() => setDetailAppId(null)}
        title={detailApp?.name ?? 'App details'}
        description={
          detailApp
            ? detailApp.kind === 'composio'
              ? 'Built-in integration · Composio'
              : `${getCustomPublicDescription(detailApp)} · ${parseDirectSummary(detailApp)}`
            : undefined
        }
        size="md"
        footer={
          detailApp ? (
            <>
              <Button
                variant="dangerGhost"
                size="sm"
                disabled={removingId === detailApp.id}
                onClick={() => setConfirmDisconnectApp(detailApp)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Disconnect</span>
              </Button>
              <Button variant="primary" size="sm" onClick={() => setDetailAppId(null)}>
                Done
              </Button>
            </>
          ) : undefined
        }
      >
        {detailApp ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <AppIcon
                  iconKey={detailApp.iconKey}
                  slug={detailApp.slug}
                  kind={detailApp.kind}
                  name={detailApp.name}
                  attention={isAppAttention(detailApp)}
                  className="h-8 w-8"
                />
                <div className="min-w-0">
                  {detailApp.status === 'connected' ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-2xs font-medium text-fg-primary">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Connected
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
                      <AlertCircle className="h-3 w-3" aria-hidden="true" />
                      Needs attention
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={testingId === detailApp.id}
                  onClick={() => void handleTest(detailApp)}
                >
                  <RefreshCw
                    className={cn(
                      'h-3.5 w-3.5',
                      testingId === detailApp.id && 'motion-safe:animate-spin',
                    )}
                    aria-hidden="true"
                  />
                  <span>
                    {detailApp.status === 'needs_auth'
                      ? 'Check sign-in'
                      : detailApp.kind === 'composio'
                        ? 'Refresh'
                        : 'Test'}
                  </span>
                </Button>
                {detailApp.kind !== 'composio' ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditDirect(detailApp)}
                  >
                    Edit
                  </Button>
                ) : null}
              </div>
            </div>

            {isAppAttention(detailApp) ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2.5 text-xs text-danger-ink"
              >
                <span>{attentionReason(detailApp)}</span>
                {detailApp.kind === 'composio' ? (
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busyAppSlug === detailApp.slug}
                    onClick={() => void handleReconnectComposio(detailApp)}
                  >
                    {busyAppSlug === detailApp.slug ? (
                      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : null}
                    <span>Reconnect</span>
                  </Button>
                ) : (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => openEditDirect(detailApp)}
                  >
                    Edit settings
                  </Button>
                )}
              </div>
            ) : null}

            {/* Shared per-bot permissions */}
            <div className="space-y-2.5">
              <p className="text-xs leading-relaxed text-fg-secondary">
                Even with <strong>Can act</strong>, bots still require your explicit approval before
                sending messages or changing external records.
              </p>

              {minions.length > 6 ? (
                <Input
                  type="search"
                  value={botFilterQuery}
                  onChange={(e) => setBotFilterQuery(e.target.value)}
                  placeholder={`Filter ${minions.length} bots by name or role`}
                  aria-label="Filter bots"
                  wrapperClassName="h-8 rounded-full px-3 bg-surface-2"
                  className="text-xs"
                  leadingIcon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  trailingSlot={
                    botFilterQuery ? (
                      <IconButton
                        aria-label="Clear bot filter"
                        size="sm"
                        onClick={() => setBotFilterQuery('')}
                        className="h-5 w-5"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </IconButton>
                    ) : null
                  }
                />
              ) : null}

              {minions.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border-subtle px-3 py-4 text-center text-xs text-fg-muted">
                  Hire a teammate first to grant access to {detailApp.name}.
                </p>
              ) : filteredPermissionBots.length === 0 ? (
                <p className="rounded-lg border border-border-subtle px-3 py-3 text-center text-xs text-fg-muted">
                  No bots match “{botFilterQuery.trim()}”.
                </p>
              ) : (
                <div className="max-h-[280px] overflow-y-auto mbots-scroll space-y-2 pr-0.5">
                  {filteredPermissionBots.map((minion) => (
                    <PermissionBotRow
                      key={minion.id}
                      appId={detailApp.id}
                      minion={minion}
                      roleName={roleNameById.get(minion.roleId) ?? 'Teammate'}
                    />
                  ))}
                </div>
              )}
            </div>

            {detailApp.tools.length > 0 ? (
              <div>
                <button
                  type="button"
                  onClick={() => setExpandedTools((prev) => !prev)}
                  aria-expanded={expandedTools}
                  className="inline-flex items-center gap-1 text-2xs font-medium text-fg-secondary hover:text-fg-primary"
                >
                  {expandedTools ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>
                    {(() => {
                      const c = summarizeTools(detailApp);
                      return `${detailApp.tools.length} discovered actions (${c.readCount} read · ${c.gatedCount} to approve)`;
                    })()}
                  </span>
                </button>
                {expandedTools ? (
                  <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {detailApp.tools.map((t) => (
                      <li
                        key={t.name}
                        className="flex items-center justify-between gap-2 rounded-md border border-border-subtle/70 bg-subtle/50 px-2 py-1 text-2xs"
                      >
                        <span className="truncate font-medium text-fg-primary">{t.title}</span>
                        <span
                          className={cn(
                            'shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium',
                            t.riskLevel === 'read'
                              ? 'border-border-subtle bg-surface text-fg-secondary'
                              : 'border-danger-border bg-danger-subtle text-danger-ink',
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
        ) : null}
      </Modal>

      {/* Disconnect confirmation modal naming affected bots */}
      <Modal
        open={Boolean(confirmDisconnectApp)}
        onClose={() => {
          if (!removingId) setConfirmDisconnectApp(null);
        }}
        title={confirmDisconnectApp ? `Disconnect ${confirmDisconnectApp.name}?` : 'Disconnect app?'}
        description="Disconnecting removes this app and clears all bot permissions for it."
        size="sm"
        footer={
          confirmDisconnectApp ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={removingId === confirmDisconnectApp.id}
                onClick={() => setConfirmDisconnectApp(null)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={removingId === confirmDisconnectApp.id}
                onClick={() => void handleRemove(confirmDisconnectApp)}
              >
                {removingId === confirmDisconnectApp.id ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : null}
                <span>Confirm disconnect</span>
              </Button>
            </>
          ) : undefined
        }
      >
        {confirmDisconnectApp ? (
          <div className="space-y-3 text-xs leading-relaxed text-fg-secondary">
            {affectedBotsForConfirm.length > 0 ? (
              <>
                <p className="text-fg-primary">
                  {affectedBotsForConfirm.length === 1
                    ? '1 bot will lose access:'
                    : `${affectedBotsForConfirm.length} bots will lose access:`}
                </p>
                <ul className="max-h-40 overflow-y-auto mbots-scroll rounded-lg border border-border-subtle bg-surface-2 divide-y divide-border-subtle">
                  {affectedBotsForConfirm.map((bot) => (
                    <li
                      key={bot.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5"
                    >
                      <span className="font-medium text-fg-primary truncate">{bot.name}</span>
                      <span className="shrink-0 text-2xs text-fg-muted">
                        {bot.mode === 'ask_to_act' ? 'Can act' : 'Read only'}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>No bots currently have access to {confirmDisconnectApp.name}.</p>
            )}
            <p>
              Any pending approval requests for {confirmDisconnectApp.name} will be blocked. If you
              connect it again later, every bot starts set to <strong>Off</strong>.
            </p>
          </div>
        ) : null}
      </Modal>

      {/* Direct MCP add / edit modal */}
      <DirectMcpFormModal
        open={directFormOpen}
        editingApp={editingDirectApp}
        onClose={() => {
          setDirectFormOpen(false);
          setEditingDirectApp(null);
        }}
      />
    </>
  );

  if (mode === 'modal') {
    return (
      <div
        role="region"
        aria-label="Connected Apps"
        className="flex-1 min-h-0 flex flex-col bg-canvas"
      >
        {content}
      </div>
    );
  }

  return (
    <div className="flex-1 min-w-0 h-full flex overflow-hidden bg-canvas">
      {/* Collapsible Groups & Quick Access contextual sidebar */}
      {!groupsCollapsed ? (
        <aside
          aria-label="App groups"
          className="w-sidebar shrink-0 h-full flex flex-col border-r border-border-subtle bg-sidebar min-h-0 overflow-y-auto mbots-scroll px-2 min-[900px]:px-2.5 py-3 space-y-5"
        >
          <section aria-label="Integration groups" className="space-y-1.5">
            <h2 className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Groups
            </h2>
            <div className="space-y-0.5">
              {groupItems.map((item) => {
                const selected = groupFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setGroupFilter(item.id)}
                    className={cn(
                      'w-full flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast',
                      selected
                        ? 'border-border-strong bg-surface shadow-xs'
                        : 'border-transparent hover:bg-hover',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2 w-full">
                      <span className="text-xs font-semibold text-fg-primary truncate">
                        {item.title}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-1.5 py-px font-mono text-[10px] font-semibold',
                          item.alert
                            ? 'border-danger-border text-danger-ink'
                            : 'border-border-subtle text-fg-secondary',
                        )}
                      >
                        {item.count}
                      </span>
                    </span>
                    <span className="text-[11px] text-fg-muted truncate">{item.sub}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-label="Quick access" className="space-y-1.5">
            <h2 className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Quick access
            </h2>
            {quickAccessApps.length > 0 ? (
              <div className="space-y-0.5">
                {quickAccessApps.map((app) => {
                  const attention = isAppAttention(app);
                  return (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => openAppDetail(app)}
                      className="w-full flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-hover transition-colors duration-fast"
                    >
                      <AppIcon
                        iconKey={app.iconKey}
                        slug={app.slug}
                        kind={app.kind}
                        name={app.name}
                        attention={attention}
                        className="h-7 w-7"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-fg-primary truncate">
                          {app.name}
                        </span>
                        <span
                          className={cn(
                            'block text-[11px] truncate',
                            attention ? 'text-danger-ink' : 'text-fg-muted',
                          )}
                        >
                          {attention ? 'Needs attention' : 'Connected'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="px-2 text-xs text-fg-muted">No apps connected yet</p>
            )}
          </section>
        </aside>
      ) : null}

      <main
        aria-label="Connected Apps"
        className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-canvas"
      >
        {content}
      </main>
    </div>
  );
}
