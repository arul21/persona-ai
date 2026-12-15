import { AssistantAvatar, Brand, DemoNotice } from './Brand';

const topics = [
  {
    icon: '↗',
    title: 'Informasi tabungan',
    prompt: 'Informasi tabungan apa yang tersedia?',
  },
  {
    icon: '▤',
    title: 'Kartu debit',
    prompt: 'Bagaimana informasi kartu debit?',
  },
  {
    icon: '◫',
    title: 'Kredit & pembiayaan',
    prompt: 'Saya ingin tahu tentang kredit dan pembiayaan.',
  },
  {
    icon: '⌖',
    title: 'Informasi cabang',
    prompt: 'Di mana saya bisa mendapatkan informasi cabang?',
  },
];

export function WelcomeScreen({
  onStart,
  busy,
  error,
}: {
  onStart: (prompt?: string) => void;
  busy: boolean;
  error: string | null;
}) {
  return (
    <main className="welcome-page">
      <header className="topbar">
        <Brand />
        <DemoNotice />
      </header>

      <section className="welcome-layout" aria-labelledby="welcome-title">
        <div className="welcome-copy">
          <div className="eyebrow">
            <span className="eyebrow-line" /> ASISTEN VIRTUAL AVBP
          </div>
          <h1 id="welcome-title">
            Selamat
            <br />
            <em>Datang</em>
          </h1>
          <p className="welcome-description">
            Temukan informasi layanan perbankan dengan cara yang lebih personal.
            AVA siap membantu Anda.
          </p>
          <button
            className="button button--primary button--start"
            onClick={() => onStart()}
            disabled={busy}
          >
            {busy ? 'Menyiapkan percakapan…' : 'Mulai Percakapan'}
            <span aria-hidden="true">↗</span>
          </button>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="trust-row">
            <span className="trust-icon">✦</span>
            <span>Ramah, responsif, dan selalu siap membantu</span>
          </div>
        </div>

        <div className="welcome-visual">
          <div className="visual-orbit visual-orbit--outer" />
          <div className="visual-orbit visual-orbit--inner" />
          <div className="avatar-card">
            <div className="avatar-card-top">
              <span className="live-status">
                <i /> Siap membantu
              </span>
              <span className="avatar-card-id">AVBP · 01</span>
            </div>
            <AssistantAvatar />
            <div className="avatar-card-caption">
              <span className="caption-kicker">ASISTEN VIRTUAL ANDA</span>
              <strong>Halo, saya AVA.</strong>
              <span>Senang bertemu dengan Anda.</span>
            </div>
          </div>
          <div className="visual-note">
            <span className="visual-note-star">✳</span>
            <span>
              Pengalaman layanan
              <br />
              yang lebih dekat
            </span>
          </div>
        </div>
      </section>

      <section className="topics-section" aria-labelledby="topics-title">
        <div className="topics-heading">
          <div>
            <span className="eyebrow eyebrow--small">BISA MEMBANTU ANDA</span>
            <h2 id="topics-title">Mulai dari yang ingin Anda tahu</h2>
          </div>
          <span className="topics-count">01 — 04</span>
        </div>
        <div className="topic-grid">
          {topics.map((topic, index) => (
            <button
              className="topic-card"
              key={topic.title}
              onClick={() => onStart(topic.prompt)}
              disabled={busy}
            >
              <span className="topic-index">0{index + 1}</span>
              <span className="topic-icon" aria-hidden="true">
                {topic.icon}
              </span>
              <span className="topic-title">{topic.title}</span>
              <span className="topic-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          ))}
        </div>
      </section>
      <footer className="page-footer">
        <span>© Bank Nusantara · Demonstrasi AVBP</span>
        <span>Informasi dalam sesi ini bersifat simulasi</span>
        {import.meta.env.DEV && (
          <a href="/dev/presence">Buka deteksi kehadiran (dev)</a>
        )}
      </footer>
    </main>
  );
}
