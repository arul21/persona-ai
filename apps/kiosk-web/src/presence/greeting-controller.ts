import type { InteractionZoneEvent, PresenceState } from './presence-machine';

export const defaultGreetingText =
  'Selamat datang di Bank Nusantara. Ada yang bisa saya bantu hari ini?';

export type GreetingStatus =
  | 'idle'
  | 'speaking'
  | 'muted'
  | 'unavailable'
  | 'stopped'
  | 'cooldown'
  | 'duplicate'
  | 'busy'
  | 'error';

export type GreetingRequestResult =
  | 'SPOKEN'
  | 'MUTED'
  | 'UNAVAILABLE'
  | 'COOLDOWN'
  | 'DUPLICATE'
  | 'BUSY';

export interface GreetingVoice {
  name: string;
  lang: string;
  voiceURI: string;
  default: boolean;
  localService: boolean;
}

export interface GreetingUtterance {
  text: string;
  lang: string;
  voice: GreetingVoice | null;
  rate: number;
  pitch: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface GreetingSpeechPort {
  getVoices(): GreetingVoice[];
  createUtterance(text: string): GreetingUtterance;
  speak(utterance: GreetingUtterance): void;
  cancel(): void;
  isSpeaking(): boolean;
  listenForVoicesChanged?(listener: () => void): () => void;
}

export interface GreetingSnapshot {
  status: GreetingStatus;
  selectedVoiceName: string;
  selectedVoiceLanguage: string;
  usingFallbackVoice: boolean;
  triggerCount: number;
  muted: boolean;
  activeSessionId: number | null;
  lastResult: GreetingRequestResult | null;
  error: string | null;
}

export interface GreetingControllerOptions {
  cooldownMs: number;
  speech: GreetingSpeechPort | null;
  now?: () => number;
}

export function selectGreetingVoice(voices: GreetingVoice[]): {
  voice: GreetingVoice | null;
  usingFallbackVoice: boolean;
} {
  const indonesianVoices = voices.filter((voice) =>
    /^id(?:-|$)/i.test(voice.lang.trim()),
  );
  const exactLocale = indonesianVoices.filter(
    (voice) => voice.lang.toLowerCase() === 'id-id',
  );
  const candidates = exactLocale.length > 0 ? exactLocale : indonesianVoices;
  if (candidates.length > 0) {
    const voice = [...candidates].sort(
      (left, right) =>
        Number(right.default) - Number(left.default) ||
        Number(right.localService) - Number(left.localService) ||
        left.name.localeCompare(right.name),
    )[0];
    return { voice: voice ?? null, usingFallbackVoice: false };
  }

  const fallback = voices.find((voice) => voice.default) ?? voices[0] ?? null;
  return { voice: fallback, usingFallbackVoice: true };
}

export class GreetingController {
  private readonly now: () => number;
  private readonly listeners = new Set<(snapshot: GreetingSnapshot) => void>();
  private highestHandledSessionId: number | null = null;
  private removeVoiceListener: (() => void) | null = null;
  private activeUtterance: GreetingUtterance | null = null;
  private lastTriggeredAt: number | null = null;
  private cooldownMs: number;
  private snapshot: GreetingSnapshot;

  constructor(private readonly options: GreetingControllerOptions) {
    this.now = options.now ?? Date.now;
    this.cooldownMs = Math.max(0, options.cooldownMs);
    this.snapshot = {
      status: options.speech ? 'idle' : 'unavailable',
      selectedVoiceName: 'Suara default browser',
      selectedVoiceLanguage: 'id-ID (fallback)',
      usingFallbackVoice: true,
      triggerCount: 0,
      muted: false,
      activeSessionId: null,
      lastResult: null,
      error: null,
    };
  }

  get state(): GreetingSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: GreetingSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (!this.options.speech) {
      this.patch({ status: 'unavailable' });
      return;
    }
    this.removeVoiceListener?.();
    this.removeVoiceListener =
      this.options.speech.listenForVoicesChanged?.(() => this.refreshVoice()) ??
      null;
    this.refreshVoice();
  }

  setCooldownMs(cooldownMs: number): void {
    this.cooldownMs = Math.max(0, cooldownMs);
  }

  requestGreeting(event: InteractionZoneEvent): GreetingRequestResult {
    if (
      this.highestHandledSessionId !== null &&
      event.presenceSessionId <= this.highestHandledSessionId
    ) {
      return this.recordResult('DUPLICATE', 'duplicate');
    }
    if (!this.options.speech) {
      this.rememberSession(event.presenceSessionId);
      return this.recordResult('UNAVAILABLE', 'unavailable');
    }

    const now = this.now();
    if (
      this.lastTriggeredAt !== null &&
      now - this.lastTriggeredAt < this.cooldownMs
    ) {
      return this.recordResult('COOLDOWN', 'cooldown');
    }

    this.rememberSession(event.presenceSessionId);
    if (this.snapshot.muted) return this.recordResult('MUTED', 'muted');
    if (this.options.speech.isSpeaking()) {
      return this.recordResult('BUSY', 'busy');
    }

    const voices = this.options.speech.getVoices();
    const selected = selectGreetingVoice(voices);
    const utterance = this.options.speech.createUtterance(defaultGreetingText);
    utterance.lang = 'id-ID';
    utterance.voice = selected.voice;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onstart = () => {
      if (this.activeUtterance === utterance)
        this.patch({ status: 'speaking' });
    };
    utterance.onend = () => {
      if (this.activeUtterance !== utterance) return;
      this.activeUtterance = null;
      this.patch({ status: this.snapshot.muted ? 'muted' : 'idle' });
    };
    utterance.onerror = () => {
      if (this.activeUtterance !== utterance) return;
      this.activeUtterance = null;
      this.patch({
        status: this.snapshot.muted ? 'muted' : 'error',
        error: 'Browser gagal memutar sapaan.',
      });
    };

    try {
      this.options.speech.speak(utterance);
    } catch {
      return this.recordResult(
        'UNAVAILABLE',
        'error',
        'Sapaan tidak dapat dimulai.',
      );
    }

    this.activeUtterance = utterance;
    this.lastTriggeredAt = now;
    this.patch({
      status: 'speaking',
      activeSessionId: event.presenceSessionId,
      selectedVoiceName: selected.voice?.name ?? 'Suara default browser',
      selectedVoiceLanguage: selected.voice?.lang ?? 'id-ID (fallback)',
      usingFallbackVoice: selected.usingFallbackVoice,
      triggerCount: this.snapshot.triggerCount + 1,
      error: null,
    });
    return this.recordResult('SPOKEN', 'speaking');
  }

  setMuted(muted: boolean): void {
    if (muted === this.snapshot.muted) return;
    if (muted) this.cancelActiveUtterance();
    this.patch({
      muted,
      status: muted ? 'muted' : 'idle',
      error: null,
    });
  }

  stopGreeting(): void {
    this.cancelActiveUtterance();
    this.patch({
      status: this.snapshot.muted ? 'muted' : 'stopped',
      error: null,
    });
  }

  handlePresenceLifecycle(state: PresenceState, cameraActive: boolean): void {
    if (!cameraActive || state === 'PERSON_DEPARTED') {
      this.cancelActiveUtterance();
      this.patch({
        activeSessionId: null,
        status: this.snapshot.muted
          ? 'muted'
          : this.options.speech
            ? 'idle'
            : 'unavailable',
      });
    }
  }

  resetSession(): void {
    this.cancelActiveUtterance();
    this.highestHandledSessionId = null;
    this.patch({
      activeSessionId: null,
      status: this.snapshot.muted
        ? 'muted'
        : this.options.speech
          ? 'idle'
          : 'unavailable',
      lastResult: null,
      error: null,
    });
  }

  dispose(): void {
    this.cancelActiveUtterance();
    this.removeVoiceListener?.();
    this.removeVoiceListener = null;
    this.listeners.clear();
  }

  private refreshVoice(): void {
    if (!this.options.speech) return;
    const selected = selectGreetingVoice(this.options.speech.getVoices());
    this.patch({
      selectedVoiceName: selected.voice?.name ?? 'Suara default browser',
      selectedVoiceLanguage: selected.voice?.lang ?? 'id-ID (fallback)',
      usingFallbackVoice: selected.usingFallbackVoice,
    });
  }

  private rememberSession(sessionId: number): void {
    this.highestHandledSessionId = Math.max(
      this.highestHandledSessionId ?? sessionId,
      sessionId,
    );
    this.patch({ activeSessionId: sessionId });
  }

  private recordResult(
    result: GreetingRequestResult,
    status: GreetingStatus,
    error: string | null = null,
  ): GreetingRequestResult {
    this.patch({ status, lastResult: result, error });
    return result;
  }

  private cancelActiveUtterance(): void {
    const active = this.activeUtterance;
    if (!active) return;
    this.activeUtterance = null;
    this.options.speech?.cancel();
  }

  private patch(update: Partial<GreetingSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...update };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

export function createBrowserGreetingSpeechPort(): GreetingSpeechPort | null {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return null;
  }

  const synthesis = window.speechSynthesis;
  return {
    getVoices: () => synthesis.getVoices(),
    createUtterance: (text) =>
      new SpeechSynthesisUtterance(text) as GreetingUtterance,
    speak: (utterance) =>
      synthesis.speak(utterance as SpeechSynthesisUtterance),
    cancel: () => synthesis.cancel(),
    isSpeaking: () => synthesis.speaking || synthesis.pending,
    listenForVoicesChanged: (listener) => {
      synthesis.addEventListener('voiceschanged', listener);
      return () => synthesis.removeEventListener('voiceschanged', listener);
    },
  };
}
