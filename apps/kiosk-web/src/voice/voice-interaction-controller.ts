import {
  selectGreetingVoice,
  type GreetingSpeechPort,
  type GreetingUtterance,
} from '../presence/greeting-controller';

export type VoiceInteractionState =
  | 'IDLE'
  | 'GREETING'
  | 'LISTENING'
  | 'PROCESSING'
  | 'SPEAKING'
  | 'ERROR';

export type VoiceErrorKind =
  | 'UNSUPPORTED'
  | 'LOCAL_RECOGNITION_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'MICROPHONE_UNAVAILABLE'
  | 'NETWORK'
  | 'NO_SPEECH'
  | 'LANGUAGE_UNAVAILABLE'
  | 'RECOGNITION_FAILED'
  | 'SPEECH_OUTPUT_FAILED'
  | 'CONVERSATION_FAILED';

export interface RecognitionAlternative {
  transcript: string;
}

export interface RecognitionResult {
  isFinal: boolean;
  readonly 0: RecognitionAlternative;
}

export interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

export interface RecognitionErrorEvent {
  error: string;
}

export interface LocalRecognitionPort {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  processLocally: boolean;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface RecognitionFactoryResult {
  recognition: LocalRecognitionPort | null;
  unavailableReason?: 'UNSUPPORTED' | 'LOCAL_RECOGNITION_UNAVAILABLE';
}

export interface VoiceInteractionSnapshot {
  state: VoiceInteractionState;
  microphoneActive: boolean;
  interimTranscript: string;
  finalTranscript: string;
  transcriptSubmitted: boolean;
  recognitionAvailable: boolean;
  speechOutputAvailable: boolean;
  selectedVoiceName: string;
  selectedVoiceLanguage: string;
  usingFallbackVoice: boolean;
  muted: boolean;
  error: string | null;
  errorKind: VoiceErrorKind | null;
}

export interface VoiceInteractionOptions {
  createRecognition: () => RecognitionFactoryResult;
  speech: GreetingSpeechPort | null;
}

const recognitionErrorMessages: Record<string, [VoiceErrorKind, string]> = {
  'not-allowed': [
    'PERMISSION_DENIED',
    'Izin mikrofon tidak diberikan. Izinkan akses mikrofon lalu coba lagi.',
  ],
  'service-not-allowed': [
    'PERMISSION_DENIED',
    'Browser menolak layanan pengenalan suara lokal.',
  ],
  'audio-capture': [
    'MICROPHONE_UNAVAILABLE',
    'Mikrofon tidak tersedia atau sedang digunakan aplikasi lain.',
  ],
  network: [
    'NETWORK',
    'Pengenalan suara lokal mengalami kendala jaringan atau runtime.',
  ],
  'no-speech': [
    'NO_SPEECH',
    'Belum ada ucapan yang dikenali. Silakan coba berbicara kembali.',
  ],
  'language-not-supported': [
    'LANGUAGE_UNAVAILABLE',
    'Paket pengenalan suara lokal Bahasa Indonesia tidak tersedia di browser ini.',
  ],
  aborted: ['RECOGNITION_FAILED', 'Pengenalan suara dihentikan.'],
};

function normalizedTranscript(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export class VoiceInteractionController {
  private readonly listeners = new Set<
    (snapshot: VoiceInteractionSnapshot) => void
  >();
  private readonly recognition: LocalRecognitionPort | null;
  private readonly recognitionUnavailableReason:
    | 'UNSUPPORTED'
    | 'LOCAL_RECOGNITION_UNAVAILABLE'
    | null;
  private readonly finalSegments = new Map<number, string>();
  private activeUtterance: GreetingUtterance | null = null;
  private recognitionStartPending = false;
  private snapshot: VoiceInteractionSnapshot;
  private disposed = false;

  constructor(private readonly options: VoiceInteractionOptions) {
    const recognitionResult = options.createRecognition();
    this.recognition = recognitionResult.recognition;
    this.recognitionUnavailableReason =
      recognitionResult.unavailableReason ?? null;
    const selectedVoice = selectGreetingVoice(
      options.speech?.getVoices() ?? [],
    );
    this.snapshot = {
      state: this.recognition ? 'IDLE' : 'ERROR',
      microphoneActive: false,
      interimTranscript: '',
      finalTranscript: '',
      transcriptSubmitted: false,
      recognitionAvailable: this.recognition !== null,
      speechOutputAvailable: options.speech !== null,
      selectedVoiceName: selectedVoice.voice?.name ?? 'Suara default browser',
      selectedVoiceLanguage: selectedVoice.voice?.lang ?? 'id-ID (fallback)',
      usingFallbackVoice: selectedVoice.usingFallbackVoice,
      muted: false,
      error: this.recognition
        ? null
        : this.unavailableMessage(this.recognitionUnavailableReason),
      errorKind: this.recognition
        ? null
        : (this.recognitionUnavailableReason ?? 'UNSUPPORTED'),
    };
    if (this.recognition) {
      this.recognition.lang = 'id-ID';
      this.recognition.interimResults = true;
      this.recognition.continuous = false;
      this.recognition.maxAlternatives = 1;
      this.recognition.processLocally = true;
      this.bindRecognitionHandlers(this.recognition);
    }
  }

  get state(): VoiceInteractionSnapshot {
    return this.snapshot;
  }

  subscribe(
    listener: (snapshot: VoiceInteractionSnapshot) => void,
  ): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  startListening(): void {
    if (this.disposed || this.snapshot.state === 'LISTENING') return;
    if (!this.recognition) {
      this.setError(
        this.recognitionUnavailableReason ?? 'UNSUPPORTED',
        this.unavailableMessage(this.recognitionUnavailableReason),
      );
      return;
    }

    this.cancelSpeechOutput();
    this.finalSegments.clear();
    this.patch({
      state: 'LISTENING',
      microphoneActive: false,
      interimTranscript: '',
      finalTranscript: '',
      transcriptSubmitted: false,
      error: null,
      errorKind: null,
    });
    try {
      // The browser asks for microphone permission from this explicit user action.
      // processLocally is required; there is no cloud-recognition fallback.
      this.recognitionStartPending = true;
      this.recognition.start();
    } catch (error) {
      this.recognitionStartPending = false;
      const name = error instanceof Error ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        this.setError(
          'PERMISSION_DENIED',
          'Izin mikrofon tidak diberikan. Izinkan akses mikrofon lalu coba lagi.',
        );
      } else {
        this.setError(
          'RECOGNITION_FAILED',
          'Pengenalan suara tidak dapat dimulai. Hentikan lalu coba lagi.',
        );
      }
    }
  }

  stopListening(): void {
    if (!this.recognition || this.snapshot.state !== 'LISTENING') return;
    try {
      this.recognition.stop();
    } catch {
      this.recognition.abort();
    }
    this.patch({ microphoneActive: false, state: 'IDLE' });
  }

  takeFinalTranscript(): string | null {
    const transcript = normalizedTranscript(this.snapshot.finalTranscript);
    if (!transcript || this.snapshot.transcriptSubmitted) return null;
    this.patch({ transcriptSubmitted: true });
    this.stopListening();
    return transcript;
  }

  setProcessing(processing: boolean): void {
    if (processing) {
      if (this.snapshot.state === 'LISTENING') this.stopListening();
      this.cancelSpeechOutput();
      this.patch({ state: 'PROCESSING' });
      return;
    }
    if (this.snapshot.state === 'PROCESSING') {
      this.patch({ state: 'IDLE' });
    }
  }

  speakResponse(text: string, isGreeting = false): void {
    const content = normalizedTranscript(text);
    if (!content || this.snapshot.muted || !this.options.speech) return;
    if (this.snapshot.state === 'LISTENING') this.abortRecognition();
    this.cancelSpeechOutput();

    const selected = selectGreetingVoice(this.options.speech.getVoices());
    const utterance = this.options.speech.createUtterance(content);
    utterance.lang = 'id-ID';
    utterance.voice = selected.voice;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onstart = () => {
      if (this.activeUtterance !== utterance) return;
      this.patch({ state: isGreeting ? 'GREETING' : 'SPEAKING' });
    };
    utterance.onend = () => {
      if (this.activeUtterance !== utterance) return;
      this.activeUtterance = null;
      if (this.snapshot.state !== 'PROCESSING') this.patch({ state: 'IDLE' });
    };
    utterance.onerror = () => {
      if (this.activeUtterance !== utterance) return;
      this.activeUtterance = null;
      this.setError(
        'SPEECH_OUTPUT_FAILED',
        'Browser tidak dapat memutar jawaban suara.',
      );
    };

    this.activeUtterance = utterance;
    this.patch({
      state: isGreeting ? 'GREETING' : 'SPEAKING',
      selectedVoiceName: selected.voice?.name ?? 'Suara default browser',
      selectedVoiceLanguage: selected.voice?.lang ?? 'id-ID (fallback)',
      usingFallbackVoice: selected.usingFallbackVoice,
      error: null,
      errorKind: null,
    });
    try {
      this.options.speech.speak(utterance);
    } catch {
      this.activeUtterance = null;
      this.setError(
        'SPEECH_OUTPUT_FAILED',
        'Browser tidak dapat memulai pemutaran jawaban.',
      );
    }
  }

  setMuted(muted: boolean): void {
    if (this.snapshot.muted === muted) return;
    if (muted) this.cancelSpeechOutput();
    this.patch({ muted });
  }

  stopSpeech(): void {
    this.cancelSpeechOutput();
    if (
      this.snapshot.state === 'GREETING' ||
      this.snapshot.state === 'SPEAKING'
    ) {
      this.patch({ state: 'IDLE' });
    }
  }

  setConversationError(message: string | null): void {
    if (message) {
      this.setError('CONVERSATION_FAILED', message);
    } else if (this.snapshot.errorKind === 'CONVERSATION_FAILED') {
      this.patch({ state: 'IDLE', error: null, errorKind: null });
    }
  }

  handlePresenceDeparture(): void {
    this.abortRecognition();
    this.cancelSpeechOutput();
    this.finalSegments.clear();
    this.patch({
      state: 'IDLE',
      microphoneActive: false,
      interimTranscript: '',
      finalTranscript: '',
      transcriptSubmitted: false,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.abortRecognition();
    this.cancelSpeechOutput();
    this.listeners.clear();
  }

  private bindRecognitionHandlers(recognition: LocalRecognitionPort): void {
    recognition.onstart = () => {
      this.recognitionStartPending = false;
      if (!this.disposed)
        this.patch({ state: 'LISTENING', microphoneActive: true });
    };
    recognition.onresult = (event) => {
      if (this.disposed) return;
      let interim = '';
      for (
        let index = event.resultIndex;
        index < event.results.length;
        index += 1
      ) {
        const result = event.results[index];
        const text = normalizedTranscript(result?.[0]?.transcript ?? '');
        if (!text) continue;
        if (result?.isFinal) this.finalSegments.set(index, text);
        else interim += `${text} `;
      }
      const finalTranscript = normalizedTranscript(
        [...this.finalSegments.entries()]
          .sort(([left], [right]) => left - right)
          .map(([, segment]) => segment)
          .join(' '),
      );
      this.patch({
        interimTranscript: normalizedTranscript(interim),
        finalTranscript,
        transcriptSubmitted:
          finalTranscript === this.snapshot.finalTranscript
            ? this.snapshot.transcriptSubmitted
            : false,
      });
    };
    recognition.onerror = (event) => {
      if (this.disposed) return;
      this.recognitionStartPending = false;
      const [kind, message] = recognitionErrorMessages[event.error] ?? [
        'RECOGNITION_FAILED',
        'Pengenalan suara mengalami kendala. Silakan coba lagi.',
      ];
      this.setError(kind, message);
      this.patch({ microphoneActive: false });
    };
    recognition.onend = () => {
      if (this.disposed) return;
      this.recognitionStartPending = false;
      const patch: Partial<VoiceInteractionSnapshot> = {
        microphoneActive: false,
      };
      if (this.snapshot.state === 'LISTENING') patch.state = 'IDLE';
      this.patch(patch);
    };
  }

  private abortRecognition(): void {
    if (
      !this.recognition ||
      (!this.snapshot.microphoneActive && !this.recognitionStartPending)
    )
      return;
    this.recognitionStartPending = false;
    try {
      this.recognition.abort();
    } catch {
      // The engine may have ended between the state update and abort call.
    }
    this.patch({
      microphoneActive: false,
      ...(this.snapshot.state === 'LISTENING'
        ? { state: 'IDLE' as const }
        : {}),
    });
  }

  private cancelSpeechOutput(): void {
    if (!this.activeUtterance) return;
    this.activeUtterance = null;
    this.options.speech?.cancel();
  }

  private setError(kind: VoiceErrorKind, message: string): void {
    this.patch({ state: 'ERROR', error: message, errorKind: kind });
  }

  private unavailableMessage(
    reason: RecognitionFactoryResult['unavailableReason'] | null,
  ): string {
    if (reason === 'LOCAL_RECOGNITION_UNAVAILABLE') {
      return 'Browser tidak menyediakan pengenalan suara lokal. Audio tidak dikirim ke layanan pengenalan berbasis cloud.';
    }
    return 'Browser ini tidak mendukung SpeechRecognition. Gunakan Chrome atau browser yang kompatibel untuk input suara.';
  }

  private patch(update: Partial<VoiceInteractionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...update };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

export function createLocalSpeechRecognition(): RecognitionFactoryResult {
  if (typeof window === 'undefined') {
    return { recognition: null, unavailableReason: 'UNSUPPORTED' };
  }

  const recognitionWindow = window as unknown as {
    SpeechRecognition?: new () => LocalRecognitionPort;
    webkitSpeechRecognition?: new () => LocalRecognitionPort;
  };
  const Constructor =
    recognitionWindow.SpeechRecognition ??
    recognitionWindow.webkitSpeechRecognition;
  if (!Constructor) {
    return { recognition: null, unavailableReason: 'UNSUPPORTED' };
  }

  try {
    const recognition = new Constructor();
    if (!('processLocally' in recognition)) {
      return {
        recognition: null,
        unavailableReason: 'LOCAL_RECOGNITION_UNAVAILABLE',
      };
    }
    recognition.processLocally = true;
    if (!recognition.processLocally) {
      return {
        recognition: null,
        unavailableReason: 'LOCAL_RECOGNITION_UNAVAILABLE',
      };
    }
    recognition.lang = 'id-ID';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    return { recognition };
  } catch {
    return {
      recognition: null,
      unavailableReason: 'LOCAL_RECOGNITION_UNAVAILABLE',
    };
  }
}
