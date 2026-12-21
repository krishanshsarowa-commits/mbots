import { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Laptop,
  Layers,
  Link2,
  Loader2,
  Power,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Square,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  platformLabel,
  routeDisplayLabel,
  scopeLabel,
  type NetworkActivityEntry,
  type PairedComputer,
  type PairingScope,
  type RouteKind,
  type WorkloadItemStatus,
} from '../lib/computersApi';
import { useComputersStore } from '../stores/computersStore';
import { useToastStore } from '../stores/toastStore';
import {
  Button,
  DotText,
  IndustrialBackdrop,
  isTopOverlayLayer,
  registerOverlayLayer,
  cn,
} from '../ui';

export interface ComputersViewProps {
  onClose?: () => void;
  onOpenSharedWorkspace?: () => void;
  onOpenMinionChat?: (minionId: string) => void;
}

function formatDateTime(ts: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function activityEventLabel(kind: string): string {
  switch (kind) {
    case 'device_paired':
      return 'Device paired';
    case 'session_connected':
      return 'Connected';
    case 'session_reconnected':
      return 'Reconnected';
    case 'session_disconnected':
      return 'Disconnected';
    case 'device_revoked':
      return 'Access revoked';
    case 'unpaired_denied':
      return 'Unpaired blocked';
    case 'revoked_denied':
      return 'Revoked blocked';
    case 'auth_denied':
      return 'Auth blocked';
    case 'pairing_denied':
      return 'Pairing denied';
    case 'invite_created':
      return 'Invite created';
    case 'invite_cancelled':
      return 'Invite cancelled';
    case 'lan_hosting_enabled':
      return 'LAN sharing on';
    case 'lan_hosting_disabled':
      return 'LAN sharing off';
    case 'route_enabled':
      return 'Route enabled';
    case 'route_disabled':
      return 'Route off';
    case 'route_auth_expired':
      return 'Login needed';
    case 'remote_runs_enabled':
      return 'Remote runs on';
    case 'remote_runs_disabled':
      return 'Remote runs off';
    case 'workload_auto_enabled':
      return 'Auto-distribute on';
    case 'workload_auto_disabled':
      return 'Auto-distribute off';
    default:
      return 'Network event';
  }
}

function workloadStatusLabel(status: WorkloadItemStatus): string {
  switch (status) {
    case 'running':
    case 'assigned':
      return 'Running';
    case 'queued':
      return 'Queued';
    case 'completed':
      return 'Completed';
    case 'paused_offline':
      return 'Paused · pinned offline';
    case 'blocked':
      return 'Blocked';
    case 'needs_review':
      return 'Needs review — will not repeat';
    case 'stopped':
      return 'Stopped';
  }
}

function workloadStatusTone(status: WorkloadItemStatus): string {
  if (status === 'needs_review' || status === 'blocked' || status === 'paused_offline') {
    return 'border-danger-border bg-danger-subtle text-danger-ink';
  }
  if (status === 'completed' || status === 'running' || status === 'assigned') {
    return 'border-fg-primary bg-fg-primary text-canvas';
  }
  return 'border-border-subtle bg-surface text-fg-secondary';
}

function outcomeTone(outcome: NetworkActivityEntry['outcome']): string {
  if (outcome === 'denied' || outcome === 'revoked') {
    return 'border-danger-border bg-danger-subtle text-danger-ink';
  }
  if (outcome === 'allowed' || outcome === 'reconnected') {
    return 'border-fg-primary bg-fg-primary text-canvas';
  }
  return 'border-border-subtle bg-canvas text-fg-secondary';
}

export function ComputersView({
  onClose,
  onOpenSharedWorkspace,
  onOpenMinionChat,
}: ComputersViewProps) {
  const overview = useComputersStore((s) => s.overview);
  const loading = useComputersStore((s) => s.loading);
  const error = useComputersStore((s) => s.error);
  const discoveredHosts = useComputersStore((s) => s.discoveredHosts);
  const scanning = useComputersStore((s) => s.scanning);
  const latestInvite = useComputersStore((s) => s.latestInvite);
  const remoteAccounts = useComputersStore((s) => s.remoteAccounts);
  const remoteJobs = useComputersStore((s) => s.remoteJobs);
  const routeChecks = useComputersStore((s) => s.routeChecks);
  const checkingRoute = useComputersStore((s) => s.checkingRoute);
  const workloadOverview = useComputersStore((s) => s.workloadOverview);

  const loadOverview = useComputersStore((s) => s.loadOverview);
  const loadWorkloadOverview = useComputersStore((s) => s.loadWorkloadOverview);
  const setAutoDistribute = useComputersStore((s) => s.setAutoDistribute);
  const updateWorkloadPolicy = useComputersStore((s) => s.updateWorkloadPolicy);
  const completeWorkloadItem = useComputersStore((s) => s.completeWorkloadItem);
  const markComputerOffline = useComputersStore((s) => s.markComputerOffline);
  const resolveWorkloadReview = useComputersStore((s) => s.resolveWorkloadReview);
  const loadRemoteAccounts = useComputersStore((s) => s.loadRemoteAccounts);
  const loadRemoteJobs = useComputersStore((s) => s.loadRemoteJobs);
  const checkRoutePrerequisites = useComputersStore((s) => s.checkRoutePrerequisites);
  const updateRouteConfig = useComputersStore((s) => s.updateRouteConfig);
  const updateLocalSettings = useComputersStore((s) => s.updateLocalSettings);
  const createInvite = useComputersStore((s) => s.createInvite);
  const cancelInvite = useComputersStore((s) => s.cancelInvite);
  const scanLan = useComputersStore((s) => s.scanLan);
  const pairWithHome = useComputersStore((s) => s.pairWithHome);
  const connectToHome = useComputersStore((s) => s.connectToHome);
  const openSharedWorkspace = useComputersStore((s) => s.openSharedWorkspace);
  const disconnectHome = useComputersStore((s) => s.disconnectHome);
  const returnToLocal = useComputersStore((s) => s.returnToLocal);
  const revokeComputer = useComputersStore((s) => s.revokeComputer);
  const showToast = useToastStore((s) => s.showToast);

  const [displayName, setDisplayName] = useState('');
  const [lanPort, setLanPort] = useState('48160');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const [pairMode, setPairMode] = useState<'join' | 'share'>('join');
  const [inviteScope, setInviteScope] = useState<PairingScope>('workspace_read_write');
  const [inviteRoute, setInviteRoute] = useState<RouteKind>('lan');
  const [inviteLabel, setInviteLabel] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [selectedRouteTab, setSelectedRouteTab] = useState<RouteKind>('lan');
  const [tsHostDraft, setTsHostDraft] = useState('');
  const [cfHostDraft, setCfHostDraft] = useState('');
  const [cfAccessConfirmedDraft, setCfAccessConfirmedDraft] = useState(false);
  const [savingRoute, setSavingRoute] = useState(false);
  const [copiedPolicyKey, setCopiedPolicyKey] = useState<string | null>(null);

  const [inviteInput, setInviteInput] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [activityFilter, setActivityFilter] = useState<'all' | 'allowed' | 'blocked'>('all');
  const [activityRouteFilter, setActivityRouteFilter] = useState<'all' | RouteKind>('all');
  const [workloadFilter, setWorkloadFilter] = useState<'all' | 'active' | 'attention' | 'done'>('all');
  const [workloadBusy, setWorkloadBusy] = useState<string | null>(null);

  const nameInputId = useId();
  const portInputId = useId();
  const inviteScopeId = useId();
  const inviteRouteId = useId();
  const inviteLabelId = useId();
  const inviteCodeInputId = useId();
  const tsHostInputId = useId();
  const cfHostInputId = useId();

  useEffect(() => {
    void loadOverview();
    void loadRemoteAccounts(null);
    void loadRemoteJobs(null, null);
    void loadWorkloadOverview();
  }, [loadOverview, loadRemoteAccounts, loadRemoteJobs, loadWorkloadOverview]);

  useEffect(() => {
    if (!overview?.identity) return;
    setDisplayName(overview.identity.displayName);
    setLanPort(String(overview.identity.lanPort || 48160));
  }, [overview?.identity]);

  const identity = overview?.identity ?? null;
  const activeHome = overview?.activeHome ?? null;
  const pairedComputers = overview?.pairedComputers ?? [];
  const routes = useMemo(() => overview?.routes ?? [], [overview?.routes]);
  const tsRouteCfg = useMemo(
    () => routes.find((r) => r.routeKind === 'tailscale') ?? null,
    [routes],
  );
  const cfRouteCfg = useMemo(
    () => routes.find((r) => r.routeKind === 'cloudflare') ?? null,
    [routes],
  );

  const tsSavedHost = tsRouteCfg?.endpointHost;
  const cfSavedHost = cfRouteCfg?.endpointHost;
  const cfSavedAccessConfirmed = cfRouteCfg?.accessPolicyConfirmed;

  useEffect(() => {
    if (tsSavedHost !== undefined) setTsHostDraft(tsSavedHost);
  }, [tsSavedHost]);

  useEffect(() => {
    if (cfSavedHost !== undefined) setCfHostDraft(cfSavedHost);
  }, [cfSavedHost]);

  useEffect(() => {
    if (cfSavedAccessConfirmed !== undefined) {
      setCfAccessConfirmedDraft(cfSavedAccessConfirmed);
    }
  }, [cfSavedAccessConfirmed]);

  useEffect(() => {
    if (!onClose) return;
    const layerId = 'computers-workspace';
    const unregister = registerOverlayLayer(layerId);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTopOverlayLayer(layerId)) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (confirmRevokeId) {
        e.stopPropagation();
        setConfirmRevokeId(null);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unregister();
    };
  }, [confirmRevokeId, onClose]);
  const activeInvites = useMemo(
    () => (overview?.activeInvites ?? []).filter((i) => i.active),
    [overview?.activeInvites],
  );
  const filteredActivity = useMemo(() => {
    let all = overview?.recentActivity ?? [];
    if (activityRouteFilter !== 'all') {
      all = all.filter((e) => e.routeKind === activityRouteFilter);
    }
    if (activityFilter === 'allowed') {
      return all.filter((e) => e.outcome === 'allowed' || e.outcome === 'reconnected');
    }
    if (activityFilter === 'blocked') {
      return all.filter((e) => e.outcome === 'denied' || e.outcome === 'revoked');
    }
    return all;
  }, [activityFilter, activityRouteFilter, overview?.recentActivity]);

  const handleSaveName = async () => {
    if (!displayName.trim()) {
      showToast('Enter a computer name first.');
      return;
    }
    setSavingSettings(true);
    try {
      await updateLocalSettings({ displayName: displayName.trim() });
      showToast('Saved computer name.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleLan = async () => {
    if (!identity) return;
    const next = !identity.lanEnabled;
    setSavingSettings(true);
    try {
      await updateLocalSettings({ lanEnabled: next });
      showToast(
        next
          ? 'Local network sharing turned on. Generate a 10-minute invite to pair another computer.'
          : 'Local network sharing turned off.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveAdvanced = async () => {
    const parsedPort = Number(lanPort.trim());
    if (!Number.isInteger(parsedPort) || (parsedPort !== 0 && (parsedPort < 1024 || parsedPort > 65535))) {
      showToast('Port must be between 1024 and 65535 (or 0 for automatic).');
      return;
    }
    setSavingSettings(true);
    try {
      await updateLocalSettings({ lanPort: parsedPort });
      showToast('Updated local network port.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleDiscovery = async () => {
    if (!identity) return;
    setSavingSettings(true);
    try {
      await updateLocalSettings({ discoveryEnabled: !identity.discoveryEnabled });
      showToast(
        !identity.discoveryEnabled
          ? 'This computer is now discoverable by nearby M Bots apps on your LAN.'
          : 'Local network discovery turned off.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleAllowRemoteRuns = async () => {
    if (!identity) return;
    const next = !identity.allowRemoteRuns;
    setSavingSettings(true);
    try {
      await updateLocalSettings({ allowRemoteRuns: next });
      showToast(
        next
          ? 'This computer will now accept remote bot runs from paired Home workspaces.'
          : 'Remote bot execution turned off on this computer.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateInvite = async () => {
    setCreatingInvite(true);
    setCopiedInvite(false);
    try {
      await createInvite({
        scope: inviteScope,
        routeKind: inviteRoute,
        label: inviteLabel.trim() || undefined,
        ttlMinutes: 10,
      });
      setInviteLabel('');
      showToast(
        `Created single-use ${routeDisplayLabel(inviteRoute)} pairing invite (expires in 10 minutes).`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCheckRoute = async (routeKind: RouteKind) => {
    try {
      const res = await checkRoutePrerequisites(routeKind);
      showToast(res.summary);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSaveTailscaleRoute = async (toggleEnable?: boolean) => {
    setSavingRoute(true);
    try {
      const nextEnabled = toggleEnable !== undefined ? toggleEnable : Boolean(tsRouteCfg?.enabled);
      await updateRouteConfig({
        routeKind: 'tailscale',
        endpointHost: tsHostDraft.trim(),
        enabled: nextEnabled,
      });
      if (toggleEnable !== undefined) {
        showToast(
          nextEnabled
            ? 'Tailscale remote access turned on (LAN stays independent).'
            : 'Tailscale remote access turned off.',
        );
      } else {
        showToast('Saved Tailscale address.');
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingRoute(false);
    }
  };

  const handleSaveCloudflareRoute = async (toggleEnable?: boolean) => {
    setSavingRoute(true);
    try {
      const nextEnabled = toggleEnable !== undefined ? toggleEnable : Boolean(cfRouteCfg?.enabled);
      await updateRouteConfig({
        routeKind: 'cloudflare',
        endpointHost: cfHostDraft.trim(),
        accessPolicyConfirmed: cfAccessConfirmedDraft,
        enabled: nextEnabled,
      });
      if (toggleEnable !== undefined) {
        showToast(
          nextEnabled
            ? 'Cloudflare Tunnel remote access turned on (LAN stays independent).'
            : 'Cloudflare Tunnel remote access turned off.',
        );
      } else {
        showToast('Saved Cloudflare Tunnel settings.');
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingRoute(false);
    }
  };

  const handleCopySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedPolicyKey(key);
      showToast('Copied to clipboard.');
      setTimeout(() => setCopiedPolicyKey((cur) => (cur === key ? null : cur)), 1500);
    } catch {
      showToast('Select and copy the command shown.');
    }
  };

  const handleCopyInvite = async () => {
    if (!latestInvite?.inviteCode) return;
    try {
      await navigator.clipboard?.writeText(latestInvite.inviteCode);
      setCopiedInvite(true);
      showToast('Copied pairing invite.');
    } catch {
      showToast('Select and copy the pairing invite code.');
    }
  };

  const handlePairAndConnect = async () => {
    const code = inviteInput.trim();
    if (!code) {
      showToast('Paste the pairing invite code from your Home computer first.');
      return;
    }
    setPairingBusy(true);
    try {
      const paired = await pairWithHome(code);
      setInviteInput('');
      await connectToHome(paired.deviceId);
      showToast(
        `Paired and connected to ${paired.displayName} over encrypted ${routeDisplayLabel(paired.routeKind)}.`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPairingBusy(false);
    }
  };

  const handleConnect = async (pc: PairedComputer) => {
    setConnectingId(pc.deviceId);
    try {
      await connectToHome(pc.deviceId);
      showToast(`Connected to ${pc.displayName}.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setConnectingId(null);
    }
  };

  const handleOpenShared = async () => {
    try {
      await openSharedWorkspace();
      onOpenSharedWorkspace?.();
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectHome('Disconnected by owner. Local unsent drafts are preserved.');
      showToast('Disconnected from Home computer. Unsent local drafts stay safe.');
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleRevoke = async (pc: PairedComputer) => {
    setRevokingId(pc.deviceId);
    try {
      await revokeComputer(pc.deviceId, 'Revoked by owner in Computers settings');
      setConfirmRevokeId(null);
      showToast(`Revoked access for ${pc.displayName}.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRevokingId(null);
    }
  };

  const statusPill = useMemo(() => {
    if (activeHome?.status === 'connected') {
      return {
        label: `Connected to ${activeHome.homeName} · ${routeDisplayLabel(activeHome.routeKind)}`,
        tone: 'border-fg-primary bg-fg-primary text-canvas',
      };
    }
    if (activeHome?.status === 'offline') {
      return {
        label: `${activeHome.homeName} offline`,
        tone: 'border-border-strong bg-surface-2 text-fg-primary',
      };
    }
    if (activeHome?.status === 'revoked') {
      return {
        label: 'Access revoked by Home',
        tone: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    }
    if (overview?.lanServerRunning) {
      return {
        label: `Home hosting · ${overview.lanAdvertisedHost}:${identity?.lanPort ?? 48160}`,
        tone: 'border-fg-primary bg-surface-2 text-fg-primary',
      };
    }
    return {
      label: 'Local only · LAN off',
      tone: 'border-border-subtle bg-canvas text-fg-secondary',
    };
  }, [activeHome, identity?.lanPort, overview?.lanAdvertisedHost, overview?.lanServerRunning]);

  return (
    <main
      aria-label="Paired computers workspace"
      data-testid="computers-workspace"
      className="relative flex-1 min-w-0 h-full flex flex-col bg-canvas text-fg-primary overflow-hidden"
    >
      {/* Header */}
      <header className="shrink-0 border-b border-border-subtle bg-surface px-3 min-[900px]:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          {onClose ? (
            <Button variant="ghost" size="sm" onClick={onClose}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back</span>
            </Button>
          ) : null}
          <h1 className="flex items-center gap-2 min-w-0">
            <DotText text="COMPUTERS" label="Paired Computers" height={16} className="text-fg-primary" />
          </h1>
          <span
            data-testid="computers-header-status"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-medium',
              statusPill.tone,
            )}
          >
            {overview?.lanServerRunning || activeHome?.status === 'connected' ? (
              <Wifi className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{statusPill.label}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void loadOverview()}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', loading ? 'motion-safe:animate-spin' : '')}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="relative flex-1 min-h-0 overflow-y-auto mbots-scroll">
        <IndustrialBackdrop />

        <div className="relative z-10 mx-auto max-w-5xl p-3 min-[900px]:p-5 space-y-4">
          {/* Distinction Banner */}
          <p className="rounded-xl border border-border-subtle bg-surface/95 px-3.5 py-2 text-xs text-fg-secondary leading-relaxed">
            <strong className="text-fg-primary">Single-owner Home model:</strong> One designated
            Home computer holds your workspace database. Paired computers connect over an encrypted
            local network session — browser control, connected-app credentials, and AI accounts stay
            strictly on their host computer.
          </p>

          {error ? (
            <div
              role="alert"
              data-testid="computers-error-banner"
              className="rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          {/* Active Home Connection Card */}
          {activeHome ? (
            <section
              aria-label="Active Home connection"
              data-testid="computers-active-home"
              className={cn(
                'rounded-2xl border-2 bg-surface p-4 space-y-3',
                activeHome.status === 'revoked'
                  ? 'border-danger-border'
                  : activeHome.status === 'connected'
                    ? 'border-fg-primary'
                    : 'border-border-strong',
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                      Shared Home workspace
                    </span>
                    <span
                      data-testid="computers-active-home-status"
                      className={cn(
                        'rounded-full border px-2 py-px font-mono text-[10px] font-semibold uppercase',
                        activeHome.status === 'connected'
                          ? 'border-fg-primary bg-fg-primary text-canvas'
                          : activeHome.status === 'revoked'
                            ? 'border-danger-border bg-danger-subtle text-danger-ink'
                            : 'border-border-strong bg-surface-2 text-fg-primary',
                      )}
                    >
                      {activeHome.status === 'connected'
                        ? `Connected · Encrypted ${routeDisplayLabel(activeHome.routeKind)}`
                        : activeHome.status === 'revoked'
                          ? 'Access revoked'
                          : 'Offline'}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-fg-primary">
                    {activeHome.homeName}{' '}
                    <span className="font-normal text-fg-secondary">
                      ({platformLabel(activeHome.homePlatform)})
                    </span>
                  </h2>
                  <p className="font-mono text-[11px] text-fg-secondary">
                    Fingerprint {activeHome.homeFingerprint} · {activeHome.endpoint} ·{' '}
                    {scopeLabel(activeHome.scope)}
                  </p>
                  <p className="text-xs text-fg-secondary">{activeHome.statusReason}</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeHome.status === 'connected' ? (
                    <>
                      <Button
                        variant="action"
                        size="sm"
                        data-testid="computers-open-shared-btn"
                        onClick={() => void handleOpenShared()}
                      >
                        <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Open shared workspace</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="computers-disconnect-btn"
                        onClick={() => void handleDisconnect()}
                      >
                        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Disconnect</span>
                      </Button>
                    </>
                  ) : activeHome.status === 'offline' ? (
                    <>
                      <Button
                        variant="action"
                        size="sm"
                        data-testid="computers-reconnect-btn"
                        disabled={connectingId === activeHome.homeDeviceId}
                        onClick={() => {
                          const matched = pairedComputers.find(
                            (p) => p.deviceId === activeHome.homeDeviceId,
                          );
                          if (matched) void handleConnect(matched);
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reconnect</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleOpenShared()}
                      >
                        <span>View preserved drafts</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void returnToLocal()}
                      >
                        <span>Switch to Local</span>
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="computers-return-local-btn"
                      onClick={() => void returnToLocal()}
                    >
                      <span>Return to Local</span>
                    </Button>
                  )}
                </div>
              </div>
            </section>
          ) : null}

          {/* Optional Remote Connection Routes (LAN independent + Tailscale + Cloudflare Tunnel + Access) */}
          <section
            aria-label="Connection routes"
            data-testid="computers-routes-section"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-fg-primary">Connection routes</h2>
                <p className="text-[11px] text-fg-secondary">
                  Remote routes are off by default. Local network (LAN) always works independently
                  even if Tailscale or Cloudflare is signed out or off.
                </p>
              </div>
              <div
                role="tablist"
                aria-label="Choose connection route"
                className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
              >
                {(
                  [
                    ['lan', 'Local (LAN)', Boolean(identity?.lanEnabled)],
                    ['tailscale', 'Tailscale', Boolean(tsRouteCfg?.enabled)],
                    ['cloudflare', 'Cloudflare', Boolean(cfRouteCfg?.enabled)],
                  ] as const
                ).map(([rk, label, isOn]) => (
                  <button
                    key={rk}
                    type="button"
                    role="tab"
                    data-testid={`route-tab-${rk}`}
                    aria-selected={selectedRouteTab === rk}
                    onClick={() => setSelectedRouteTab(rk)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                      selectedRouteTab === rk
                        ? 'bg-accent text-accent-fg shadow-xs'
                        : 'text-fg-secondary hover:text-fg-primary',
                    )}
                  >
                    <span>{label}</span>
                    <span className="font-mono text-[9.5px] opacity-80">
                      {isOn ? 'On' : 'Off'}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {selectedRouteTab === 'lan' ? (
              <div
                data-testid="route-panel-lan"
                className="rounded-xl border border-border-subtle bg-canvas p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <p className="font-semibold text-fg-primary">
                    Local network (LAN) · {identity?.lanEnabled ? 'Hosting active' : 'Off (ready anytime)'}
                  </p>
                  <p className="text-[11px] text-fg-secondary leading-relaxed">
                    Direct encrypted pairing on your local Wi-Fi or Ethernet — requires no external
                    account and stays unaffected if Tailscale or Cloudflare needs re-login.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="route-check-lan"
                  disabled={checkingRoute === 'lan'}
                  onClick={() => void handleCheckRoute('lan')}
                >
                  <RefreshCw
                    className={cn(
                      'h-3.5 w-3.5',
                      checkingRoute === 'lan' ? 'motion-safe:animate-spin' : '',
                    )}
                    aria-hidden="true"
                  />
                  <span>Check LAN</span>
                </Button>
              </div>
            ) : selectedRouteTab === 'tailscale' ? (
              <div
                data-testid="route-panel-tailscale"
                className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-semibold text-fg-primary">Tailscale private tailnet</p>
                      <span
                        data-testid="route-badge-tailscale"
                        className={cn(
                          'rounded-full border px-2 py-px font-mono text-[10px] font-semibold uppercase',
                          tsRouteCfg?.enabled
                            ? 'border-fg-primary bg-fg-primary text-canvas'
                            : 'border-border-subtle bg-surface text-fg-secondary',
                        )}
                      >
                        {tsRouteCfg?.enabled ? 'On' : 'Off'}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary leading-relaxed">
                      Prerequisites: install Tailscale on both computers, sign in to your private
                      tailnet, and restrict access with Tailscale Grants to M Bots&apos; service
                      port only.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="route-check-tailscale"
                      disabled={checkingRoute === 'tailscale'}
                      onClick={() => void handleCheckRoute('tailscale')}
                    >
                      <RefreshCw
                        className={cn(
                          'h-3.5 w-3.5',
                          checkingRoute === 'tailscale' ? 'motion-safe:animate-spin' : '',
                        )}
                        aria-hidden="true"
                      />
                      <span>{checkingRoute === 'tailscale' ? 'Checking…' : 'Check login'}</span>
                    </Button>
                    <Button
                      variant={tsRouteCfg?.enabled ? 'primary' : 'secondary'}
                      size="sm"
                      data-testid="route-toggle-tailscale"
                      aria-pressed={Boolean(tsRouteCfg?.enabled)}
                      disabled={savingRoute}
                      onClick={() => void handleSaveTailscaleRoute(!tsRouteCfg?.enabled)}
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{tsRouteCfg?.enabled ? 'On' : 'Off'}</span>
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[200px] space-y-1">
                    <label
                      htmlFor={tsHostInputId}
                      className="block text-[11px] font-semibold text-fg-primary"
                    >
                      Home Tailscale address (IP or MagicDNS)
                    </label>
                    <input
                      id={tsHostInputId}
                      data-testid="route-ts-host"
                      type="text"
                      value={tsHostDraft}
                      onChange={(e) => setTsHostDraft(e.target.value)}
                      placeholder="100.64.0.10 or studio-home.tailnet.ts.net"
                      className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                    />
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={savingRoute}
                    onClick={() => void handleSaveTailscaleRoute()}
                  >
                    Save address
                  </Button>
                </div>

                {routeChecks.tailscale ? (
                  <div
                    role="status"
                    data-testid="route-status-tailscale"
                    className={cn(
                      'rounded-xl border p-3 space-y-2',
                      routeChecks.tailscale.status === 'ready'
                        ? 'border-border-strong bg-surface'
                        : 'border-danger-border bg-danger-subtle',
                    )}
                  >
                    <p
                      className={cn(
                        'font-semibold',
                        routeChecks.tailscale.status === 'ready'
                          ? 'text-fg-primary'
                          : 'text-danger-ink',
                      )}
                    >
                      {routeChecks.tailscale.summary}
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-fg-secondary">
                      {routeChecks.tailscale.nextSteps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ul>
                    {routeChecks.tailscale.recoveryCommand ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5">
                        <code className="font-mono text-[11px] text-fg-primary">
                          {routeChecks.tailscale.recoveryCommand}
                        </code>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void handleCopySnippet(
                              'ts-cmd',
                              routeChecks.tailscale!.recoveryCommand!,
                            )
                          }
                        >
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>{copiedPolicyKey === 'ts-cmd' ? 'Copied' : 'Copy'}</span>
                        </Button>
                      </div>
                    ) : null}
                    {routeChecks.tailscale.policyTemplate ? (
                      <details className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5">
                        <summary className="cursor-pointer text-[11px] font-medium text-fg-primary">
                          Recommended Tailscale Grants policy (port-scoped)
                        </summary>
                        <div className="mt-2 space-y-1.5">
                          <pre className="overflow-x-auto rounded-md border border-border-subtle bg-surface p-2 font-mono text-[10.5px] text-fg-primary">
                            {routeChecks.tailscale.policyTemplate}
                          </pre>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void handleCopySnippet(
                                'ts-policy',
                                routeChecks.tailscale!.policyTemplate!,
                              )
                            }
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>
                              {copiedPolicyKey === 'ts-policy' ? 'Copied' : 'Copy policy'}
                            </span>
                          </Button>
                        </div>
                      </details>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <div
                data-testid="route-panel-cloudflare"
                className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-semibold text-fg-primary">
                        Cloudflare Tunnel + Cloudflare Access
                      </p>
                      <span
                        data-testid="route-badge-cloudflare"
                        className={cn(
                          'rounded-full border px-2 py-px font-mono text-[10px] font-semibold uppercase',
                          cfRouteCfg?.enabled
                            ? 'border-fg-primary bg-fg-primary text-canvas'
                            : 'border-border-subtle bg-surface text-fg-secondary',
                        )}
                      >
                        {cfRouteCfg?.enabled ? 'On' : 'Off'}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary leading-relaxed">
                      Prerequisites: install cloudflared, expose only M Bots&apos; local service
                      port, and pair the hostname with a Cloudflare Access policy limited to your
                      own identity before enabling.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="route-check-cloudflare"
                      disabled={checkingRoute === 'cloudflare'}
                      onClick={() => void handleCheckRoute('cloudflare')}
                    >
                      <RefreshCw
                        className={cn(
                          'h-3.5 w-3.5',
                          checkingRoute === 'cloudflare' ? 'motion-safe:animate-spin' : '',
                        )}
                        aria-hidden="true"
                      />
                      <span>{checkingRoute === 'cloudflare' ? 'Checking…' : 'Check Access'}</span>
                    </Button>
                    <Button
                      variant={cfRouteCfg?.enabled ? 'primary' : 'secondary'}
                      size="sm"
                      data-testid="route-toggle-cloudflare"
                      aria-pressed={Boolean(cfRouteCfg?.enabled)}
                      disabled={savingRoute}
                      onClick={() => void handleSaveCloudflareRoute(!cfRouteCfg?.enabled)}
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{cfRouteCfg?.enabled ? 'On' : 'Off'}</span>
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[200px] space-y-1">
                    <label
                      htmlFor={cfHostInputId}
                      className="block text-[11px] font-semibold text-fg-primary"
                    >
                      Cloudflare Tunnel HTTPS hostname
                    </label>
                    <input
                      id={cfHostInputId}
                      data-testid="route-cf-hostname"
                      type="text"
                      value={cfHostDraft}
                      onChange={(e) => setCfHostDraft(e.target.value)}
                      placeholder="mbots.yourdomain.com"
                      className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                    />
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={savingRoute}
                    onClick={() => void handleSaveCloudflareRoute()}
                  >
                    Save hostname
                  </Button>
                </div>

                <label className="flex items-start gap-2 text-[11px] text-fg-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="route-cf-access-confirm"
                    checked={cfAccessConfirmedDraft}
                    onChange={(e) => setCfAccessConfirmedDraft(e.target.checked)}
                    className="mt-0.5 rounded border-border-strong"
                  />
                  <span>
                    I have protected this hostname with a Cloudflare Access policy limited to my
                    account (required before enabling).
                  </span>
                </label>

                {routeChecks.cloudflare ? (
                  <div
                    role="status"
                    data-testid="route-status-cloudflare"
                    className={cn(
                      'rounded-xl border p-3 space-y-2',
                      routeChecks.cloudflare.status === 'ready'
                        ? 'border-border-strong bg-surface'
                        : 'border-danger-border bg-danger-subtle',
                    )}
                  >
                    <p
                      className={cn(
                        'font-semibold',
                        routeChecks.cloudflare.status === 'ready'
                          ? 'text-fg-primary'
                          : 'text-danger-ink',
                      )}
                    >
                      {routeChecks.cloudflare.summary}
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-fg-secondary">
                      {routeChecks.cloudflare.nextSteps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ul>
                    {routeChecks.cloudflare.recoveryCommand ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5">
                        <code className="font-mono text-[11px] text-fg-primary">
                          {routeChecks.cloudflare.recoveryCommand}
                        </code>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void handleCopySnippet(
                              'cf-cmd',
                              routeChecks.cloudflare!.recoveryCommand!,
                            )
                          }
                        >
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>{copiedPolicyKey === 'cf-cmd' ? 'Copied' : 'Copy'}</span>
                        </Button>
                      </div>
                    ) : null}
                    {routeChecks.cloudflare.policyTemplate ? (
                      <details className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5">
                        <summary className="cursor-pointer text-[11px] font-medium text-fg-primary">
                          Recommended Cloudflare Tunnel + Access setup
                        </summary>
                        <div className="mt-2 space-y-1.5">
                          <pre className="overflow-x-auto rounded-md border border-border-subtle bg-surface p-2 font-mono text-[10.5px] text-fg-primary">
                            {routeChecks.cloudflare.policyTemplate}
                          </pre>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void handleCopySnippet(
                                'cf-policy',
                                routeChecks.cloudflare!.policyTemplate!,
                              )
                            }
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>
                              {copiedPolicyKey === 'cf-policy' ? 'Copied' : 'Copy setup'}
                            </span>
                          </Button>
                        </div>
                      </details>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </section>

          {/* Main 2-Column Controls: This Computer + Pair & Connect */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 1. This Computer */}
            <section
              aria-label="This computer identity and local network hosting"
              data-testid="computers-identity-card"
              className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Laptop className="h-4 w-4 text-fg-primary" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-fg-primary">This computer</h2>
                </div>
                {identity ? (
                  <span className="rounded-full border border-border-strong bg-canvas px-2 py-0.5 font-mono text-[10.5px] font-medium text-fg-primary">
                    {platformLabel(identity.platform)}
                  </span>
                ) : null}
              </div>

              {loading && !identity ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-fg-secondary">
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                  <span>Loading device identity…</span>
                </div>
              ) : identity ? (
                <>
                  <div className="space-y-1">
                    <label
                      htmlFor={nameInputId}
                      className="block text-[11px] font-semibold text-fg-primary"
                    >
                      Computer name
                    </label>
                    <div className="flex gap-2">
                      <input
                        id={nameInputId}
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="flex-1 min-w-0 h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={savingSettings || displayName.trim() === identity.displayName}
                        onClick={() => void handleSaveName()}
                      >
                        Save
                      </Button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border-subtle bg-canvas px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Verified device fingerprint
                      </span>
                      <span
                        data-testid="computers-local-fingerprint"
                        className="font-mono text-xs font-bold text-fg-primary tracking-wider"
                      >
                        {identity.fingerprint}
                      </span>
                    </div>
                    <ShieldCheck className="h-4 w-4 text-fg-primary shrink-0" aria-hidden="true" />
                  </div>

                  {/* Local Network Sharing Toggle (OFF by default) */}
                  <div className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-xs font-semibold text-fg-primary">
                          Local network sharing (Home mode)
                        </p>
                        <p className="text-[11px] text-fg-secondary leading-relaxed">
                          Off by default. Turn on to let your paired computers open this workspace
                          over an encrypted local network session.
                        </p>
                      </div>
                      <Button
                        variant={identity.lanEnabled ? 'primary' : 'secondary'}
                        size="sm"
                        data-testid="computers-lan-toggle"
                        aria-pressed={identity.lanEnabled}
                        disabled={savingSettings}
                        onClick={() => void handleToggleLan()}
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{identity.lanEnabled ? 'On' : 'Off'}</span>
                      </Button>
                    </div>

                    {identity.lanEnabled && overview ? (
                      <div
                        data-testid="computers-lan-address"
                        className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 font-mono text-[11px] text-fg-primary flex flex-wrap items-center justify-between gap-1.5"
                      >
                        <span>
                          LAN address: {overview.lanAdvertisedHost}:{identity.lanPort}
                        </span>
                        <span className="text-[10px] text-fg-secondary">Encrypted TCP</span>
                      </div>
                    ) : null}

                    {/* Accept Remote Bot Runs Toggle (OFF by default) */}
                    <div className="pt-2 border-t border-border-subtle flex items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-xs font-semibold text-fg-primary">
                          Accept remote bot runs on this computer
                        </p>
                        <p className="text-[11px] text-fg-secondary leading-relaxed">
                          Off by default. Allow your paired Home computer to run bots assigned to
                          this computer using this computer&apos;s own AI accounts.
                        </p>
                      </div>
                      <Button
                        variant={identity.allowRemoteRuns ? 'primary' : 'secondary'}
                        size="sm"
                        data-testid="computers-allow-remote-runs-toggle"
                        aria-pressed={Boolean(identity.allowRemoteRuns)}
                        disabled={savingSettings}
                        onClick={() => void handleToggleAllowRemoteRuns()}
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{identity.allowRemoteRuns ? 'On' : 'Off'}</span>
                      </Button>
                    </div>

                    {/* Collapsible Advanced Setup */}
                    <div className="pt-1 border-t border-border-subtle">
                      <button
                        type="button"
                        aria-expanded={advancedOpen}
                        onClick={() => setAdvancedOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary hover:text-fg-primary"
                      >
                        {advancedOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Advanced network settings</span>
                      </button>

                      {advancedOpen ? (
                        <div className="mt-2.5 space-y-2.5">
                          <div className="flex items-end gap-2">
                            <div className="flex-1 space-y-1">
                              <label
                                htmlFor={portInputId}
                                className="block text-[11px] font-medium text-fg-primary"
                              >
                                Local network port
                              </label>
                              <input
                                id={portInputId}
                                type="number"
                                min={1024}
                                max={65535}
                                value={lanPort}
                                onChange={(e) => setLanPort(e.target.value)}
                                className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                              />
                            </div>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={savingSettings}
                              onClick={() => void handleSaveAdvanced()}
                            >
                              Apply port
                            </Button>
                          </div>

                          <label className="flex items-start gap-2 text-xs text-fg-secondary cursor-pointer">
                            <input
                              type="checkbox"
                              checked={identity.discoveryEnabled}
                              disabled={savingSettings}
                              onChange={() => void handleToggleDiscovery()}
                              className="mt-0.5 rounded border-border-strong"
                            />
                            <span>
                              Allow nearby M Bots apps on this local network to discover this
                              computer&apos;s name and fingerprint (still requires a pairing invite).
                            </span>
                          </label>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </>
              ) : null}
            </section>

            {/* 2. Pair & Connect Card */}
            <section
              aria-label="Pair or connect a computer"
              data-testid="computers-pair-card"
              className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="h-4 w-4 text-fg-primary" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-fg-primary">Pair a computer</h2>
                </div>
                <div
                  role="group"
                  aria-label="Pairing direction"
                  className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
                >
                  <button
                    type="button"
                    data-testid="computers-mode-join"
                    aria-pressed={pairMode === 'join'}
                    onClick={() => setPairMode('join')}
                    className={cn(
                      'rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                      pairMode === 'join'
                        ? 'bg-accent text-accent-fg shadow-xs'
                        : 'text-fg-secondary hover:text-fg-primary',
                    )}
                  >
                    Join Home
                  </button>
                  <button
                    type="button"
                    data-testid="computers-mode-share"
                    aria-pressed={pairMode === 'share'}
                    onClick={() => setPairMode('share')}
                    className={cn(
                      'rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                      pairMode === 'share'
                        ? 'bg-accent text-accent-fg shadow-xs'
                        : 'text-fg-secondary hover:text-fg-primary',
                    )}
                  >
                    Share (Home)
                  </button>
                </div>
              </div>

              {pairMode === 'join' ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label
                      htmlFor={inviteCodeInputId}
                      className="block text-[11px] font-semibold text-fg-primary"
                    >
                      Pairing invite code from your Home computer
                    </label>
                    <textarea
                      id={inviteCodeInputId}
                      data-testid="computers-invite-input"
                      rows={2}
                      value={inviteInput}
                      onChange={(e) => setInviteInput(e.target.value)}
                      placeholder="mbots-lan://1/... or mbots-ts://1/... or mbots-cf://1/..."
                      className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-2 font-mono text-[11px] text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                    <p className="text-[11px] text-fg-secondary">
                      Single-use, expires in 10 minutes, and verifies Home&apos;s fingerprint before
                      opening an encrypted session.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="action"
                      size="sm"
                      data-testid="computers-pair-submit"
                      disabled={pairingBusy || !inviteInput.trim()}
                      onClick={() => void handlePairAndConnect()}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{pairingBusy ? 'Pairing…' : 'Pair & connect'}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="computers-scan-lan"
                      disabled={scanning}
                      onClick={() => void scanLan()}
                    >
                      <Radar
                        className={cn('h-3.5 w-3.5', scanning ? 'motion-safe:animate-spin' : '')}
                        aria-hidden="true"
                      />
                      <span>{scanning ? 'Scanning…' : 'Scan local network'}</span>
                    </Button>
                  </div>

                  {discoveredHosts.length > 0 ? (
                    <div
                      data-testid="computers-discovered-list"
                      className="rounded-xl border border-border-subtle bg-canvas p-2.5 space-y-1.5"
                    >
                      <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Nearby Home computers ({discoveredHosts.length})
                      </span>
                      {discoveredHosts.map((h) => (
                        <div
                          key={h.deviceId}
                          className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-fg-primary">
                              {h.displayName}{' '}
                              <span className="font-normal text-fg-secondary">
                                ({platformLabel(h.platform)})
                              </span>
                            </p>
                            <p className="font-mono text-[10.5px] text-fg-secondary">
                              {h.host}:{h.port} · Fingerprint {h.fingerprint}
                            </p>
                          </div>
                          <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                            Invite required
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="space-y-1">
                      <label
                        htmlFor={inviteRouteId}
                        className="block text-[11px] font-semibold text-fg-primary"
                      >
                        Connection route
                      </label>
                      <select
                        id={inviteRouteId}
                        data-testid="computers-invite-route"
                        value={inviteRoute}
                        onChange={(e) => setInviteRoute(e.target.value as RouteKind)}
                        className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      >
                        <option value="lan">Local network (LAN)</option>
                        <option value="tailscale">Tailscale</option>
                        <option value="cloudflare">Cloudflare Tunnel</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor={inviteScopeId}
                        className="block text-[11px] font-semibold text-fg-primary"
                      >
                        Access scope
                      </label>
                      <select
                        id={inviteScopeId}
                        value={inviteScope}
                        onChange={(e) => setInviteScope(e.target.value as PairingScope)}
                        className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      >
                        <option value="workspace_read_write">Read &amp; chat</option>
                        <option value="workspace_read">Read only</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor={inviteLabelId}
                        className="block text-[11px] font-semibold text-fg-primary"
                      >
                        Device note (optional)
                      </label>
                      <input
                        id={inviteLabelId}
                        type="text"
                        value={inviteLabel}
                        onChange={(e) => setInviteLabel(e.target.value)}
                        placeholder="e.g. Linux desktop"
                        className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>

                  <Button
                    variant="action"
                    size="sm"
                    data-testid="computers-generate-invite"
                    disabled={creatingInvite}
                    onClick={() => void handleCreateInvite()}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {creatingInvite ? 'Generating…' : 'Generate 10-minute invite'}
                    </span>
                  </Button>

                  {latestInvite?.inviteCode ? (
                    <div
                      data-testid="computers-invite-box"
                      className="rounded-xl border border-fg-primary bg-canvas p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-primary">
                          Single-use pairing invite · {scopeLabel(latestInvite.scope)}
                        </span>
                        <span className="font-mono text-[10px] text-fg-secondary">
                          Expires {formatDateTime(latestInvite.expiresAt)}
                        </span>
                      </div>
                      <code
                        data-testid="computers-invite-code"
                        className="block rounded-lg border border-border-subtle bg-surface px-2.5 py-2 font-mono text-[10.5px] text-fg-primary break-all select-all"
                      >
                        {latestInvite.inviteCode}
                      </code>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button variant="secondary" size="sm" onClick={() => void handleCopyInvite()}>
                          {copiedInvite ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{copiedInvite ? 'Copied' : 'Copy invite'}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void cancelInvite(latestInvite.id)}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Cancel invite</span>
                        </Button>
                      </div>
                    </div>
                  ) : activeInvites.length > 0 ? (
                    <div className="rounded-xl border border-border-subtle bg-canvas p-2.5 space-y-1.5">
                      <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Pending invites ({activeInvites.length})
                      </span>
                      {activeInvites.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate text-fg-secondary">
                            {inv.label || scopeLabel(inv.scope)} · expires{' '}
                            {formatDateTime(inv.expiresAt)}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void cancelInvite(inv.id)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </section>
          </div>

          {/* Paired Computers List */}
          <section
            aria-label="Paired computers"
            data-testid="computers-paired-list"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-fg-primary">
                Paired computers ({pairedComputers.length})
              </h2>
              <span className="font-mono text-[10.5px] text-fg-secondary">
                Unpaired machines are denied automatically
              </span>
            </div>

            {pairedComputers.length === 0 ? (
              <div
                data-testid="computers-paired-empty"
                className="rounded-xl border border-dashed border-border-strong bg-canvas/80 px-4 py-6 text-center space-y-1.5"
              >
                <p className="text-xs font-semibold text-fg-primary">No paired computers yet</p>
                <p className="text-[11px] text-fg-secondary max-w-md mx-auto leading-relaxed">
                  Generate a single-use 10-minute invite on your Home computer and paste it on your
                  other Windows or Linux computer to open the same bots and conversations securely.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {pairedComputers.map((pc) => {
                  const isRevoked = pc.status === 'revoked';
                  const confirming = confirmRevokeId === pc.deviceId;
                  const readyAccountsOnPc = remoteAccounts.filter(
                    (a) => a.computerId === pc.deviceId && a.state === 'ready',
                  ).length;
                  return (
                    <div
                      key={pc.deviceId}
                      data-computer-device={pc.deviceId}
                      className="rounded-xl border border-border-subtle bg-canvas px-3.5 py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-[200px] flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-fg-primary">
                            {pc.displayName}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-surface px-2 py-px font-mono text-[10px] text-fg-secondary">
                            {platformLabel(pc.platform)}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-surface px-2 py-px font-mono text-[10px] text-fg-secondary">
                            {pc.relation === 'home_host' ? 'Home' : 'Peer'} · {pc.routeKind.toUpperCase()}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-surface px-2 py-px font-mono text-[10px] text-fg-secondary">
                            {readyAccountsOnPc}{' '}
                            {readyAccountsOnPc === 1 ? 'AI account ready' : 'AI accounts ready'}
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-2 py-px font-mono text-[10px] font-semibold',
                              isRevoked
                                ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                : pc.online
                                  ? 'border-fg-primary bg-fg-primary text-canvas'
                                  : 'border-border-strong bg-surface text-fg-primary',
                            )}
                          >
                            {isRevoked ? 'Revoked' : pc.online ? 'Connected' : 'Paired'}
                          </span>
                        </div>
                        <p className="font-mono text-[10.5px] text-fg-secondary">
                          Fingerprint {pc.fingerprint} · {scopeLabel(pc.scope)} · Last seen{' '}
                          {formatDateTime(pc.lastSeenAt)}
                        </p>
                        {isRevoked && pc.revokedReason ? (
                          <p className="text-[11px] text-danger-ink">{pc.revokedReason}</p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isRevoked && pc.relation === 'home_host' ? (
                          pc.online ? (
                            <Button
                              variant="action"
                              size="sm"
                              onClick={() => void handleOpenShared()}
                            >
                              Open workspace
                            </Button>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              data-testid={`computers-connect-${pc.deviceId}`}
                              disabled={connectingId === pc.deviceId}
                              onClick={() => void handleConnect(pc)}
                            >
                              {connectingId === pc.deviceId ? 'Connecting…' : 'Connect'}
                            </Button>
                          )
                        ) : null}

                        {!isRevoked ? (
                          confirming ? (
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="danger"
                                size="sm"
                                data-testid={`computers-confirm-revoke-${pc.deviceId}`}
                                disabled={revokingId === pc.deviceId}
                                onClick={() => void handleRevoke(pc)}
                              >
                                <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Confirm revoke</span>
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmRevokeId(null)}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              data-testid={`computers-revoke-${pc.deviceId}`}
                              onClick={() => setConfirmRevokeId(pc.deviceId)}
                            >
                              <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Revoke access</span>
                            </Button>
                          )
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* B.19 Automatic Workload Distribution */}
          <section
            aria-label="Automatic workload distribution"
            data-testid="computers-workload-section"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Layers className="h-4 w-4 text-fg-primary shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-fg-primary">
                    Automatic workload distribution
                  </h2>
                  <span
                    data-testid="workload-auto-badge"
                    className={cn(
                      'rounded-full border px-2 py-px font-mono text-[10px] font-semibold uppercase',
                      workloadOverview?.autoDistributeEnabled
                        ? 'border-fg-primary bg-fg-primary text-canvas'
                        : 'border-border-subtle bg-canvas text-fg-secondary',
                    )}
                  >
                    {workloadOverview?.autoDistributeEnabled ? 'On' : 'Off (opt-in)'}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary max-w-2xl leading-relaxed">
                  Spread independent tasks from Auto-assigned bots across online eligible computers.
                  Pinned bots, host-bound browser or Connected App permissions, usage budgets,
                  protected-knowledge isolation, and uncertain actions are never overridden.
                </p>
              </div>

              <Button
                variant={workloadOverview?.autoDistributeEnabled ? 'secondary' : 'action'}
                size="sm"
                data-testid="workload-auto-toggle"
                aria-pressed={Boolean(workloadOverview?.autoDistributeEnabled)}
                disabled={workloadBusy === 'toggle-auto'}
                onClick={async () => {
                  const next = !workloadOverview?.autoDistributeEnabled;
                  setWorkloadBusy('toggle-auto');
                  try {
                    await setAutoDistribute(next);
                    showToast(
                      next
                        ? 'Automatic workload distribution turned on.'
                        : 'Automatic workload distribution turned off.',
                    );
                  } catch (err) {
                    showToast(formatApiError(err));
                  } finally {
                    setWorkloadBusy(null);
                  }
                }}
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {workloadOverview?.autoDistributeEnabled
                    ? 'Turn off auto-distribute'
                    : 'Turn on auto-distribute'}
                </span>
              </Button>
            </div>

            {/* Per-computer eligibility, load, budget & quota capacity */}
            {workloadOverview && workloadOverview.computers.length > 0 ? (
              <div
                data-testid="workload-machines-grid"
                className="grid grid-cols-1 md:grid-cols-2 gap-2.5"
              >
                {workloadOverview.computers.map((cap) => {
                  const isRevoked = cap.status === 'revoked';
                  const hasLimitWarning = cap.budgetBlocked || cap.quotaExhausted;
                  return (
                    <div
                      key={cap.computerId}
                      data-workload-computer={cap.computerId}
                      className={cn(
                        'rounded-xl border bg-canvas p-3 space-y-2',
                        hasLimitWarning
                          ? 'border-danger-border'
                          : cap.online && !isRevoked
                            ? 'border-border-strong'
                            : 'border-border-subtle opacity-80',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-fg-primary truncate">
                            {cap.displayName}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-surface px-1.5 py-px font-mono text-[9.5px] text-fg-secondary">
                            {cap.isLocal ? 'Home' : routeDisplayLabel(cap.routeKind)}
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-1.5 py-px font-mono text-[9.5px] font-semibold',
                              isRevoked
                                ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                : cap.online
                                  ? 'border-fg-primary bg-fg-primary text-canvas'
                                  : 'border-border-subtle bg-surface text-fg-secondary',
                            )}
                          >
                            {isRevoked ? 'Revoked' : cap.online ? 'Online' : 'Offline'}
                          </span>
                        </div>
                        <span
                          data-testid={`workload-load-${cap.computerId}`}
                          className="font-mono text-[10.5px] font-semibold text-fg-primary"
                        >
                          {cap.activeJobs} / {cap.maxConcurrentJobs} active
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-fg-secondary">
                        <span>{platformLabel(cap.platform)}</span>
                        <span>·</span>
                        <span>
                          {cap.readyAccounts} ready {cap.readyAccounts === 1 ? 'account' : 'accounts'}
                        </span>
                        {cap.isolatedReadyAccounts > 0 ? (
                          <>
                            <span>·</span>
                            <span>{cap.isolatedReadyAccounts} isolated</span>
                          </>
                        ) : null}
                      </div>

                      {cap.budgetBlocked && cap.budgetReason ? (
                        <p className="rounded-lg border border-danger-border bg-danger-subtle px-2 py-1 text-[11px] text-danger-ink">
                          {cap.budgetReason}
                        </p>
                      ) : null}
                      {cap.quotaExhausted && cap.quotaReason ? (
                        <p className="rounded-lg border border-danger-border bg-danger-subtle px-2 py-1 text-[11px] text-danger-ink">
                          {cap.quotaReason}
                        </p>
                      ) : null}

                      {!isRevoked ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border-subtle">
                          <div className="flex flex-wrap items-center gap-2">
                            {!cap.isLocal ? (
                              <button
                                type="button"
                                data-testid={`workload-eligible-${cap.computerId}`}
                                aria-pressed={cap.autoEligible}
                                disabled={workloadBusy === `elig-${cap.computerId}`}
                                onClick={async () => {
                                  setWorkloadBusy(`elig-${cap.computerId}`);
                                  try {
                                    await updateWorkloadPolicy({
                                      computerId: cap.computerId,
                                      autoEligible: !cap.autoEligible,
                                    });
                                  } catch (err) {
                                    showToast(formatApiError(err));
                                  } finally {
                                    setWorkloadBusy(null);
                                  }
                                }}
                                className={cn(
                                  'rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors duration-fast',
                                  cap.autoEligible
                                    ? 'border-fg-primary bg-surface-2 text-fg-primary'
                                    : 'border-border-subtle bg-surface text-fg-secondary',
                                )}
                              >
                                {cap.autoEligible ? 'Eligible for Auto' : 'Manual pin only'}
                              </button>
                            ) : (
                              <span className="font-mono text-[10px] text-fg-secondary">
                                Eligible for Auto
                              </span>
                            )}

                            <label className="inline-flex items-center gap-1 text-[10.5px] text-fg-secondary">
                              <span>Max</span>
                              <select
                                aria-label={`Max concurrent jobs for ${cap.displayName}`}
                                data-testid={`workload-cap-${cap.computerId}`}
                                value={cap.maxConcurrentJobs}
                                disabled={workloadBusy === `cap-${cap.computerId}`}
                                onChange={async (e) => {
                                  const nextCap = Number(e.target.value);
                                  setWorkloadBusy(`cap-${cap.computerId}`);
                                  try {
                                    await updateWorkloadPolicy({
                                      computerId: cap.computerId,
                                      maxConcurrentJobs: nextCap,
                                    });
                                  } catch (err) {
                                    showToast(formatApiError(err));
                                  } finally {
                                    setWorkloadBusy(null);
                                  }
                                }}
                                className="h-6 rounded border border-border-subtle bg-surface px-1.5 font-mono text-[10.5px] text-fg-primary focus:border-accent focus:outline-none"
                              >
                                {[1, 2, 3, 4].map((n) => (
                                  <option key={n} value={n}>
                                    {n}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>

                          {!cap.isLocal && cap.online ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              data-testid={`workload-mark-offline-${cap.computerId}`}
                              disabled={workloadBusy === `off-${cap.computerId}`}
                              onClick={async () => {
                                setWorkloadBusy(`off-${cap.computerId}`);
                                try {
                                  const res = await markComputerOffline(cap.computerId);
                                  const parts: string[] = [];
                                  if (res.reassignedItems.length > 0) {
                                    parts.push(`${res.reassignedItems.length} moved to online computer`);
                                  }
                                  if (res.needsReviewItems.length > 0) {
                                    parts.push(`${res.needsReviewItems.length} needs review (not repeated)`);
                                  }
                                  if (res.pausedPinnedItems.length > 0) {
                                    parts.push(`${res.pausedPinnedItems.length} pinned paused`);
                                  }
                                  showToast(
                                    parts.length > 0
                                      ? `${cap.displayName} offline: ${parts.join(', ')}.`
                                      : `${cap.displayName} marked offline.`,
                                  );
                                } catch (err) {
                                  showToast(formatApiError(err));
                                } finally {
                                  setWorkloadBusy(null);
                                }
                              }}
                            >
                              <WifiOff className="h-3 w-3" aria-hidden="true" />
                              <span>Take offline</span>
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Distributed Workload Queue & Placement Audit */}
            {(() => {
              const allItems = workloadOverview?.items ?? [];
              const filteredItems = allItems.filter((it) => {
                if (workloadFilter === 'active') {
                  return it.status === 'running' || it.status === 'assigned' || it.status === 'queued';
                }
                if (workloadFilter === 'attention') {
                  return (
                    it.status === 'needs_review' ||
                    it.status === 'blocked' ||
                    it.status === 'paused_offline'
                  );
                }
                if (workloadFilter === 'done') {
                  return it.status === 'completed' || it.status === 'stopped';
                }
                return true;
              });
              return (
                <div
                  data-testid="workload-queue-panel"
                  className="pt-2.5 border-t border-border-subtle space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                      Workload placement log ({filteredItems.length})
                    </h3>
                    <div
                      role="group"
                      aria-label="Filter workload queue"
                      className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
                    >
                      {(
                        [
                          ['all', 'All'],
                          ['active', 'Active'],
                          ['attention', 'Needs attention'],
                          ['done', 'Finished'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={workloadFilter === val}
                          onClick={() => setWorkloadFilter(val)}
                          className={cn(
                            'rounded-full px-2 h-6 text-[10.5px] font-semibold transition-colors duration-fast',
                            workloadFilter === val
                              ? 'bg-accent text-accent-fg shadow-xs'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredItems.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border-subtle bg-canvas px-3 py-4 text-center text-xs text-fg-secondary">
                      No distributed tasks yet. Set a bot to Auto in Bot Profile and turn on
                      auto-distribute to balance independent work across eligible computers.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {filteredItems.slice(0, 15).map((item) => {
                        const needsReview = item.status === 'needs_review';
                        const isActive =
                          item.status === 'running' || item.status === 'assigned';
                        return (
                          <div
                            key={item.id}
                            data-workload-item={item.id}
                            data-workload-status={item.status}
                            className={cn(
                              'rounded-xl border bg-canvas p-3 space-y-2 text-xs',
                              needsReview || item.status === 'blocked' || item.status === 'paused_offline'
                                ? 'border-danger-border'
                                : 'border-border-subtle',
                            )}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-fg-primary">
                                    {item.minionName}
                                  </span>
                                  <span className="rounded-full border border-border-subtle bg-surface px-1.5 py-px font-mono text-[9.5px] uppercase text-fg-secondary">
                                    {item.placementMode === 'auto' ? 'Auto' : 'Pinned'}
                                  </span>
                                  <span className="font-mono text-[10.5px] text-fg-primary">
                                    → {item.selectedComputerName || 'Waiting'}
                                  </span>
                                  {item.selectedProviderId ? (
                                    <span className="rounded-full border border-border-subtle bg-surface px-1.5 py-px font-mono text-[9.5px] text-fg-secondary">
                                      {item.selectedProviderId}
                                      {item.selectedModelId ? ` · ${item.selectedModelId}` : ''}
                                    </span>
                                  ) : null}
                                  <span
                                    className={cn(
                                      'rounded-full border px-2 py-px font-mono text-[9.5px] font-semibold uppercase',
                                      workloadStatusTone(item.status),
                                    )}
                                  >
                                    {workloadStatusLabel(item.status)}
                                  </span>
                                  {item.reassignedFromComputerId ? (
                                    <span className="rounded-full border border-border-strong bg-surface-2 px-1.5 py-px font-mono text-[9.5px] text-fg-primary">
                                      Reassigned after offline
                                    </span>
                                  ) : null}
                                </div>
                                <p className="text-fg-primary font-medium">{item.promptText}</p>
                                <p className="text-[11px] text-fg-secondary leading-relaxed">
                                  {item.decisionReason}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {isActive ? (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={workloadBusy === `stop-${item.id}`}
                                    onClick={async () => {
                                      setWorkloadBusy(`stop-${item.id}`);
                                      try {
                                        await completeWorkloadItem(
                                          item.id,
                                          'stopped',
                                          'Stopped by owner.',
                                        );
                                        showToast(`Stopped task for ${item.minionName}.`);
                                      } catch (err) {
                                        showToast(formatApiError(err));
                                      } finally {
                                        setWorkloadBusy(null);
                                      }
                                    }}
                                  >
                                    <Square className="h-3 w-3" aria-hidden="true" />
                                    <span>Stop</span>
                                  </Button>
                                ) : null}
                                {onOpenMinionChat ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => onOpenMinionChat(item.minionId)}
                                  >
                                    <span>Open chat</span>
                                  </Button>
                                ) : null}
                              </div>
                            </div>

                            {needsReview ? (
                              <div
                                data-testid={`workload-review-actions-${item.id}`}
                                className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-danger-border/50"
                              >
                                <span className="text-[11px] font-medium text-danger-ink mr-1">
                                  Verify outcome before retrying:
                                </span>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={workloadBusy === `rev-${item.id}`}
                                  onClick={async () => {
                                    setWorkloadBusy(`rev-${item.id}`);
                                    try {
                                      await resolveWorkloadReview({
                                        itemId: item.id,
                                        outcome: 'completed',
                                        note: 'Owner confirmed external action already completed.',
                                      });
                                      showToast('Marked completed without repeating.');
                                    } catch (err) {
                                      showToast(formatApiError(err));
                                    } finally {
                                      setWorkloadBusy(null);
                                    }
                                  }}
                                >
                                  Confirm completed
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={workloadBusy === `rev-${item.id}`}
                                  onClick={async () => {
                                    setWorkloadBusy(`rev-${item.id}`);
                                    try {
                                      await resolveWorkloadReview({
                                        itemId: item.id,
                                        outcome: 'stopped',
                                        note: 'Owner closed uncertain task without retrying.',
                                      });
                                      showToast('Closed without retrying.');
                                    } catch (err) {
                                      showToast(formatApiError(err));
                                    } finally {
                                      setWorkloadBusy(null);
                                    }
                                  }}
                                >
                                  Close without retry
                                </Button>
                                <Button
                                  variant="action"
                                  size="sm"
                                  disabled={workloadBusy === `rev-${item.id}`}
                                  onClick={async () => {
                                    setWorkloadBusy(`rev-${item.id}`);
                                    try {
                                      await resolveWorkloadReview({
                                        itemId: item.id,
                                        outcome: 'verified_not_started_requeue',
                                        note: 'Owner verified action did not run and requested placement on an online computer.',
                                      });
                                      showToast('Re-placed on an eligible online computer.');
                                    } catch (err) {
                                      showToast(formatApiError(err));
                                    } finally {
                                      setWorkloadBusy(null);
                                    }
                                  }}
                                >
                                  Verified not started · re-run
                                </Button>
                              </div>
                            ) : null}

                            {item.excludedCandidates.length > 0 ? (
                              <details className="pt-1 border-t border-border-subtle text-[11px] text-fg-secondary">
                                <summary className="cursor-pointer font-medium hover:text-fg-primary select-none">
                                  Excluded computers ({item.excludedCandidates.length})
                                </summary>
                                <ul className="mt-1.5 space-y-1 pl-3 list-disc">
                                  {item.excludedCandidates.map((ex) => (
                                    <li key={`${item.id}-${ex.computerId}`}>
                                      <span className="font-semibold text-fg-primary">
                                        {ex.computerName}:
                                      </span>{' '}
                                      {ex.reason}
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </section>

          {/* Recent Remote Bot Runs */}
          {remoteJobs.length > 0 ? (
            <section
              aria-label="Recent remote runs"
              data-testid="computers-remote-jobs"
              className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-fg-primary">
                  Recent remote runs ({remoteJobs.length})
                </h2>
                <span className="font-mono text-[10.5px] text-fg-secondary">
                  Usage rolls into combined and per-computer totals
                </span>
              </div>
              <div className="space-y-1.5">
                {remoteJobs.slice(0, 10).map((job) => {
                  const needsAttention =
                    job.status === 'needs_review' ||
                    job.status === 'disconnected' ||
                    job.status === 'awaiting_approval';
                  return (
                    <div
                      key={job.id}
                      data-remote-job-row={job.id}
                      className={cn(
                        'rounded-xl border bg-canvas px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs',
                        needsAttention ? 'border-danger-border' : 'border-border-subtle',
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-fg-primary">{job.minionName}</span>
                          <span className="font-mono text-[10px] text-fg-secondary">
                            → {job.assignedComputerName}
                          </span>
                          {job.resolvedAccountName ? (
                            <span className="rounded-full border border-border-subtle bg-surface px-2 py-px font-mono text-[10px] text-fg-secondary">
                              {job.resolvedAccountName}
                              {job.resolvedModelId ? ` · ${job.resolvedModelId}` : ''}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              'rounded-full border px-2 py-px font-mono text-[9.5px] font-semibold uppercase',
                              needsAttention
                                ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                : job.status === 'completed'
                                  ? 'border-fg-primary bg-fg-primary text-canvas'
                                  : 'border-border-subtle bg-surface text-fg-secondary',
                            )}
                          >
                            {job.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="text-[11px] text-fg-secondary truncate">
                          {job.progressText || job.promptText}
                        </p>
                      </div>
                      {onOpenMinionChat ? (
                        <Button
                          variant={needsAttention ? 'action' : 'secondary'}
                          size="sm"
                          onClick={() => onOpenMinionChat(job.minionId)}
                        >
                          <span>{needsAttention ? 'Review in chat' : 'Open chat'}</span>
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Visible Network Activity Log */}
          <section
            aria-label="Network activity log"
            data-testid="computers-activity-log"
            className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-fg-primary" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-fg-primary">
                  Network activity log ({filteredActivity.length})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Filter network activity by route"
                  className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
                >
                  {(
                    [
                      ['all', 'All routes'],
                      ['lan', 'LAN'],
                      ['tailscale', 'Tailscale'],
                      ['cloudflare', 'Cloudflare'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      data-testid={`activity-route-filter-${val}`}
                      aria-pressed={activityRouteFilter === val}
                      onClick={() => setActivityRouteFilter(val)}
                      className={cn(
                        'rounded-full px-2 h-6 text-[10.5px] font-semibold transition-colors duration-fast',
                        activityRouteFilter === val
                          ? 'bg-accent text-accent-fg shadow-xs'
                          : 'text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div
                  role="group"
                  aria-label="Filter network activity"
                  className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
                >
                  {(
                    [
                      ['all', 'All'],
                      ['allowed', 'Allowed'],
                      ['blocked', 'Denied & revoked'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={activityFilter === val}
                      onClick={() => setActivityFilter(val)}
                      className={cn(
                        'rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                        activityFilter === val
                          ? 'bg-accent text-accent-fg shadow-xs'
                          : 'text-fg-secondary hover:text-fg-primary',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredActivity.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-subtle bg-canvas px-3 py-4 text-center text-xs text-fg-secondary">
                No network activity recorded yet.
              </p>
            ) : (
              <div className="space-y-1.5">
                {filteredActivity.slice(0, 20).map((entry) => (
                  <div
                    key={entry.id}
                    data-network-activity={entry.eventKind}
                    className="rounded-xl border border-border-subtle bg-canvas px-3 py-2 flex flex-wrap items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-px font-mono text-[9.5px] font-semibold uppercase',
                            outcomeTone(entry.outcome),
                          )}
                        >
                          {activityEventLabel(entry.eventKind)}
                        </span>
                        <span className="font-semibold text-fg-primary">
                          {entry.deviceName || 'Unknown computer'}
                        </span>
                        <span className="font-mono text-[10px] text-fg-secondary">
                          {entry.routeKind.toUpperCase()}
                          {entry.remoteAddr ? ` · ${entry.remoteAddr}` : ''}
                        </span>
                      </div>
                      <p className="text-[11px] text-fg-secondary">{entry.detail}</p>
                    </div>
                    <span className="font-mono text-[10px] text-fg-secondary shrink-0">
                      {formatDateTime(entry.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
