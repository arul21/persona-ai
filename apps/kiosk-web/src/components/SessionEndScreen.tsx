import { Brand, DemoNotice } from './Brand';

export function SessionEndScreen({ onRestart }: { onRestart: () => void }) {
  return (
    <main className="end-page">
      <header className="topbar">
        <Brand />
        <DemoNotice />
      </header>
      <section className="end-card" aria-labelledby="end-title">
        <div className="end-mark" aria-hidden="true">
          ✓
        </div>
        <span className="eyebrow eyebrow--small">SESI DEMONSTRASI SELESAI</span>
        <h1 id="end-title">
          Terima kasih telah
          <br />
          <em>berkunjung.</em>
        </h1>
        <p>
          Percakapan demonstrasi Anda telah berakhir. Semoga informasi simulasi
          ini bermanfaat.
        </p>
        <button className="button button--primary" onClick={onRestart}>
          Kembali ke halaman awal <span aria-hidden="true">↗</span>
        </button>
        <small>Bank Nusantara · Lingkungan demonstrasi AVBP</small>
      </section>
    </main>
  );
}
