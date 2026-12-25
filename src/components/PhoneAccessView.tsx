import { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Laptop,
  Loader2,
  Power,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  mobilePlatformLabel,
  mobileRouteLabel,
  mobileScopeLabel,
  subscribeMobileGatewayChanges,
  type MobileActivityEntry,
  type MobilePairingScope,
  type MobileRouteKind,
  type PairedPhoneView,
} from '../lib/mobileGatewayApi';
import { encodeQrMatrix, qrMatrixToSvgPath } from '../lib/qrSvg';
import { useMobileGatewayStore } from '../stores/mobileGatewayStore';
import { useToastStore } from '../stores/toastStore';
import {
  Button,
  DotText,
  IndustrialBackdrop,
  isTopOverlayLayer,
  registerOverlayLayer,
  cn,
} from '../ui';

export interface PhoneAccessViewProps {
  onClose?: () => void;
  onOpenComputers?: () => void;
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

function formatCountdown(expiresAt: number, nowMs: number): string {
  const remainingSec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function activityEventLabel(kind: string): string {
  switch (kind) {
    case 'phone_paired':
      return 'Phone paired';
    case 'session_reconnected':
      return 'Reconnected';
    case 'session_disconnected':
      return 'Disconnected';
    case 'phone_revoked':
      return 'Access revoked';
    case 'unpaired_denied':
      return 'Unpaired blocked';
    case 'revoked_denied':
      return 'Revoked blocked';
    case 'auth_denied':
      return 'Auth blocked';
    case 'pairing_denied':
      return 'Pairing blocked';
    case 'frame_rejected':
    case 'plaintext_rejected':
      return 'Tamper blocked';
    case 'invite_created':
      return 'Code created';
    case 'invite_cancelled':
      return 'Code cancelled';
    case 'gateway_enabled':
      return 'Phone Access on';
    case 'gateway_disabled':
      return 'Phone Access off';
    case 'muse_send':
      return 'M Muse chat';
    case 'muse_proposal_resolved':
      return 'Proposal resolved';
    case 'muse_approval_resolved':
      return 'Approval resolved';
    case 'high_risk_approval_resolved':
      return 'High-risk confirmed';
    case 'action_approval_resolved':
      return 'Action resolved';
    case 'scope_denied':
      return 'Scope blocked';
    default:
      return 'Phone event';
  }
}

function outcomeTone(outcome: MobileActivityEntry['outcome']): string {
  if (outcome === 'denied' || outcome === 'revoked') {
    return 'border-danger-border bg-danger-subtle text-danger-ink';
  }
  if (outcome === 'allowed' || outcome === 'reconnected') {
    return 'border-fg-primary bg-fg-primary text-canvas';
  }
  return 'border-border-subtle bg-canvas text-fg-secondary';
}

export function PhoneAccessView({ onClose, onOpenComputers }: PhoneAccessViewProps) {
  const overview = useMobileGatewayStore((s) => s.overview);
  const loading = useMobileGatewayStore((s) => s.loading);
  const storeError = useMobileGatewayStore((s) => s.error);
  const latestInvite = useMobileGatewayStore((s) => s.latestInvite);
  const loadOverview = useMobileGatewayStore((s) => s.loadOverview);
  const updateConfig = useMobileGatewayStore((s) => s.updateConfig);
  const createInvite = useMobileGatewayStore((s) => s.createInvite);
  const cancelInvite = useMobileGatewayStore((s) => s.cancelInvite);
  const revokePhone = useMobileGatewayStore((s) => s.revokePhone);
  const showToast = useToastStore((s) => s.showToast);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<MobileRouteKind>('lan');
  const [selectedScope, setSelectedScope] = useState<MobilePairingScope>('full_control');
  const [inviteLabel, setInviteLabel] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activityFilter, setActivityFilter] = useState<'all' | 'allowed' | 'denied'>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [museMethodsOpen, setMuseMethodsOpen] = useState(false);
  const [relayUrlInput, setRelayUrlInput] = useState('');

  const labelInputId = useId();
  const relayInputId = useId();
  const layerId = useId();

  useEffect(() => {
    void loadOverview();
    let unlisten: (() => void) | null = null;
    void subscribeMobileGatewayChanges(() => {
      void loadOverview();
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [loadOverview]);

  useEffect(() => {
    if (overview?.config.activeRouteKind) {
      setSelectedRoute(overview.config.activeRouteKind);
    }
  }, [overview?.config.activeRouteKind]);

  useEffect(() => {
    setRelayUrlInput(overview?.config.relayUrl ?? '');
  }, [overview?.config.relayUrl]);

  useEffect(() => {
    if (!latestInvite) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [latestInvite]);

  useEffect(() => {
    if (!onClose) return;
    const unregister = registerOverlayLayer(layerId);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopOverlayLayer(layerId)) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unregister();
    };
  }, [layerId, onClose]);

  const qrRender = useMemo(() => {
    if (!latestInvite?.pairingUri) return null;
    try {
      const matrix = encodeQrMatrix(latestInvite.pairingUri);
      return {
        version: matrix.version,
        ...qrMatrixToSvgPath(matrix, 4),
      };
    } catch {
      return null;
    }
  }, [latestInvite?.pairingUri]);

  const filteredActivity = useMemo(() => {
    const rows = overview?.recentActivity ?? [];
    if (activityFilter === 'allowed') {
      return rows.filter(
        (r) => r.outcome === 'allowed' || r.outcome === 'reconnected' || r.outcome === 'recorded',
      );
    }
    if (activityFilter === 'denied') {
      return rows.filter((r) => r.outcome === 'denied' || r.outcome === 'revoked');
    }
    return rows;
  }, [activityFilter, overview?.recentActivity]);

  const activeRouteInfo = useMemo(() => {
    return (
      overview?.routes.find((r) => r.routeKind === selectedRoute) ??
      overview?.routes[0] ??
      null
    );
  }, [overview?.routes, selectedRoute]);

  const activePairedCount = useMemo(
    () => (overview?.pairedPhones ?? []).filter((p) => p.status === 'paired').length,
    [overview?.pairedPhones],
  );
  const onlinePhonesCount = useMemo(
    () => (overview?.pairedPhones ?? []).filter((p) => p.status === 'paired' && p.online).length,
    [overview?.pairedPhones],
  );

  const handleCopy = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast(`${label} copied.`, 2200, true);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      showToast(`Could not copy ${label.toLowerCase()}.`);
    }
  };

  const handleToggleGateway = async () => {
    if (!overview) return;
    const nextEnabled = !overview.config.enabled;
    setBusyAction('toggle');
    try {
      await updateConfig({ enabled: nextEnabled });
      showToast(
        nextEnabled
          ? 'Phone Access is now listening for paired phones.'
          : 'Phone Access turned off. Active phone sessions were disconnected.',
        2800,
        nextEnabled,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectRoute = async (route: MobileRouteKind) => {
    setSelectedRoute(route);
    if (!overview || route === overview.config.activeRouteKind) return;
    setBusyAction(`route:${route}`);
    try {
      await updateConfig({ activeRouteKind: route });
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveRelayUrl = async () => {
    setBusyAction('relay-save');
    try {
      const trimmed = relayUrlInput.trim();
      await updateConfig({ relayUrl: trimmed });
      showToast(
        trimmed
          ? 'Self-hosted E2EE Relay saved. Ready for cellular failover & QR pairing.'
          : 'Relay URL cleared. Direct routes only (zero-cloud default).',
        2800,
        Boolean(trimmed),
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearRelayUrl = async () => {
    setBusyAction('relay-clear');
    try {
      await updateConfig({ relayUrl: '' });
      setRelayUrlInput('');
      showToast('Relay URL cleared. Direct routes only.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateInvite = async () => {
    setBusyAction('invite');
    try {
      await createInvite({
        routeKind: selectedRoute,
        scope: selectedScope,
        label: inviteLabel.trim() || undefined,
      });
      setInviteLabel('');
      showToast('Created a 10-minute single-use QR & pairing code.', 2800, true);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelInvite = async (inviteId: string) => {
    setBusyAction(`cancel:${inviteId}`);
    try {
      await cancelInvite(inviteId);
      showToast('Pairing code cancelled.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokePhone = async (phone: PairedPhoneView) => {
    setBusyAction(`revoke:${phone.phoneId}`);
    try {
      await revokePhone(phone.phoneId, 'Revoked by owner from desktop');
      setConfirmRevokeId(null);
      showToast(`${phone.displayName} was revoked and disconnected immediately.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const inviteExpired = latestInvite ? nowMs >= latestInvite.expiresAt : false;

  return (
    <section
      aria-label="Phone Access"
      className="relative flex-1 min-w-0 h-full flex flex-col bg-canvas text-fg-primary overflow-hidden"
    >
      <IndustrialBackdrop />

      {/* Top Header */}
      <header className="relative z-10 shrink-0 border-b border-border-subtle bg-canvas/95 backdrop-blur-sm px-4 min-[900px]:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to Team"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle bg-surface text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <DotText text="PHONE ACCESS" label="Phone Access" height={15} className="text-fg-primary" />
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider',
                  overview?.running
                    ? 'border-fg-primary bg-fg-primary text-canvas'
                    : 'border-border-subtle bg-subtle text-fg-muted',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    overview?.running ? 'bg-canvas' : 'bg-fg-muted',
                  )}
                  aria-hidden="true"
                />
                {overview?.running
                  ? `Listening · Port ${overview.boundPort ?? overview.config.port}`
                  : 'Off by default'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-fg-muted truncate">
              End-to-end encrypted control for M Bots Mobile. AI logins, Connected App secrets, and browser cookies stay on this computer.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadOverview()}
            disabled={loading}
            aria-label="Refresh Phone Access status"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
            <span>Refresh</span>
          </Button>
          <Button
            variant={overview?.config.enabled ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => void handleToggleGateway()}
            disabled={!overview || busyAction === 'toggle'}
            aria-pressed={overview?.config.enabled ?? false}
          >
            {busyAction === 'toggle' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{overview?.config.enabled ? 'Turn Off' : 'Turn On'}</span>
          </Button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <div className="relative z-10 flex-1 overflow-y-auto px-4 min-[900px]:px-6 py-4 space-y-5">
        {storeError ? (
          <div
            role="alert"
            className="rounded-lg border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink flex items-center gap-2"
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{storeError}</span>
          </div>
        ) : null}

        {/* Host Identity & Security Boundary Bar */}
        <div className="rounded-xl border border-border-subtle bg-surface p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-full border border-border-strong bg-subtle flex items-center justify-center shrink-0">
              <ShieldCheck className="h-5 w-5 text-fg-primary" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-fg-primary truncate">
                  {overview?.hostDisplayName ?? 'This Computer'}
                </span>
                <span className="rounded-full border border-border-subtle bg-subtle px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                  {overview?.protocolVersion ?? 'mbots-mobile-v1'}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 flex-wrap text-xs text-fg-muted">
                <span>Host fingerprint:</span>
                <code className="rounded border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-[11px] font-semibold text-fg-primary tracking-wider">
                  {overview?.hostFingerprint ?? '----'}
                </code>
                {overview?.hostFingerprint ? (
                  <button
                    type="button"
                    onClick={() => void handleCopy('fp', overview.hostFingerprint, 'Host fingerprint')}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors"
                    aria-label="Copy host fingerprint"
                  >
                    {copiedKey === 'fp' ? (
                      <Check className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{copiedKey === 'fp' ? 'Copied' : 'Copy'}</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                Paired Phones
              </div>
              <div className="font-mono text-sm font-semibold text-fg-primary">
                {activePairedCount}{' '}
                <span className="text-xs font-normal text-fg-muted">
                  ({onlinePhonesCount} live)
                </span>
              </div>
            </div>
            <div className="h-7 w-px bg-border-subtle" aria-hidden="true" />
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                Encryption
              </div>
              <div className="font-mono text-xs font-medium text-fg-primary">
                X25519 · ChaCha20
              </div>
            </div>
          </div>
        </div>

        {/* Route Selection Grid */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-widest text-fg-muted">
              Connection Route
            </h2>
            {onOpenComputers ? (
              <button
                type="button"
                onClick={onOpenComputers}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary hover:text-fg-primary transition-colors"
              >
                <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Configure Tailscale & Cloudflare in Paired Computers</span>
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 min-[1020px]:grid-cols-4 gap-2.5">
            {(overview?.routes ?? []).map((route) => {
              const selected = selectedRoute === route.routeKind;
              return (
                <button
                  key={route.routeKind}
                  type="button"
                  onClick={() => void handleSelectRoute(route.routeKind)}
                  disabled={busyAction === `route:${route.routeKind}`}
                  aria-pressed={selected}
                  className={cn(
                    'text-left rounded-xl border p-3 transition-colors duration-fast flex flex-col justify-between gap-2',
                    selected
                      ? 'border-fg-primary bg-surface ring-1 ring-fg-primary'
                      : 'border-border-subtle bg-surface/70 hover:border-border-strong hover:bg-surface',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                      <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{mobileRouteLabel(route.routeKind)}</span>
                    </span>
                    <span
                      className={cn(
                        'rounded-full border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider shrink-0',
                        route.ready
                          ? 'border-fg-primary bg-fg-primary text-canvas'
                          : 'border-border-strong bg-subtle text-fg-secondary',
                      )}
                    >
                      {route.ready ? 'Ready' : 'Setup'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug text-fg-muted break-words">
                    {route.detail}
                  </p>
                </button>
              );
            })}
          </div>

          {selectedRoute === 'relay' ? (
            <div
              data-testid="relay-config-panel"
              className="rounded-xl border border-border-strong bg-surface p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label
                    htmlFor={relayInputId}
                    className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-primary"
                  >
                    Self-Hosted Zero-Knowledge E2EE Relay URL
                  </label>
                  <p className="mt-0.5 text-[11px] text-fg-muted">
                    Zero-cloud default: M Bots never connects to a third-party server. Deploy your own Relay from{' '}
                    <code className="font-mono text-fg-secondary">relay/</code> (Cloudflare Worker or Docker) for cellular failover.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={relayInputId}
                  data-testid="relay-url-input"
                  type="url"
                  value={relayUrlInput}
                  onChange={(e) => setRelayUrlInput(e.target.value)}
                  placeholder="https://relay.yourdomain.com"
                  maxLength={256}
                  className="flex-1 min-w-[220px] rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 font-mono text-xs text-fg-primary placeholder:text-fg-muted focus:border-fg-primary focus:outline-none"
                />
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="save-relay-url"
                  onClick={() => void handleSaveRelayUrl()}
                  disabled={busyAction === 'relay-save' || !relayUrlInput.trim()}
                >
                  {busyAction === 'relay-save' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>Save Relay URL</span>
                </Button>
                {overview?.config.relayUrl ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="clear-relay-url"
                    onClick={() => void handleClearRelayUrl()}
                    disabled={busyAction === 'relay-clear'}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clear</span>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* Pair a Phone Card */}
        <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
                <QrCode className="h-4 w-4" aria-hidden="true" />
                <span>Pair a Phone</span>
              </h2>
              <p className="mt-0.5 text-xs text-fg-muted">
                Generate a single-use 10-minute QR code & 8-character pairing code locked to{' '}
                <strong className="font-medium text-fg-primary">
                  {mobileRouteLabel(selectedRoute)}
                </strong>
                . Five wrong attempts lock the code automatically.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 min-[900px]:grid-cols-12 gap-4 items-start">
            {/* Controls column */}
            <div className="min-[900px]:col-span-5 space-y-3">
              <div>
                <label
                  htmlFor={labelInputId}
                  className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted mb-1"
                >
                  Optional device label
                </label>
                <input
                  id={labelInputId}
                  type="text"
                  value={inviteLabel}
                  onChange={(e) => setInviteLabel(e.target.value)}
                  maxLength={64}
                  placeholder="e.g. Founder Pixel 9"
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-primary placeholder:text-fg-muted focus:border-fg-primary focus:outline-none"
                />
              </div>

              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted mb-1">
                  Phone permission scope
                </div>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Phone permission scope">
                  {(['full_control', 'read_only'] as const).map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => setSelectedScope(scope)}
                      aria-pressed={selectedScope === scope}
                      className={cn(
                        'rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
                        selectedScope === scope
                          ? 'border-fg-primary bg-fg-primary text-canvas font-semibold'
                          : 'border-border-subtle bg-canvas text-fg-secondary hover:bg-hover hover:text-fg-primary',
                      )}
                    >
                      <div>{mobileScopeLabel(scope)}</div>
                      <div
                        className={cn(
                          'text-[10px] mt-0.5',
                          selectedScope === scope ? 'text-canvas/80' : 'text-fg-muted',
                        )}
                      >
                        {scope === 'full_control'
                          ? 'Chat, hire, approve & control'
                          : 'View status & history only'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-1 flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleCreateInvite()}
                  disabled={busyAction === 'invite' || !activeRouteInfo?.ready}
                >
                  {busyAction === 'invite' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {latestInvite && !inviteExpired ? 'Generate New Code' : 'Generate QR & Code'}
                  </span>
                </Button>
                {latestInvite ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleCancelInvite(latestInvite.id)}
                    disabled={busyAction === `cancel:${latestInvite.id}`}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cancel code</span>
                  </Button>
                ) : null}
              </div>

              {!activeRouteInfo?.ready ? (
                <p className="text-[11px] text-fg-muted">
                  {activeRouteInfo?.detail ?? 'Select a ready route above to generate a pairing code.'}
                </p>
              ) : null}
            </div>

            {/* Live QR & Code Display Column */}
            <div className="min-[900px]:col-span-7">
              {latestInvite && !inviteExpired && qrRender ? (
                <div
                  aria-live="polite"
                  className="rounded-xl border border-border-strong bg-canvas p-4 flex flex-col sm:flex-row items-center sm:items-start gap-4"
                >
                  {/* Always dark-on-white high contrast quiet zone so phone cameras scan reliably in Dark Mode */}
                  <div className="shrink-0 rounded-xl bg-white p-2.5 border border-black/15 shadow-sm">
                    <svg
                      role="img"
                      aria-label={`Phone pairing QR code for ${overview?.hostDisplayName ?? 'M Bots'}`}
                      viewBox={`0 0 ${qrRender.viewBoxSize} ${qrRender.viewBoxSize}`}
                      className="h-40 w-40 block"
                      shapeRendering="crispEdges"
                    >
                      <rect
                        width={qrRender.viewBoxSize}
                        height={qrRender.viewBoxSize}
                        fill="#FFFFFF"
                      />
                      <path d={qrRender.pathData} fill="#000000" />
                    </svg>
                  </div>

                  <div className="flex-1 min-w-0 space-y-2.5 w-full">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-fg-muted">
                        Manual Pairing Code
                      </span>
                      <span className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-fg-primary">
                        Expires in {formatCountdown(latestInvite.expiresAt, nowMs)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <code
                        data-testid="mobile-pairing-code"
                        className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 font-mono text-lg font-bold tracking-[0.18em] text-fg-primary"
                      >
                        {latestInvite.pairingCode}
                      </code>
                      {latestInvite.pairingCode ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void handleCopy('code', latestInvite.pairingCode!, 'Pairing code')
                          }
                        >
                          {copiedKey === 'code' ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{copiedKey === 'code' ? 'Copied' : 'Copy code'}</span>
                        </Button>
                      ) : null}
                    </div>

                    {latestInvite.wsUrl ? (
                      <div className="text-[11px] text-fg-muted break-all">
                        Endpoint:{' '}
                        <code className="font-mono text-fg-secondary">{latestInvite.wsUrl}</code>
                      </div>
                    ) : null}

                    {latestInvite.pairingUri ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy('uri', latestInvite.pairingUri!, 'Pairing link')
                        }
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary hover:text-fg-primary transition-colors"
                      >
                        {copiedKey === 'uri' ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>Copy full mbots-mobile:// pairing link</span>
                      </button>
                    ) : null}

                    <p className="text-[11px] leading-relaxed text-fg-muted">
                      Scan with M Bots Mobile and verify the host fingerprint{' '}
                      <code className="font-mono text-fg-primary">
                        {overview?.hostFingerprint.slice(0, 9)}
                      </code>{' '}
                      matches before confirming.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border-strong bg-canvas/60 p-5 text-center space-y-1.5">
                  <Smartphone className="h-6 w-6 mx-auto text-fg-muted" aria-hidden="true" />
                  <div className="text-xs font-medium text-fg-primary">
                    {inviteExpired ? 'Pairing code expired' : 'No active pairing code'}
                  </div>
                  <p className="text-[11px] text-fg-muted max-w-sm mx-auto">
                    Click <strong className="font-medium text-fg-primary">Generate QR & Code</strong>{' '}
                    to turn on Phone Access and display a single-use scannable QR code.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* M Muse Mobile Companion API (`muse-v1` over `mbots-mobile-v1`) */}
        <div
          data-testid="phone-muse-companion-card"
          className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Sparkles className="h-4 w-4 text-fg-primary shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-fg-primary">
                  M Muse Mobile Companion API
                </h2>
                <span
                  data-testid="phone-muse-namespace-badge"
                  className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-fg-primary"
                >
                  {overview?.museNamespaceVersion ?? 'muse-v1'}
                </span>
                <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                  {overview?.museRpcMethods.length ?? 14} calls · {overview?.museEvents.length ?? 4} live events
                </span>
              </div>
              <p className="text-xs text-fg-muted leading-relaxed">
                Ready for the separate MBOT Mobile app over your encrypted link — talk to M Muse,
                open pinned Spaces, receive Heartbeat alerts, and confirm payments or destructive
                actions that are locked out of Telegram &amp; WhatsApp.
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant="secondary"
                size="sm"
                data-testid="phone-muse-copy-spec"
                onClick={() => {
                  const summary = [
                    `Protocol: ${overview?.protocolVersion ?? 'mbots-mobile-v1'}`,
                    `Namespace: ${overview?.museNamespaceVersion ?? 'muse-v1'}`,
                    `Host: ${overview?.hostDisplayName ?? 'This Computer'} (${overview?.hostFingerprint.slice(0, 9) ?? '----'})`,
                    `Endpoint: ${activeRouteInfo?.wsUrl || `ws://${overview?.localLanIp ?? '127.0.0.1'}:${overview?.config.port ?? 48164}/ws/mobile`}`,
                    `Contract file: shared/mobile-protocol/muse-v1.json`,
                  ].join('\n');
                  void handleCopy('muse-spec', summary, 'Companion connection details');
                }}
              >
                {copiedKey === 'muse-spec' ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedKey === 'muse-spec' ? 'Copied' : 'Copy details'}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-testid="phone-muse-methods-toggle"
                aria-expanded={museMethodsOpen}
                onClick={() => setMuseMethodsOpen((prev) => !prev)}
              >
                {museMethodsOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{museMethodsOpen ? 'Hide methods' : 'Inspect calls'}</span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2">
              <div className="font-semibold text-fg-primary">Full control phones</div>
              <p className="mt-0.5 text-fg-muted">
                Send prompts, stop tasks, create Spaces, acknowledge Heartbeats, hire proposed
                bots, and confirm high-risk approvals.
              </p>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2">
              <div className="font-semibold text-fg-primary">Read only phones</div>
              <p className="mt-0.5 text-fg-muted">
                View M Muse pulse, conversations, Spaces, and pending approvals. Every write or
                approval command is strictly blocked.
              </p>
            </div>
          </div>

          {museMethodsOpen ? (
            <div
              data-testid="phone-muse-methods-drawer"
              className="rounded-lg border border-border-subtle bg-canvas p-3 space-y-2.5"
            >
              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted mb-1.5">
                  Encrypted M Muse calls ({overview?.museRpcMethods.length ?? 0})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(overview?.museRpcMethods ?? []).map((method) => (
                    <code
                      key={method}
                      className="rounded border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[10.5px] text-fg-primary"
                    >
                      {method}
                    </code>
                  ))}
                </div>
              </div>
              <div className="pt-2 border-t border-border-subtle">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted mb-1.5">
                  Live encrypted push events ({overview?.museEvents.length ?? 0})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(overview?.museEvents ?? []).map((ev) => (
                    <code
                      key={ev}
                      className="rounded border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10.5px] text-fg-primary"
                    >
                      {ev}
                    </code>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-fg-muted">
                Zero AI logins, Connected App secrets, Telegram/WhatsApp tokens, or Voice keys ever
                leave this computer.
              </p>
            </div>
          ) : null}
        </div>

        {/* Paired Phones List */}
        <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-widest text-fg-muted">
              Paired Phones ({overview?.pairedPhones.length ?? 0})
            </h2>
          </div>

          {!overview || overview.pairedPhones.length === 0 ? (
            <div className="rounded-lg border border-border-subtle bg-canvas px-4 py-5 text-center text-xs text-fg-muted">
              No phones paired yet. Pair your Android phone above to chat, approve actions, and monitor Usage away from your desk.
            </div>
          ) : (
            <div className="space-y-2">
              {overview.pairedPhones.map((phone) => {
                const isRevoked = phone.status === 'revoked';
                const confirming = confirmRevokeId === phone.phoneId;
                return (
                  <div
                    key={phone.phoneId}
                    className="rounded-lg border border-border-subtle bg-canvas p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={cn(
                          'mt-0.5 h-8 w-8 rounded-full border flex items-center justify-center shrink-0',
                          isRevoked
                            ? 'border-danger-border bg-danger-subtle text-danger-ink'
                            : 'border-border-strong bg-subtle text-fg-primary',
                        )}
                      >
                        <Smartphone className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-fg-primary truncate">
                            {phone.displayName}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary">
                            {mobilePlatformLabel(phone.platform)}
                            {phone.osVersion ? ` · ${phone.osVersion}` : ''}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary">
                            {mobileRouteLabel(phone.lastRouteKind)}
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                              isRevoked
                                ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                : phone.online
                                  ? 'border-fg-primary bg-fg-primary text-canvas'
                                  : 'border-border-subtle bg-subtle text-fg-muted',
                            )}
                          >
                            {isRevoked ? 'Revoked' : phone.online ? 'Online now' : 'Offline'}
                          </span>
                        </div>
                        <div className="text-[11px] text-fg-muted flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>Scope: {mobileScopeLabel(phone.scope)}</span>
                          <span>Fingerprint: {phone.deviceFingerprint}</span>
                          <span>Last seen: {formatDateTime(phone.lastSeenAt)}</span>
                        </div>
                        {isRevoked && phone.revokedReason ? (
                          <div className="text-[11px] text-danger-ink">
                            Revoked {formatDateTime(phone.revokedAt)} — {phone.revokedReason}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {!isRevoked ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {confirming ? (
                          <>
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => void handleRevokePhone(phone)}
                              disabled={busyAction === `revoke:${phone.phoneId}`}
                            >
                              {busyAction === `revoke:${phone.phoneId}` ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>Confirm Revoke</span>
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setConfirmRevokeId(null)}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setConfirmRevokeId(phone.phoneId)}
                            className="text-danger-ink hover:border-danger-border hover:bg-danger-subtle"
                          >
                            <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Revoke Access</span>
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Phone Activity Log */}
        <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-widest text-fg-muted">
              Phone Activity Log
            </h2>
            <div className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas p-0.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'allowed', label: 'Allowed' },
                  { id: 'denied', label: 'Denied & Revoked' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivityFilter(tab.id)}
                  aria-pressed={activityFilter === tab.id}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                    activityFilter === tab.id
                      ? 'bg-fg-primary text-canvas'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredActivity.length === 0 ? (
            <div className="rounded-lg border border-border-subtle bg-canvas px-4 py-4 text-center text-xs text-fg-muted">
              No phone access activity recorded for this filter yet.
            </div>
          ) : (
            <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-canvas overflow-hidden">
              {filteredActivity.slice(0, 25).map((entry) => (
                <div
                  key={entry.id}
                  className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span
                      className={cn(
                        'rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider shrink-0',
                        outcomeTone(entry.outcome),
                      )}
                    >
                      {activityEventLabel(entry.eventKind)}
                    </span>
                    <span className="font-mono text-[10px] uppercase text-fg-muted shrink-0">
                      {entry.routeKind}
                    </span>
                    {entry.phoneName ? (
                      <span className="font-medium text-fg-primary truncate">
                        {entry.phoneName}
                      </span>
                    ) : null}
                    <span className="text-fg-secondary break-words">{entry.detail}</span>
                  </div>
                  <span className="font-mono text-[10px] text-fg-muted shrink-0">
                    {formatDateTime(entry.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
