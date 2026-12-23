import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Mic,
  MicOff,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import type {
  MuseMessage,
  MuseVoiceCloudProvider,
  MuseVoiceConfigView,
  MuseVoiceEngineMode,
  UpdateMuseVoiceConfigInput,
} from '../lib/museApi';
import {
  isSpeechRecognitionSupported,
  speakReplyText,
  startVoiceRecognition,
  stopSpeakingNow,
  type RecognitionHandle,
} from '../lib/museVoiceEngine';
import { useToastStore } from '../stores/toastStore';
import { Button, IconButton, cn } from '../ui';

export interface MuseVoiceModalProps {
  open: boolean;
  config: MuseVoiceConfigView | null;
  busyConfig: boolean;
  sending: boolean;
  messages: MuseMessage[];
  onClose: () => void;
  onSendVoiceTurn: (text: string) => Promise<MuseMessage | null>;
  onUpdateConfig: (input: UpdateMuseVoiceConfigInput) => Promise<void>;
  onSaveApiKey: (provider: MuseVoiceCloudProvider, key: string | null) => Promise<void>;
}

type VoiceOrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

const SPEED_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0.85, label: '0.85x' },
  { value: 1.0, label: '1.0x' },
  { value: 1.15, label: '1.15x' },
  { value: 1.3, label: '1.3x' },
];

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'en-IN', label: 'English (India)' },
  { value: 'es-ES', label: 'Spanish' },
  { value: 'fr-FR', label: 'French' },
  { value: 'de-DE', label: 'German' },
];

export function MuseVoiceModal({
  open,
  config,
  busyConfig,
  sending,
  messages,
  onClose,
  onSendVoiceTurn,
  onUpdateConfig,
  onSaveApiKey,
}: MuseVoiceModalProps) {
  const showToast = useToastStore((s) => s.showToast);
  const [tab, setTab] = useState<'live' | 'settings'>('live');
  const [orbState, setOrbState] = useState<VoiceOrbState>('idle');
  const [interimText, setInterimText] = useState('');
  const [fallbackDraft, setFallbackDraft] = useState('');
  const [muted, setMuted] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);

  // Settings form drafts
  const [whisperDraft, setWhisperDraft] = useState('');
  const [piperDraft, setPiperDraft] = useState('');
  const [keyDraft, setKeyDraft] = useState('');

  const recRef = useRef<RecognitionHandle | null>(null);
  const mountedRef = useRef(true);
  const recognitionSupported = isSpeechRecognitionSupported();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      recRef.current?.abort();
      recRef.current = null;
      stopSpeakingNow();
    };
  }, []);

  useEffect(() => {
    if (!config) return;
    setWhisperDraft(config.whisperBinaryPath);
    setPiperDraft(config.piperBinaryPath);
  }, [config]);

  useEffect(() => {
    if (!open) {
      recRef.current?.abort();
      recRef.current = null;
      stopSpeakingNow();
      setOrbState('idle');
      setInterimText('');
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

  const stopListening = useCallback(() => {
    recRef.current?.stop();
    recRef.current = null;
    setInterimText('');
    setOrbState((prev) => (prev === 'listening' ? 'idle' : prev));
  }, []);

  const interruptSpeaking = useCallback(() => {
    stopSpeakingNow();
    setOrbState('idle');
    setMicNote('Interrupted — ready for your next question.');
  }, []);

  const submitSpokenTurn = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || sending) return;
      recRef.current?.stop();
      recRef.current = null;
      setInterimText('');
      setMicNote(null);
      setOrbState('thinking');

      try {
        const reply = await onSendVoiceTurn(clean);
        if (!mountedRef.current) return;
        const shouldSpeak = !muted && (config?.autoSpeakReplies ?? true);
        if (reply && shouldSpeak) {
          const spokenText =
            reply.mode === 'proposal'
              ? `${reply.content} Please review and approve the card on screen when ready.`
              : reply.content;
          setOrbState('speaking');
          speakReplyText(spokenText, {
            rate: config?.speechRate ?? 1.0,
            lang: config?.language ?? 'en-US',
            voiceName: config?.voiceName || undefined,
            onStart: () => {
              if (mountedRef.current) setOrbState('speaking');
            },
            onEnd: () => {
              if (!mountedRef.current) return;
              setOrbState('idle');
            },
          });
        } else {
          setOrbState('idle');
        }
      } catch (err) {
        if (mountedRef.current) {
          setOrbState('idle');
          showToast(formatApiError(err));
        }
      }
    },
    [config?.autoSpeakReplies, config?.language, config?.speechRate, config?.voiceName, muted, onSendVoiceTurn, sending, showToast],
  );

  const startListening = useCallback(() => {
    if (orbState === 'speaking') {
      if (config?.bargeInEnabled ?? true) {
        stopSpeakingNow();
      } else {
        return;
      }
    }
    setMicNote(null);
    if (!recognitionSupported) {
      setMicNote(
        'Built-in microphone capture is unavailable in this session. Use the voice text box below to talk with M Muse.',
      );
      setOrbState('idle');
      return;
    }
    const handle = startVoiceRecognition({
      lang: config?.language ?? 'en-US',
      continuous: false,
      onInterim: (text) => {
        if (mountedRef.current) setInterimText(text);
      },
      onFinal: (text) => {
        if (mountedRef.current) void submitSpokenTurn(text);
      },
      onError: (msg) => {
        if (mountedRef.current) {
          setMicNote(msg);
          setOrbState('idle');
        }
      },
      onEnd: () => {
        recRef.current = null;
        if (mountedRef.current) {
          setOrbState((prev) => (prev === 'listening' ? 'idle' : prev));
        }
      },
    });
    if (handle) {
      recRef.current = handle;
      setOrbState('listening');
    }
  }, [config?.bargeInEnabled, config?.language, orbState, recognitionSupported, submitSpokenTurn]);

  const handleFallbackKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const val = fallbackDraft.trim();
      if (!val) return;
      setFallbackDraft('');
      void submitSpokenTurn(val);
    }
  };

  if (!open) return null;

  const engineMode: MuseVoiceEngineMode =
    (config?.engineMode as MuseVoiceEngineMode) ?? 'browser_native';
  const cloudProvider: MuseVoiceCloudProvider =
    (config?.cloudProvider as MuseVoiceCloudProvider) ?? 'openai_realtime';
  const recentTurns = messages.slice(-6);
  const statusText =
    orbState === 'listening'
      ? 'Listening… speak naturally'
      : orbState === 'thinking'
        ? 'M Muse is coordinating…'
        : orbState === 'speaking'
          ? 'M Muse is speaking — interrupt anytime'
          : 'Ready for live voice';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="M Muse Live Voice conversation"
      data-testid="muse-voice-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl max-h-[calc(100vh-2rem)] flex flex-col overflow-hidden rounded-2xl border border-border-strong bg-canvas shadow-xl">
        {/* Header */}
        <header className="h-12 shrink-0 border-b border-border-subtle bg-sidebar px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2 w-2 rounded-full bg-danger shrink-0" aria-hidden="true" />
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-fg-primary truncate">
              M Muse · Live Voice
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-border-subtle bg-surface p-0.5">
              <button
                type="button"
                data-testid="muse-voice-tab-live"
                aria-pressed={tab === 'live'}
                onClick={() => setTab('live')}
                className={cn(
                  'rounded-md px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                  tab === 'live'
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                Live
              </button>
              <button
                type="button"
                data-testid="muse-voice-tab-settings"
                aria-pressed={tab === 'settings'}
                onClick={() => setTab('settings')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide transition-colors duration-fast',
                  tab === 'settings'
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                <Settings2 className="h-3 w-3" aria-hidden="true" />
                <span>Settings</span>
              </button>
            </div>

            <IconButton
              aria-label="Close live voice conversation"
              size="sm"
              data-testid="muse-voice-close"
              onClick={onClose}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll p-4 space-y-4">
          {tab === 'live' ? (
            <>
              {/* Live Voice Orb */}
              <div className="flex flex-col items-center text-center py-3 space-y-3">
                <div
                  data-testid="muse-voice-orb"
                  data-voice-state={orbState}
                  className={cn(
                    'relative flex h-24 w-24 items-center justify-center rounded-full border-2 transition-colors duration-fast',
                    orbState === 'listening'
                      ? 'border-danger bg-danger-subtle'
                      : orbState === 'speaking'
                        ? 'border-fg-primary bg-surface'
                        : orbState === 'thinking'
                          ? 'border-border-strong bg-subtle'
                          : 'border-border-strong bg-surface',
                  )}
                >
                  <div className="flex items-center gap-1" aria-hidden="true">
                    {[12, 22, 30, 22, 12].map((h, i) => (
                      <span
                        key={i}
                        style={{
                          height:
                            orbState === 'listening' || orbState === 'speaking'
                              ? `${h}px`
                              : '8px',
                        }}
                        className={cn(
                          'w-1 rounded-full transition-all duration-150 motion-reduce:transition-none',
                          orbState === 'listening' ? 'bg-danger' : 'bg-fg-primary',
                        )}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-sm font-semibold text-fg-primary">{statusText}</div>
                  <div className="font-mono text-[11px] text-fg-secondary">
                    {engineMode === 'local_offline'
                      ? 'Local Offline Voice'
                      : engineMode === 'cloud_realtime'
                        ? `Cloud Realtime (${cloudProvider === 'gemini_live' ? 'Gemini Live' : 'OpenAI Realtime'})`
                        : 'Built-in Voice (Zero cost)'}{' '}
                    · {config?.language ?? 'en-US'} · {(config?.speechRate ?? 1.0).toFixed(2).replace(/\.00$/, '')}x
                  </div>
                </div>

                {interimText ? (
                  <p className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs text-fg-primary max-w-md">
                    “{interimText}”
                  </p>
                ) : null}

                {micNote ? (
                  <p className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs text-fg-secondary max-w-md">
                    {micNote}
                  </p>
                ) : null}

                {/* Controls */}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button
                    variant={orbState === 'listening' ? 'danger' : 'primary'}
                    size="md"
                    data-testid="muse-voice-mic-toggle"
                    disabled={sending}
                    onClick={() => {
                      if (orbState === 'listening') stopListening();
                      else startListening();
                    }}
                  >
                    {orbState === 'listening' ? (
                      <>
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                        <span>Stop listening</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4" aria-hidden="true" />
                        <span>{orbState === 'speaking' ? 'Speak to interrupt' : 'Start listening'}</span>
                      </>
                    )}
                  </Button>

                  {orbState === 'speaking' ? (
                    <Button
                      variant="secondary"
                      size="md"
                      data-testid="muse-voice-interrupt"
                      onClick={interruptSpeaking}
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Interrupt</span>
                    </Button>
                  ) : null}

                  <Button
                    variant="secondary"
                    size="md"
                    data-testid="muse-voice-mute-toggle"
                    onClick={() => {
                      if (!muted) stopSpeakingNow();
                      setMuted((prev) => !prev);
                    }}
                  >
                    {muted ? (
                      <>
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                        <span>Muted</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                        <span>Audio on</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {/* Saved Voice Transcript */}
              <section
                aria-label="Live voice transcript"
                data-testid="muse-voice-transcript"
                className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                    Saved to conversation
                  </span>
                  <span className="font-mono text-[10px] text-fg-secondary">
                    Proposals still require on-screen approval
                  </span>
                </div>

                {recentTurns.length === 0 ? (
                  <p className="text-xs text-fg-secondary py-2">
                    Every spoken turn is saved cleanly into your M Muse chat history.
                  </p>
                ) : (
                  <ul className="space-y-2 max-h-44 overflow-y-auto mbots-scroll pr-1">
                    {recentTurns.map((m) => (
                      <li
                        key={m.id}
                        className={cn(
                          'rounded-lg border px-2.5 py-2 text-xs leading-relaxed',
                          m.role === 'user'
                            ? 'border-accent bg-accent text-accent-fg ml-6'
                            : 'border-border-subtle bg-canvas text-fg-primary mr-6',
                        )}
                      >
                        <div className="flex items-center gap-1.5 font-mono text-[9.5px] uppercase tracking-wider opacity-80 mb-0.5">
                          {m.role === 'user' ? (
                            <span>You</span>
                          ) : (
                            <>
                              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>M Muse</span>
                            </>
                          )}
                          {m.mode === 'proposal' ? (
                            <span className="inline-flex items-center gap-0.5 text-danger-ink font-semibold">
                              <ShieldAlert className="h-2.5 w-2.5" aria-hidden="true" />
                              Review on screen
                            </span>
                          ) : null}
                        </div>
                        <div className="line-clamp-3">{m.content.replace(/\*\*/g, '')}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Quiet-Room / Fallback Voice Turn Input */}
              <div className="flex items-center gap-2 rounded-xl border border-border-strong bg-surface p-1.5">
                <input
                  type="text"
                  data-testid="muse-voice-fallback-input"
                  aria-label="Send a voice turn by text"
                  placeholder="Or type a turn here to hear M Muse reply…"
                  value={fallbackDraft}
                  onChange={(e) => setFallbackDraft(e.target.value)}
                  onKeyDown={handleFallbackKeyDown}
                  className="flex-1 bg-transparent px-2 py-1 text-xs text-fg-primary placeholder:text-fg-secondary focus:outline-none"
                />
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="muse-voice-fallback-send"
                  disabled={sending || !fallbackDraft.trim()}
                  onClick={() => {
                    const val = fallbackDraft.trim();
                    if (!val) return;
                    setFallbackDraft('');
                    void submitSpokenTurn(val);
                  }}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Speak turn</span>
                </Button>
              </div>
            </>
          ) : (
            <div data-testid="muse-voice-settings" className="space-y-4">
              {/* Engine Picker */}
              <section aria-label="Voice engine" className="space-y-2">
                <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                  Voice engine
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      {
                        mode: 'browser_native',
                        title: 'Built-in Voice',
                        desc: 'Free OS speech. Zero setup.',
                      },
                      {
                        mode: 'local_offline',
                        title: 'Local Offline',
                        desc: 'Local Whisper & Piper files.',
                      },
                      {
                        mode: 'cloud_realtime',
                        title: 'Cloud Realtime',
                        desc: 'Encrypted key in OS vault.',
                      },
                    ] as const
                  ).map((opt) => {
                    const active = engineMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        data-testid={`muse-voice-mode-${opt.mode}`}
                        aria-pressed={active}
                        disabled={busyConfig}
                        onClick={() => void onUpdateConfig({ engineMode: opt.mode })}
                        className={cn(
                          'rounded-xl border p-2.5 text-left transition-colors duration-fast',
                          active
                            ? 'border-accent bg-accent text-accent-fg'
                            : 'border-border-subtle bg-surface text-fg-primary hover:border-border-strong',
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
              </section>

              {/* Playback & Interaction Preferences */}
              <section aria-label="Conversation behavior" className="rounded-xl border border-border-subtle bg-surface p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-fg-primary">Speak replies aloud</div>
                    <div className="text-[11px] text-fg-secondary">
                      Read M Muse replies automatically in Live Voice mode.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config?.autoSpeakReplies ?? true}
                    data-testid="muse-voice-toggle-autospeak"
                    onClick={() =>
                      void onUpdateConfig({
                        autoSpeakReplies: !(config?.autoSpeakReplies ?? true),
                      })
                    }
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                      config?.autoSpeakReplies ?? true
                        ? 'border-accent bg-accent text-accent-fg'
                        : 'border-border-strong bg-canvas text-fg-secondary',
                    )}
                  >
                    {config?.autoSpeakReplies ?? true ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                  <div>
                    <div className="text-xs font-semibold text-fg-primary">Instant barge-in</div>
                    <div className="text-[11px] text-fg-secondary">
                      Stop M Muse mid-sentence as soon as you start talking.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config?.bargeInEnabled ?? true}
                    data-testid="muse-voice-toggle-bargein"
                    onClick={() =>
                      void onUpdateConfig({
                        bargeInEnabled: !(config?.bargeInEnabled ?? true),
                      })
                    }
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                      config?.bargeInEnabled ?? true
                        ? 'border-accent bg-accent text-accent-fg'
                        : 'border-border-strong bg-canvas text-fg-secondary',
                    )}
                  >
                    {config?.bargeInEnabled ?? true ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                  <span className="text-xs font-semibold text-fg-primary">Speech speed</span>
                  <div className="flex items-center gap-1">
                    {SPEED_OPTIONS.map((sp) => {
                      const active = Math.abs((config?.speechRate ?? 1.0) - sp.value) < 0.02;
                      return (
                        <button
                          key={sp.value}
                          type="button"
                          onClick={() => void onUpdateConfig({ speechRate: sp.value })}
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium',
                            active
                              ? 'border-accent bg-accent text-accent-fg'
                              : 'border-border-subtle bg-canvas text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {sp.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                  <label htmlFor="muse-voice-lang" className="text-xs font-semibold text-fg-primary">
                    Language
                  </label>
                  <select
                    id="muse-voice-lang"
                    value={config?.language ?? 'en-US'}
                    onChange={(e) => void onUpdateConfig({ language: e.target.value })}
                    className="rounded-lg border border-border-strong bg-canvas px-2.5 py-1 text-xs text-fg-primary"
                  >
                    {LANGUAGE_OPTIONS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
              </section>

              {/* Local Offline Paths */}
              {engineMode === 'local_offline' ? (
                <section
                  aria-label="Local offline speech paths"
                  data-testid="muse-voice-local-panel"
                  className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                    <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Local Whisper &amp; Piper paths</span>
                  </div>
                  <div className="space-y-2">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-fg-secondary mb-1">
                        <label htmlFor="muse-whisper-path">Whisper executable</label>
                        <span className="font-mono">
                          {config?.whisperDetected ? 'Detected' : 'Not found'}
                        </span>
                      </div>
                      <input
                        id="muse-whisper-path"
                        type="text"
                        placeholder="C:\tools\whisper\whisper.exe"
                        value={whisperDraft}
                        onChange={(e) => setWhisperDraft(e.target.value)}
                        className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-fg-secondary mb-1">
                        <label htmlFor="muse-piper-path">Piper executable</label>
                        <span className="font-mono">
                          {config?.piperDetected ? 'Detected' : 'Not found'}
                        </span>
                      </div>
                      <input
                        id="muse-piper-path"
                        type="text"
                        placeholder="C:\tools\piper\piper.exe"
                        value={piperDraft}
                        onChange={(e) => setPiperDraft(e.target.value)}
                        className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary"
                      />
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busyConfig}
                      onClick={() =>
                        void onUpdateConfig({
                          whisperBinaryPath: whisperDraft,
                          piperBinaryPath: piperDraft,
                        })
                      }
                    >
                      <span>Save local paths</span>
                    </Button>
                  </div>
                </section>
              ) : null}

              {/* Cloud Realtime Encrypted OS Vault Key */}
              {engineMode === 'cloud_realtime' ? (
                <section
                  aria-label="Cloud realtime voice key"
                  data-testid="muse-voice-cloud-panel"
                  className="rounded-xl border border-border-subtle bg-surface p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Cloud Realtime provider</span>
                    </div>
                    <div className="inline-flex rounded-lg border border-border-subtle bg-canvas p-0.5">
                      {(
                        [
                          { id: 'openai_realtime', label: 'OpenAI' },
                          { id: 'gemini_live', label: 'Gemini Live' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void onUpdateConfig({ cloudProvider: p.id })}
                          className={cn(
                            'rounded-md px-2 py-0.5 text-[11px] font-medium',
                            cloudProvider === p.id
                              ? 'bg-accent text-accent-fg'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {((cloudProvider === 'openai_realtime' && config?.hasOpenaiKey) ||
                    (cloudProvider === 'gemini_live' && config?.hasGeminiKey)) ? (
                    <div
                      data-testid="muse-voice-key-saved"
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-strong bg-canvas px-2.5 py-2 text-xs"
                    >
                      <span className="flex items-center gap-1.5 text-fg-primary font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          Saved in OS vault (
                          {cloudProvider === 'openai_realtime'
                            ? config?.openaiKeyHint
                            : config?.geminiKeyHint}
                          )
                        </span>
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid="muse-voice-key-clear"
                        disabled={busyConfig}
                        onClick={() => void onSaveApiKey(cloudProvider, null)}
                      >
                        <span>Clear</span>
                      </Button>
                    </div>
                  ) : null}

                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      data-testid="muse-voice-key-input"
                      aria-label="Provider secret key"
                      placeholder="Paste your provider key (stored encrypted in OS vault)"
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      className="flex-1 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid="muse-voice-key-save"
                      disabled={busyConfig || keyDraft.trim().length < 8}
                      onClick={() => {
                        const secret = keyDraft.trim();
                        setKeyDraft('');
                        void onSaveApiKey(cloudProvider, secret);
                      }}
                    >
                      <span>Save key</span>
                    </Button>
                  </div>
                  <p className="text-[11px] text-fg-secondary">
                    Stored encrypted in your computer’s OS vault — never saved in plain text or
                    shared with other devices.
                  </p>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
