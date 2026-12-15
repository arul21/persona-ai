import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AssistantAvatar, Brand, DemoNotice } from './Brand';
import { useVoiceInteraction } from '../voice/use-voice-interaction';

export interface ChatMessage {
  id: string;
  role: 'assistant' | 'customer';
  text: string;
  createdAt: Date;
}

const suggestions = [
  'Informasi tabungan',
  'Kartu debit',
  'Kredit & pembiayaan',
  'Jam operasional cabang',
];

function timeLabel(date: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const voiceStateLabels = {
  IDLE: 'Siap',
  GREETING: 'Sapaan sedang diputar',
  LISTENING: 'Mendengarkan',
  PROCESSING: 'Memproses percakapan',
  SPEAKING: 'Jawaban sedang diputar',
  ERROR: 'Input suara mengalami kendala',
} as const;

export function ConversationScreen({
  messages,
  busy,
  error,
  mode,
  initialDraft,
  onSend,
  onRetry,
  onEnd,
}: {
  messages: ChatMessage[];
  busy: boolean;
  error: string | null;
  mode: 'api' | 'demo';
  initialDraft: string;
  onSend: (message: string) => void;
  onRetry: () => void;
  onEnd: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const listRef = useRef<HTMLDivElement>(null);
  const lastSpokenMessageId = useRef<string | null>(null);
  const voice = useVoiceInteraction();
  const latestAssistantMessage = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant');

  useEffect(() => {
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, busy, error]);

  useEffect(() => {
    voice.setProcessing(busy);
    voice.setConversationError(error);
  }, [busy, error, voice.setConversationError, voice.setProcessing]);

  useEffect(() => {
    const message = latestAssistantMessage;
    if (!message || lastSpokenMessageId.current === message.id) return;
    lastSpokenMessageId.current = message.id;
    voice.speakResponse(message.text, messages.length === 1);
  }, [latestAssistantMessage, messages.length, voice.speakResponse]);

  function sendText(text: string) {
    voice.stopSpeech();
    voice.stopListening();
    onSend(text);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    sendText(draft.trim());
    setDraft('');
  }

  function chooseSuggestion(suggestion: string) {
    if (busy) return;
    sendText(suggestion);
  }

  function submitVoiceTranscript() {
    if (busy) return;
    const transcript = voice.takeFinalTranscript();
    if (transcript) sendText(transcript);
  }

  return (
    <main className="conversation-page">
      <header className="topbar conversation-topbar">
        <Brand />
        <DemoNotice />
        <button className="button button--quiet end-session" onClick={onEnd}>
          Akhiri sesi <span aria-hidden="true">×</span>
        </button>
      </header>
      <section
        className="conversation-shell"
        aria-label="Percakapan dengan AVA"
      >
        <aside className="conversation-aside">
          <div className="assistant-profile">
            <AssistantAvatar compact />
            <div>
              <strong>AVA</strong>
              <span>Asisten Virtual AVBP</span>
            </div>
          </div>
          <div className="online-label">
            <i /> Sedang online
          </div>
          <div className="aside-divider" />
          <p className="aside-label">MODE LAYANAN</p>
          <div className="mode-card">
            <span className="mode-icon">✦</span>
            <div>
              <strong>
                {mode === 'api' ? 'Terhubung ke AVBP' : 'Demo lokal'}
              </strong>
              <span>
                {mode === 'api'
                  ? 'Percakapan melalui API'
                  : 'Jawaban simulasi di perangkat ini'}
              </span>
            </div>
          </div>
          <div className="aside-disclaimer">
            AVA tidak meminta PIN, kata sandi, atau informasi rahasia Anda.
          </div>
        </aside>

        <div className="chat-panel">
          <div className="chat-heading">
            <div>
              <span className="eyebrow eyebrow--small">
                BANK NUSANTARA · AVA
              </span>
              <h1>Percakapan Anda</h1>
            </div>
            <span className="chat-session">SESI DEMO</span>
          </div>
          <div
            className="message-list"
            ref={listRef}
            aria-live="polite"
            aria-relevant="additions text"
          >
            <div className="day-divider">
              <span /> HARI INI <span />
            </div>
            {messages.map((message) => (
              <article
                className={`message-row message-row--${message.role}`}
                key={message.id}
              >
                {message.role === 'assistant' && <AssistantAvatar compact />}
                <div className="message-content">
                  <div className="message-bubble">{message.text}</div>
                  <span className="message-time">
                    {message.role === 'assistant' ? 'AVA' : 'Anda'} ·{' '}
                    {timeLabel(message.createdAt)}
                  </span>
                </div>
              </article>
            ))}
            {busy && (
              <div className="message-row message-row--assistant">
                <AssistantAvatar compact />
                <div
                  className="typing-indicator"
                  aria-label="AVA sedang menyiapkan jawaban"
                >
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            )}
            {error && (
              <div className="error-callout" role="alert">
                <span>{error}</span>
                <button onClick={onRetry} disabled={busy}>
                  Coba lagi
                </button>
              </div>
            )}
          </div>
          <section className="voice-interaction" aria-label="Input suara">
            <div className="voice-interaction-heading">
              <div>
                <span className="eyebrow eyebrow--small">INPUT SUARA</span>
                <h2>{voiceStateLabels[voice.snapshot.state]}</h2>
              </div>
              <span
                className={`microphone-indicator${voice.snapshot.microphoneActive ? ' microphone-indicator--active' : ''}`}
                aria-live="polite"
              >
                <i />
                {voice.snapshot.microphoneActive
                  ? 'Mikrofon aktif'
                  : voice.snapshot.state === 'LISTENING'
                    ? 'Menunggu izin mikrofon'
                    : 'Mikrofon mati'}
              </span>
            </div>
            <div className="voice-control-row">
              <button
                className="button button--primary"
                type="button"
                onClick={voice.startListening}
                disabled={
                  busy ||
                  !voice.snapshot.recognitionAvailable ||
                  voice.snapshot.state === 'LISTENING'
                }
              >
                Mulai mendengarkan
              </button>
              <button
                className="button button--quiet"
                type="button"
                onClick={voice.stopListening}
                disabled={voice.snapshot.state !== 'LISTENING'}
              >
                Berhenti mendengarkan
              </button>
              <button
                className="button button--quiet"
                type="button"
                aria-pressed={voice.snapshot.muted}
                onClick={() => voice.setMuted(!voice.snapshot.muted)}
              >
                {voice.snapshot.muted ? 'Aktifkan suara' : 'Bisukan suara'}
              </button>
              <button
                className="button button--quiet"
                type="button"
                onClick={voice.stopSpeech}
                disabled={
                  voice.snapshot.state !== 'GREETING' &&
                  voice.snapshot.state !== 'SPEAKING'
                }
              >
                Hentikan suara
              </button>
            </div>
            {(voice.snapshot.interimTranscript ||
              voice.snapshot.finalTranscript) && (
              <div className="voice-transcript" aria-live="polite">
                <strong>
                  {voice.snapshot.finalTranscript
                    ? 'Hasil pengenalan'
                    : 'Transkripsi sementara'}
                </strong>
                <p>
                  {voice.snapshot.finalTranscript ||
                    voice.snapshot.interimTranscript}
                </p>
                {voice.snapshot.finalTranscript && (
                  <button
                    className="button button--primary"
                    type="button"
                    onClick={submitVoiceTranscript}
                    disabled={busy || voice.snapshot.transcriptSubmitted}
                  >
                    {voice.snapshot.transcriptSubmitted
                      ? 'Transkrip sudah dikirim'
                      : 'Kirim transkrip'}
                  </button>
                )}
              </div>
            )}
            {voice.snapshot.error && (
              <p className="voice-error" role="alert">
                {voice.snapshot.error}
              </p>
            )}
            <p className="voice-privacy-note">
              Bahasa Indonesia · {voice.snapshot.selectedVoiceName} ·{' '}
              {voice.snapshot.selectedVoiceLanguage}
              {voice.snapshot.usingFallbackVoice ? ' (fallback suara)' : ''}.
              Input suara hanya aktif setelah tombol mulai ditekan. Pengenalan
              wajib berjalan di perangkat; audio tidak dikirim ke layanan
              pengenalan cloud. Hanya transkrip yang Anda kirim masuk ke sesi
              percakapan.
            </p>
          </section>

          <div className="composer-area">
            <div
              className="suggestions"
              aria-label="Pertanyaan yang disarankan"
            >
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => chooseSuggestion(suggestion)}
                  disabled={busy}
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <form className="composer" onSubmit={submit}>
              <label className="visually-hidden" htmlFor="message-input">
                Tulis pertanyaan
              </label>
              <input
                id="message-input"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Tulis pertanyaan Anda di sini…"
                maxLength={4000}
                disabled={busy}
              />
              <button
                className="send-button"
                type="submit"
                aria-label="Kirim pesan"
                disabled={busy || !draft.trim()}
              >
                <span aria-hidden="true">↑</span>
              </button>
            </form>
            <p className="composer-note">
              Jangan kirim PIN, kata sandi, atau data pribadi. Informasi ini
              hanya untuk demonstrasi.
            </p>
          </div>
        </div>
      </section>
      <footer className="page-footer">
        <span>Bank Nusantara · Demonstrasi AVBP</span>
        <span>Jawaban bersifat simulasi, bukan informasi resmi bank</span>
      </footer>
    </main>
  );
}
