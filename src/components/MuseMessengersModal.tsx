import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  MessageCircle,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  UserX,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import type {
  DispatchMessengerApprovalInput,
  DispatchMessengerApprovalResult,
  InboundMessengerOutcome,
  MessengerPairingCodeView,
  MuseMessengerPlatform,
  MuseMessengersOverview,
  MuseMessengerView,
  UpdateMuseMessengerConfigInput,
} from '../lib/museApi';
import { useToastStore } from '../stores/toastStore';
import { Button, IconButton, cn } from '../ui';

export interface MuseMessengersModalProps {
  open: boolean;
  overview: MuseMessengersOverview | null;
  busy: boolean;
  latestPairingCode: MessengerPairingCodeView | null;
  onClose: () => void;
  onUpdateConfig: (input: UpdateMuseMessengerConfigInput) => Promise<void>;
  onSaveSecret: (platform: MuseMessengerPlatform, secret: string | null) => Promise<void>;
  onCreatePairingCode: (platform: MuseMessengerPlatform) => Promise<MessengerPairingCodeView | null>;
  onRevoke: (platform: MuseMessengerPlatform) => Promise<void>;
  onDispatchApproval: (
    input: DispatchMessengerApprovalInput,
  ) => Promise<DispatchMessengerApprovalResult | null>;
  onSimulateInbound: (
    platform: MuseMessengerPlatform,
    senderId: string,
    senderName: string,
    text: string,
  ) => Promise<InboundMessengerOutcome | null>;
}

function statusMeta(view: MuseMessengerView | null): { label: string; tone: string } {
  if (!view || !view.enabled) {
    return {
      label: 'Off',
      tone: 'border-border-subtle bg-subtle text-fg-secondary',
    };
  }
  if (view.paired) {
    return {
      label: 'Connected & allowlisted',
      tone: 'border-border-strong bg-accent text-accent-fg',
    };
  }
  if (view.lastStatus === 'awaiting_pairing') {
    return {
      label: 'Ready to pair',
      tone: 'border-border-strong bg-surface text-fg-primary',
    };
  }
  return {
    label: 'Setup needed',
    tone: 'border-border-subtle bg-surface text-fg-secondary',
  };
}

function outcomeBadgeMeta(outcome: string): { label: string; className: string } {
  switch (outcome) {
    case 'paired':
    case 'approved':
    case 'allowed':
      return {
        label: outcome === 'paired' ? 'Paired' : outcome === 'approved' ? 'Approved' : 'Allowed',
        className: 'border-border-strong bg-subtle text-fg-primary',
      };
    case 'denied_unpaired':
      return {
        label: 'Blocked stranger',
        className: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'denied_high_risk':
    case 'blocked_desktop_only':
      return {
        label: 'Desktop-only lock',
        className: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'revoked':
      return {
        label: 'Revoked',
        className: 'border-danger-border bg-danger-subtle text-danger-ink',
      };
    case 'secret_saved':
      return {
        label: 'Vault saved',
        className: 'border-border-strong bg-surface text-fg-primary',
      };
    case 'secret_cleared':
      return {
        label: 'Vault cleared',
        className: 'border-border-subtle bg-surface text-fg-secondary',
      };
    case 'pairing_code_created':
      return {
        label: 'Pairing code',
        className: 'border-border-subtle bg-surface text-fg-primary',
      };
    case 'approval_dispatched':
      return {
        label: 'Approval sent',
        className: 'border-border-subtle bg-surface text-fg-primary',
      };
    case 'config_updated':
      return {
        label: 'Settings updated',
        className: 'border-border-subtle bg-surface text-fg-secondary',
      };
    default:
      return {
        label: outcome.replace(/_/g, ' '),
        className: 'border-border-subtle bg-surface text-fg-secondary',
      };
  }
}

export function MuseMessengersModal({
  open,
  overview,
  busy,
  latestPairingCode,
  onClose,
  onUpdateConfig,
  onSaveSecret,
  onCreatePairingCode,
  onRevoke,
  onDispatchApproval,
  onSimulateInbound,
}: MuseMessengersModalProps) {
  const showToast = useToastStore((s) => s.showToast);
  const [tab, setTab] = useState<'telegram' | 'whatsapp' | 'log'>('telegram');
  const bodyRef = useRef<HTMLDivElement>(null);

  // Form drafts
  const [tgTokenDraft, setTgTokenDraft] = useState('');
  const [tgLabelDraft, setTgLabelDraft] = useState('');
  const [waPhoneDraft, setWaPhoneDraft] = useState('');
  const [waTokenDraft, setWaTokenDraft] = useState('');
  const [waQrDraft, setWaQrDraft] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);

  // Collapsible offline security tester
  const [simOpen, setSimOpen] = useState(false);
  const [simSenderId, setSimSenderId] = useState('owner-1001');
  const [simSenderName, setSimSenderName] = useState('Workspace Owner');
  const [simText, setSimText] = useState('');
  const [simResult, setSimResult] = useState<InboundMessengerOutcome | null>(null);

  const tg = overview?.telegram ?? null;
  const wa = overview?.whatsapp ?? null;

  useEffect(() => {
    if (!tg) return;
    setTgLabelDraft(tg.botLabel);
  }, [tg]);

  useEffect(() => {
    if (!wa) return;
    setWaPhoneDraft(wa.phoneNumberId);
    setWaQrDraft(wa.qrBridgeUrl);
  }, [wa]);

  useEffect(() => {
    if (!open) {
      setInlineError(null);
      return;
    }
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [tab, open]);

  if (!open) return null;

  const activePlatform: MuseMessengerPlatform = tab === 'whatsapp' ? 'whatsapp' : 'telegram';
  const activeView = activePlatform === 'whatsapp' ? wa : tg;
  const activeCode =
    latestPairingCode && latestPairingCode.platform === activePlatform
      ? latestPairingCode
      : null;

  const handleSaveToken = async (platform: MuseMessengerPlatform, raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setInlineError(null);
    try {
      await onSaveSecret(platform, clean);
      if (platform === 'telegram') setTgTokenDraft('');
      else setWaTokenDraft('');
    } catch (err) {
      setInlineError(formatApiError(err));
    }
  };

  const handleUpdate = async (input: UpdateMuseMessengerConfigInput) => {
    setInlineError(null);
    try {
      await onUpdateConfig(input);
    } catch (err) {
      setInlineError(formatApiError(err));
    }
  };

  const handleRunSim = async () => {
    const text = simText.trim();
    if (!text) return;
    setInlineError(null);
    try {
      const outcome = await onSimulateInbound(
        activePlatform,
        simSenderId.trim() || 'owner-1001',
        simSenderName.trim() || 'Workspace Owner',
        text,
      );
      if (outcome) {
        setSimResult(outcome);
        setSimText('');
      }
    } catch (err) {
      setInlineError(formatApiError(err));
    }
  };

  const handleTestPaymentLock = async () => {
    setInlineError(null);
    try {
      const res = await onDispatchApproval({
        platform: activePlatform,
        targetKind: 'action_approval',
        targetId: `pay-${Date.now()}`,
        riskLevel: 'money',
        summary: 'Pay vendor invoice $2,400',
      });
      if (res) {
        showToast('High-risk payment locked to Desktop or paired Mobile app.');
      }
    } catch (err) {
      setInlineError(formatApiError(err));
    }
  };

  const logEntries = overview?.recentLog ?? [];
  const pendingApprovals = overview?.pendingApprovals ?? [];
  const pill = statusMeta(activeView);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="M Muse Messaging Connectors"
      data-testid="muse-messengers-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl max-h-[calc(100vh-2rem)] flex flex-col overflow-hidden rounded-2xl border border-border-strong bg-canvas shadow-xl">
        {/* Header */}
        <header className="h-12 shrink-0 border-b border-border-subtle bg-sidebar px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <MessageCircle className="h-4 w-4 text-fg-primary shrink-0" aria-hidden="true" />
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-fg-primary truncate">
              M Muse · Messaging
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-border-subtle bg-surface p-0.5">
              <button
                type="button"
                data-testid="muse-msg-tab-telegram"
                aria-pressed={tab === 'telegram'}
                onClick={() => {
                  setTab('telegram');
                  setInlineError(null);
                  setSimResult(null);
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                  tab === 'telegram'
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                Telegram
              </button>
              <button
                type="button"
                data-testid="muse-msg-tab-whatsapp"
                aria-pressed={tab === 'whatsapp'}
                onClick={() => {
                  setTab('whatsapp');
                  setInlineError(null);
                  setSimResult(null);
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                  tab === 'whatsapp'
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                WhatsApp
              </button>
              <button
                type="button"
                data-testid="muse-msg-tab-log"
                aria-pressed={tab === 'log'}
                onClick={() => {
                  setTab('log');
                  setInlineError(null);
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                  tab === 'log'
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                Security Log{logEntries.length > 0 ? ` (${logEntries.length})` : ''}
              </button>
            </div>

            <IconButton
              aria-label="Close messaging settings"
              size="sm"
              data-testid="muse-messengers-close"
              onClick={onClose}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        </header>

        {/* Body */}
        <div ref={bodyRef} className="flex-1 min-h-0 overflow-y-auto mbots-scroll p-4 space-y-4">
          {inlineError ? (
            <div
              role="alert"
              data-testid="muse-msg-error"
              className="flex items-start gap-2 rounded-xl border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{inlineError}</span>
            </div>
          ) : null}

          {/* Tiered Security Guardrail Notice */}
          <section
            aria-label="Tiered approval safety rules"
            className="flex items-start gap-2.5 rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5"
          >
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-fg-primary" aria-hidden="true" />
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-fg-primary">
                Strict single-owner allowlist &amp; tiered approval lock
              </div>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                Only your paired account can message M Muse. Routine actions can confirm with a
                single-use 4-digit code in chat, while payments and destructive actions are always
                locked to M Bots Desktop or your paired Mobile app.
              </p>
            </div>
          </section>

          {tab === 'log' ? (
            <div data-testid="muse-msg-log-panel" className="space-y-4">
              {pendingApprovals.length > 0 ? (
                <section aria-label="Tracked chat approval challenges" className="space-y-2">
                  <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Approval challenges ({pendingApprovals.length})
                  </h2>
                  <ul className="space-y-1.5">
                    {pendingApprovals.map((appr) => {
                      const locked = appr.status === 'blocked_desktop_only';
                      return (
                        <li
                          key={appr.id}
                          data-testid="muse-msg-approval-row"
                          className={cn(
                            'rounded-xl border px-3 py-2.5 text-xs space-y-1',
                            locked
                              ? 'border-danger-border bg-danger-subtle text-danger-ink'
                              : 'border-border-subtle bg-surface text-fg-primary',
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">{appr.summary}</span>
                            <span className="inline-flex items-center gap-1 rounded-full border border-current/25 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase">
                              {locked ? (
                                <>
                                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                  <span>Desktop / Mobile only</span>
                                </>
                              ) : (
                                <span>Code {appr.codeHint || 'active'}</span>
                              )}
                            </span>
                          </div>
                          <div className="text-[11px] opacity-85">
                            {appr.platform === 'telegram' ? 'Telegram' : 'WhatsApp'} ·{' '}
                            {locked
                              ? 'Blocked in chat — confirm inside M Bots Desktop or Mobile.'
                              : 'Waiting for single-use APPROVE or DECLINE reply.'}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}

              <section aria-label="Messaging security log" className="space-y-2">
                <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                  Security &amp; pairing activity ({logEntries.length})
                </h2>
                {logEntries.length === 0 ? (
                  <p className="rounded-xl border border-border-subtle bg-surface px-3.5 py-4 text-xs text-fg-secondary">
                    No messaging activity yet. Both Telegram and WhatsApp stay completely off until
                    you turn one on.
                  </p>
                ) : (
                  <ul data-testid="muse-msg-log-list" className="space-y-1.5">
                    {logEntries.map((entry) => {
                      const badge = outcomeBadgeMeta(entry.outcome);
                      return (
                        <li
                          key={entry.id}
                          data-testid="muse-msg-log-row"
                          data-outcome={entry.outcome}
                          className="rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] font-semibold uppercase text-fg-secondary">
                                {entry.platform}
                              </span>
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full border px-2 py-px font-mono text-[10px] font-semibold',
                                  badge.className,
                                )}
                              >
                                {badge.label}
                              </span>
                              {entry.senderId ? (
                                <span className="font-mono text-[10px] text-fg-secondary">
                                  · {entry.senderId}
                                </span>
                              ) : null}
                            </div>
                            <span className="font-mono text-[10px] text-fg-secondary">
                              {new Date(entry.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="text-[11px] leading-snug text-fg-secondary">
                            {entry.detail}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          ) : (
            <>
              {/* Enable / Disable Header Card */}
              <section
                aria-label={`${activePlatform === 'telegram' ? 'Telegram' : 'WhatsApp'} status`}
                className="rounded-xl border border-border-strong bg-surface p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-fg-primary">
                        {activePlatform === 'telegram'
                          ? 'Telegram Bot Connector'
                          : 'WhatsApp Connector'}
                      </h2>
                      <span
                        data-testid={`muse-${activePlatform}-status`}
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                          pill.tone,
                        )}
                      >
                        {pill.label}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      {activePlatform === 'telegram'
                        ? 'Outbound long-polling only — zero port forwarding or public server needed.'
                        : 'Connect via Official Cloud or a localhost-only QR Bridge on this computer.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(activeView?.enabled)}
                    data-testid={
                      activePlatform === 'telegram'
                        ? 'muse-tg-enable-switch'
                        : 'muse-wa-enable-switch'
                    }
                    disabled={busy}
                    onClick={() =>
                      void handleUpdate({
                        platform: activePlatform,
                        enabled: !activeView?.enabled,
                      })
                    }
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-semibold transition-colors duration-fast',
                      activeView?.enabled
                        ? 'border-accent bg-accent text-accent-fg'
                        : 'border-border-strong bg-canvas text-fg-secondary hover:text-fg-primary',
                    )}
                  >
                    {activeView?.enabled ? 'Enabled' : 'Off'}
                  </button>
                </div>

                {activePlatform === 'telegram' ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-canvas px-2.5 py-2 text-[11px] text-fg-secondary">
                    <Radio className="h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
                    <span>
                      Off by default. When turned on, M Bots polls Telegram directly over encrypted
                      outbound connections — never opening an inbound port.
                    </span>
                  </div>
                ) : null}
              </section>

              {/* Platform-specific credentials / transport */}
              {activePlatform === 'telegram' ? (
                <section
                  aria-label="Telegram bot credentials"
                  className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-3"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>BotFather Token (encrypted in OS vault)</span>
                  </div>

                  {tg?.hasSecret ? (
                    <div
                      data-testid="muse-tg-secret-saved"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-canvas px-3 py-2 text-xs"
                    >
                      <span className="flex items-center gap-1.5 font-medium text-fg-primary">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Saved in OS vault ({tg.secretHint})</span>
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid="muse-tg-secret-clear"
                        disabled={busy}
                        onClick={() => void onSaveSecret('telegram', null)}
                      >
                        <span>Clear token</span>
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        data-testid="muse-tg-secret-input"
                        aria-label="Telegram bot token"
                        placeholder="Paste your BotFather token…"
                        value={tgTokenDraft}
                        onChange={(e) => setTgTokenDraft(e.target.value)}
                        className="flex-1 min-w-[200px] rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="muse-tg-secret-save"
                        disabled={busy || !tgTokenDraft.trim()}
                        onClick={() => void handleSaveToken('telegram', tgTokenDraft)}
                      >
                        <span>Save in OS vault</span>
                      </Button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border-subtle">
                    <input
                      type="text"
                      aria-label="Telegram bot handle or label"
                      placeholder="Optional label (e.g. @my_muse_bot)"
                      value={tgLabelDraft}
                      onChange={(e) => setTgLabelDraft(e.target.value)}
                      className="flex-1 min-w-[180px] rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void handleUpdate({ platform: 'telegram', botLabel: tgLabelDraft })
                      }
                    >
                      <span>Save label</span>
                    </Button>
                  </div>
                </section>
              ) : (
                <section
                  aria-label="WhatsApp connection mode"
                  className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(
                      [
                        {
                          mode: 'cloud_api',
                          title: 'Official Cloud',
                          desc: 'Recommended. Uses your official WhatsApp Business Cloud token.',
                        },
                        {
                          mode: 'local_qr_bridge',
                          title: 'Local QR Bridge',
                          desc: 'Connects only to a bridge running on 127.0.0.1 on this computer.',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = (wa?.transportMode ?? 'cloud_api') === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          data-testid={
                            opt.mode === 'cloud_api' ? 'muse-wa-mode-cloud' : 'muse-wa-mode-qr'
                          }
                          aria-pressed={active}
                          disabled={busy}
                          onClick={() =>
                            void handleUpdate({
                              platform: 'whatsapp',
                              transportMode: opt.mode,
                            })
                          }
                          className={cn(
                            'rounded-xl border p-2.5 text-left transition-colors duration-fast',
                            active
                              ? 'border-accent bg-accent text-accent-fg'
                              : 'border-border-subtle bg-canvas text-fg-primary hover:border-border-strong',
                          )}
                        >
                          <div className="text-xs font-semibold">{opt.title}</div>
                          <div
                            className={cn(
                              'mt-0.5 text-[11px]',
                              active ? 'text-accent-fg/85' : 'text-fg-secondary',
                            )}
                          >
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {(wa?.transportMode ?? 'cloud_api') === 'cloud_api' ? (
                    <div className="space-y-2.5 pt-2 border-t border-border-subtle">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          data-testid="muse-wa-phone-id"
                          aria-label="WhatsApp Cloud Phone Number ID"
                          placeholder="WhatsApp Phone Number ID"
                          value={waPhoneDraft}
                          onChange={(e) => setWaPhoneDraft(e.target.value)}
                          className="flex-1 min-w-[180px] rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void handleUpdate({
                              platform: 'whatsapp',
                              phoneNumberId: waPhoneDraft,
                            })
                          }
                        >
                          <span>Save ID</span>
                        </Button>
                      </div>

                      {wa?.hasSecret ? (
                        <div
                          data-testid="muse-wa-secret-saved"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-canvas px-3 py-2 text-xs"
                        >
                          <span className="flex items-center gap-1.5 font-medium text-fg-primary">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Saved in OS vault ({wa.secretHint})</span>
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid="muse-wa-secret-clear"
                            disabled={busy}
                            onClick={() => void onSaveSecret('whatsapp', null)}
                          >
                            <span>Clear token</span>
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="password"
                            data-testid="muse-wa-secret-input"
                            aria-label="WhatsApp Cloud access token"
                            placeholder="Paste your WhatsApp access token…"
                            value={waTokenDraft}
                            onChange={(e) => setWaTokenDraft(e.target.value)}
                            className="flex-1 min-w-[200px] rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            data-testid="muse-wa-secret-save"
                            disabled={busy || !waTokenDraft.trim()}
                            onClick={() => void handleSaveToken('whatsapp', waTokenDraft)}
                          >
                            <span>Save in OS vault</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5 pt-2 border-t border-border-subtle">
                      <div
                        data-testid="muse-wa-qr-disclosure"
                        className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-[11px] leading-relaxed text-danger-ink"
                      >
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          <strong>Local QR Bridge notice:</strong> Linking a personal WhatsApp
                          account via a local bridge is unofficial and carries Meta account-policy
                          risk compared to Official Cloud. For your safety, M Bots only allows
                          localhost addresses (127.0.0.1 or localhost) and blocks remote bridge
                          hosts.
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          data-testid="muse-wa-qr-url"
                          aria-label="Localhost QR bridge address"
                          placeholder="http://127.0.0.1:48170"
                          value={waQrDraft}
                          onChange={(e) => setWaQrDraft(e.target.value)}
                          className="flex-1 min-w-[200px] rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                        />
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid="muse-wa-qr-save"
                          disabled={busy}
                          onClick={() =>
                            void handleUpdate({
                              platform: 'whatsapp',
                              qrBridgeUrl: waQrDraft,
                            })
                          }
                        >
                          <span>Save local bridge</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Owner Allowlist & Single-Use 6-Digit Pairing */}
              <section
                aria-label="Owner allowlist and pairing"
                className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                    <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Owner Allowlist (1 paired account)</span>
                  </div>
                  {activeView?.paired ? (
                    <Button
                      variant="danger"
                      size="sm"
                      data-testid={
                        activePlatform === 'telegram' ? 'muse-tg-revoke' : 'muse-wa-revoke'
                      }
                      disabled={busy}
                      onClick={() => void onRevoke(activePlatform)}
                    >
                      <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Revoke access</span>
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid={
                        activePlatform === 'telegram' ? 'muse-tg-pair-btn' : 'muse-wa-pair-btn'
                      }
                      disabled={busy}
                      onClick={() => void onCreatePairingCode(activePlatform)}
                    >
                      <span>Generate 6-digit pairing code</span>
                    </Button>
                  )}
                </div>

                {activeView?.paired ? (
                  <div
                    data-testid={`muse-${activePlatform}-paired-card`}
                    className="rounded-lg border border-border-strong bg-canvas px-3 py-2.5 text-xs space-y-0.5"
                  >
                    <div className="font-semibold text-fg-primary">
                      Paired to {activeView.allowlistedDisplayName || activeView.allowlistedSenderId}
                    </div>
                    <div className="font-mono text-[11px] text-fg-secondary">
                      Allowlisted sender: {activeView.allowlistedSenderId} · All other senders are
                      automatically denied.
                    </div>
                  </div>
                ) : activeCode ? (
                  <div
                    data-testid="muse-pairing-code-card"
                    className="rounded-lg border border-border-strong bg-canvas px-3 py-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                        Single-use pairing code (valid 10 min)
                      </span>
                      <span
                        data-testid="muse-pairing-code-value"
                        className="rounded-md border border-border-strong bg-surface px-2.5 py-0.5 font-mono text-sm font-bold tracking-widest text-fg-primary"
                      >
                        {activeCode.pairingCode}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary">{activeCode.instruction}</p>
                  </div>
                ) : (
                  <p className="text-xs text-fg-secondary">
                    No account paired yet. Every incoming message is denied until you generate a
                    single-use 6-digit code and send <span className="font-mono">/pair &lt;code&gt;</span>{' '}
                    from your own account.
                  </p>
                )}
              </section>

              {/* Collapsible Offline Security & Pairing Tester */}
              <section
                aria-label="Offline security test"
                className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="muse-msg-sim-toggle"
                    aria-expanded={simOpen}
                    onClick={() => setSimOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-primary hover:opacity-80"
                  >
                    <Terminal className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
                    <span>Test allowlist &amp; approval security offline</span>
                  </button>
                  <span className="font-mono text-[10px] text-fg-secondary">
                    Zero external traffic
                  </span>
                </div>

                {simOpen ? (
                  <div className="space-y-2.5 pt-2 border-t border-border-subtle">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        data-testid="muse-msg-sim-sender"
                        aria-label="Simulated sender account"
                        placeholder="Sender ID (e.g. owner-1001)"
                        value={simSenderId}
                        onChange={(e) => setSimSenderId(e.target.value)}
                        className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary focus:border-border-strong focus:outline-none"
                      />
                      <input
                        type="text"
                        data-testid="muse-msg-sim-name"
                        aria-label="Simulated sender display name"
                        placeholder="Display name"
                        value={simSenderName}
                        onChange={(e) => setSimSenderName(e.target.value)}
                        className="rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary focus:border-border-strong focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        data-testid="muse-msg-sim-text"
                        aria-label="Simulated inbound message"
                        placeholder="e.g. /pair 123456 or Hire a Marketing bot or APPROVE 4821"
                        value={simText}
                        onChange={(e) => setSimText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleRunSim();
                          }
                        }}
                        className="flex-1 min-w-[200px] rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-secondary focus:border-border-strong focus:outline-none"
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="muse-msg-sim-send"
                        disabled={busy || !simText.trim()}
                        onClick={() => void handleRunSim()}
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Simulate inbound</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="muse-msg-sim-high-risk"
                        disabled={busy}
                        onClick={() => void handleTestPaymentLock()}
                      >
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Test payment lock</span>
                      </Button>
                    </div>

                    {simResult ? (
                      <div
                        data-testid="muse-msg-sim-result"
                        data-outcome={simResult.outcome}
                        className={cn(
                          'rounded-lg border px-3 py-2 text-xs space-y-1',
                          simResult.allowed
                            ? 'border-border-strong bg-canvas text-fg-primary'
                            : 'border-danger-border bg-danger-subtle text-danger-ink',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px] font-semibold uppercase">
                          <span>Outcome: {simResult.outcome.replace(/_/g, ' ')}</span>
                          {simResult.proposalCode ? (
                            <span data-testid="muse-msg-sim-proposal-code">
                              Code: {simResult.proposalCode}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[11px] leading-relaxed whitespace-pre-wrap">
                          {simResult.replyText}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
