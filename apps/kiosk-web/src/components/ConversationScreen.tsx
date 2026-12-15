import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AssistantAvatar, Brand, DemoNotice } from './Brand';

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

  useEffect(() => {
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, busy, error]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    onSend(draft.trim());
    setDraft('');
  }

  function chooseSuggestion(suggestion: string) {
    if (busy) return;
    onSend(suggestion);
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
