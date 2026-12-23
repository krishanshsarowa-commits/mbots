// Strictly lazy browser/WebView native SpeechRecognition + SpeechSynthesis engine for M Muse (MU.03).
// Zero external dependencies; degrades gracefully on systems or headless sessions without hardware audio.

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0?: { transcript?: string };
  }>;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface StartRecognitionOptions {
  lang?: string;
  continuous?: boolean;
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}

export interface RecognitionHandle {
  stop: () => void;
  abort: () => void;
}

export function startVoiceRecognition(
  options: StartRecognitionOptions,
): RecognitionHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = options.lang || 'en-US';
  rec.continuous = Boolean(options.continuous);
  rec.interimResults = true;

  rec.onresult = (ev) => {
    let interim = '';
    let finalText = '';
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const res = ev.results[i];
      const text = res?.[0]?.transcript ?? '';
      if (!text) continue;
      if (res?.isFinal) finalText += `${text} `;
      else interim += text;
    }
    if (interim.trim()) options.onInterim?.(interim.trim());
    if (finalText.trim()) options.onFinal(finalText.trim());
  };

  rec.onerror = (ev) => {
    const code = ev?.error ?? 'unknown';
    if (code === 'aborted' || code === 'no-speech') return;
    const friendly =
      code === 'not-allowed' || code === 'service-not-allowed'
        ? 'Microphone permission was declined. Allow microphone access or use the text input below.'
        : 'Voice capture paused — try again or use the text input below.';
    options.onError?.(friendly);
  };

  rec.onend = () => {
    options.onEnd?.();
  };

  try {
    rec.start();
  } catch {
    options.onError?.('Microphone could not start right now. Try again or type below.');
    return null;
  }

  return {
    stop: () => {
      try {
        rec.stop();
      } catch {
        // Ignore double-stop.
      }
    },
    abort: () => {
      try {
        rec.abort();
      } catch {
        // Ignore abort errors.
      }
    },
  };
}

export function stopSpeakingNow(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore cancel errors in sandboxed WebViews.
  }
}

export interface SpeakReplyOptions {
  rate?: number;
  lang?: string;
  voiceName?: string;
  onStart?: () => void;
  onEnd?: () => void;
}

export function speakReplyText(text: string, options: SpeakReplyOptions = {}): boolean {
  const clean = stripMarkdownForSpeech(text).slice(0, 1200);
  if (!clean) {
    options.onEnd?.();
    return false;
  }
  if (!isSpeechSynthesisSupported()) {
    // Graceful fallback when synthesis is unavailable (e.g., headless tests): call onEnd asynchronously.
    options.onStart?.();
    window.setTimeout(() => options.onEnd?.(), 40);
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new window.SpeechSynthesisUtterance(clean);
    utterance.rate = Math.max(0.75, Math.min(1.5, options.rate ?? 1.0));
    utterance.lang = options.lang || 'en-US';
    if (options.voiceName) {
      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const matched = voices.find((v) => v.name === options.voiceName);
      if (matched) utterance.voice = matched;
    }
    utterance.onstart = () => options.onStart?.();
    utterance.onend = () => options.onEnd?.();
    utterance.onerror = () => options.onEnd?.();
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    options.onEnd?.();
    return false;
  }
}
