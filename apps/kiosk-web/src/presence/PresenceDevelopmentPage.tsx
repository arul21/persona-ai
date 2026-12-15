import { useCallback, useEffect, useState } from 'react';
import { Brand, DemoNotice } from '../components/Brand';
import {
  defaultPresenceConfig,
  type GreetingDecision,
  type InteractionZoneEvent,
  type PresenceConfig,
  type PresenceState,
} from './presence-machine';
import { usePresenceDetection } from './use-presence-detection';
import { useGreetingController } from './use-greeting-controller';

const presenceLabels: Record<PresenceState, string> = {
  NO_PERSON: 'Belum ada orang terdeteksi',
  PERSON_DETECTED: 'Orang terdeteksi',
  APPROACHING: 'Mendekat (relatif)',
  INTERACTION_ZONE: 'Zona interaksi',
  PERSON_DEPARTED: 'Orang telah pergi',
};

const greetingLabels: Record<GreetingDecision, string> = {
  DISABLED: 'Otomatisasi nonaktif atau belum ada pemicu',
  TRIGGERED: 'Pemicu sapaan diterima',
  COOLDOWN: 'Menunggu cooldown sapaan',
  ALREADY_TRIGGERED: 'Sapaan sudah dipicu untuk sesi kehadiran ini',
};

const greetingStatusLabels = {
  idle: 'Siap menyapa',
  speaking: 'Sedang menyapa',
  muted: 'Sapaan dibisukan',
  unavailable: 'SpeechSynthesis tidak tersedia',
  stopped: 'Sapaan dihentikan',
  cooldown: 'Menunggu cooldown',
  duplicate: 'Sapaan sesi ini sudah diproses',
  busy: 'Sapaan lain sedang berlangsung',
  error: 'Sapaan gagal diputar',
} as const;

const cameraLabels = {
  stopped: 'Berhenti',
  requesting: 'Meminta izin kamera…',
  running: 'Kamera aktif',
  'permission-denied': 'Izin ditolak',
  unavailable: 'Kamera tidak tersedia',
  error: 'Terjadi kendala kamera',
} as const;

function configWith<K extends keyof PresenceConfig>(
  config: PresenceConfig,
  key: K,
  value: PresenceConfig[K],
): PresenceConfig {
  return { ...config, [key]: value };
}

function areaPercent(event: InteractionZoneEvent): string {
  return `${(event.relativeAreaRatio * 100).toFixed(1)}%`;
}

export function PresenceDevelopmentPage() {
  const [config, setConfig] = useState<PresenceConfig>(() => ({
    ...defaultPresenceConfig,
  }));
  const [automaticGreetingEnabled, setAutomaticGreetingEnabled] =
    useState(false);
  const [lastZoneEvent, setLastZoneEvent] =
    useState<InteractionZoneEvent | null>(null);
  const [lastGreetingEvent, setLastGreetingEvent] =
    useState<InteractionZoneEvent | null>(null);
  const greeting = useGreetingController(config.greetingCooldownMs);
  const onGreetingRequested = useCallback(
    (event: InteractionZoneEvent) => {
      setLastGreetingEvent(event);
      greeting.requestGreeting(event);
    },
    [greeting.requestGreeting],
  );

  const presence = usePresenceDetection({
    config,
    automaticGreetingEnabled,
    onInteractionZoneEntered: setLastZoneEvent,
    onGreetingRequested,
  });

  useEffect(() => {
    greeting.syncPresenceLifecycle(
      presence.presence.state,
      presence.cameraStatus === 'running',
    );
  }, [
    greeting.syncPresenceLifecycle,
    presence.cameraStatus,
    presence.presence.state,
  ]);

  const frameWidth = presence.detection?.frameWidth ?? 640;
  const frameHeight = presence.detection?.frameHeight ?? 480;

  return (
    <main className="presence-dev-page">
      <header className="topbar presence-dev-topbar">
        <Brand />
        <DemoNotice />
        <a className="button button--quiet" href="/">
          Kembali ke kiosk
        </a>
      </header>

      <section className="presence-dev-heading">
        <div>
          <span className="eyebrow eyebrow--small">
            AVBP · DEVELOPMENT TOOL
          </span>
          <h1>Deteksi Kehadiran</h1>
          <p>
            Eksperimen deteksi orang berbasis webcam. Estimasi kedekatan hanya
            relatif terhadap ukuran bounding box, bukan pengukuran jarak fisik.
          </p>
        </div>
        <span className="presence-dev-badge">Pemrosesan lokal</span>
      </section>

      <div className="presence-dev-grid">
        <section className="presence-dev-card presence-dev-preview-card">
          <div className="presence-dev-card-heading">
            <div>
              <span className="presence-dev-kicker">PRATINJAU</span>
              <h2>Webcam kiosk</h2>
            </div>
            <span
              className={`presence-camera-pill presence-camera-pill--${presence.cameraStatus}`}
            >
              <i /> {cameraLabels[presence.cameraStatus]}
            </span>
          </div>

          <div
            className="presence-video-frame"
            style={{ aspectRatio: `${frameWidth} / ${frameHeight}` }}
          >
            <video
              ref={presence.videoRef}
              muted
              playsInline
              aria-label="Pratinjau kamera untuk deteksi kehadiran"
            />
            {presence.detection && (
              <svg
                className="presence-detection-overlay"
                viewBox={`0 0 ${frameWidth} ${frameHeight}`}
                preserveAspectRatio="none"
                role="img"
                aria-label="Bounding box orang terdeteksi"
              >
                <rect
                  x={presence.detection.x}
                  y={presence.detection.y}
                  width={presence.detection.width}
                  height={presence.detection.height}
                  rx="6"
                />
              </svg>
            )}
            {presence.cameraStatus !== 'running' && (
              <div className="presence-video-placeholder">
                <span className="presence-camera-icon" aria-hidden="true">
                  ◉
                </span>
                <strong>
                  {presence.cameraStatus === 'requesting'
                    ? 'Menunggu izin kamera'
                    : 'Kamera belum aktif'}
                </strong>
                <span>Kamera hanya aktif setelah tombol mulai ditekan.</span>
              </div>
            )}
            {presence.detection && (
              <span className="presence-confidence-chip">
                Orang · {(presence.detection.score * 100).toFixed(0)}%
              </span>
            )}
          </div>

          <div className="presence-camera-actions">
            <button
              className="button button--primary"
              onClick={() => void presence.startCamera()}
              disabled={
                presence.cameraStatus === 'requesting' ||
                presence.cameraStatus === 'running'
              }
            >
              {presence.cameraStatus === 'requesting'
                ? 'Meminta izin…'
                : 'Mulai kamera'}
            </button>
            <button
              className="button button--quiet"
              onClick={presence.stopCamera}
              disabled={presence.cameraStatus !== 'running'}
            >
              Hentikan kamera
            </button>
          </div>

          {presence.errorMessage && (
            <p className="presence-error" role="alert">
              {presence.errorMessage}
            </p>
          )}
          {import.meta.env.DEV && presence.diagnostic && (
            <details className="presence-diagnostic" open>
              <summary>Detail diagnostik development</summary>
              <dl>
                <div>
                  <dt>Tahap</dt>
                  <dd>{presence.diagnostic.stage}</dd>
                </div>
                <div>
                  <dt>Kode</dt>
                  <dd>{presence.diagnostic.code}</dd>
                </div>
                {presence.diagnostic.httpStatus !== undefined && (
                  <div>
                    <dt>HTTP</dt>
                    <dd>{presence.diagnostic.httpStatus}</dd>
                  </div>
                )}
                <div>
                  <dt>Detail aman</dt>
                  <dd>{presence.diagnostic.detail}</dd>
                </div>
              </dl>
            </details>
          )}
          <p className="presence-model-status" aria-live="polite">
            Model deteksi:{' '}
            {presence.detectorStatus === 'idle' && 'belum dimuat'}
            {presence.detectorStatus === 'loading' && 'sedang dimuat'}
            {presence.detectorStatus === 'ready' && 'siap'}
            {presence.detectorStatus === 'error' && 'gagal dimuat'}
            {presence.detectorStatus === 'loading' && (
              <span> · Frame kamera tidak dikirim ke server.</span>
            )}
          </p>
        </section>

        <section className="presence-dev-card presence-dev-status-card">
          <div className="presence-dev-card-heading">
            <div>
              <span className="presence-dev-kicker">STATUS DETEKSI</span>
              <h2>Kondisi saat ini</h2>
            </div>
            <span className="presence-state-code">
              {presence.presence.state}
            </span>
          </div>

          <div className="presence-state-banner">
            <span className="presence-state-indicator" />
            <strong>{presenceLabels[presence.presence.state]}</strong>
          </div>

          <dl className="presence-metrics">
            <div>
              <dt>Deteksi orang</dt>
              <dd>
                {presence.detection ? 'Terdeteksi' : 'Tidak ada pada frame'}
              </dd>
            </div>
            <div>
              <dt>Confidence</dt>
              <dd>
                {presence.detection
                  ? `${(presence.detection.score * 100).toFixed(1)}%`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Proximity relatif</dt>
              <dd>
                {presence.presence.proximity === 'UNKNOWN'
                  ? 'Belum tersedia'
                  : presenceLabels[presence.presence.state]}
              </dd>
            </div>
            <div>
              <dt>Luas bounding box / frame</dt>
              <dd>
                {presence.presence.areaRatio === null
                  ? '—'
                  : `${(presence.presence.areaRatio * 100).toFixed(1)}%`}
              </dd>
            </div>
            <div>
              <dt>Bounding box (x, y, w, h)</dt>
              <dd>
                {presence.detection
                  ? [
                      presence.detection.x,
                      presence.detection.y,
                      presence.detection.width,
                      presence.detection.height,
                    ]
                      .map((value) => Math.round(value))
                      .join(', ')
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Sesi kehadiran</dt>
              <dd>{presence.presence.presenceSessionId ?? '—'}</dd>
            </div>
          </dl>

          <div className="presence-greeting-panel">
            <div>
              <span className="presence-dev-kicker">GREETING ENGINE</span>
              <strong>
                {greetingStatusLabels[greeting.snapshot.status]} ·{' '}
                {greetingLabels[presence.greetingDecision]}
              </strong>
            </div>
            <label className="presence-switch">
              <span>Otomatis</span>
              <input
                type="checkbox"
                role="switch"
                checked={automaticGreetingEnabled}
                onChange={(event) =>
                  setAutomaticGreetingEnabled(event.target.checked)
                }
              />
            </label>
          </div>
          <dl className="presence-greeting-metrics">
            <div>
              <dt>Status sapaan</dt>
              <dd>{greetingStatusLabels[greeting.snapshot.status]}</dd>
            </div>
            <div>
              <dt>Suara terpilih</dt>
              <dd>
                {greeting.snapshot.selectedVoiceName} ·{' '}
                {greeting.snapshot.selectedVoiceLanguage}
                {greeting.snapshot.usingFallbackVoice
                  ? ' (fallback)'
                  : ' (Indonesia)'}
              </dd>
            </div>
            <div>
              <dt>Jumlah sapaan</dt>
              <dd>{greeting.snapshot.triggerCount}</dd>
            </div>
            <div>
              <dt>Mute</dt>
              <dd>{greeting.snapshot.muted ? 'Aktif' : 'Nonaktif'}</dd>
            </div>
          </dl>
          {greeting.snapshot.error && (
            <p className="presence-error" role="alert">
              {greeting.snapshot.error}
            </p>
          )}
          <div className="presence-greeting-actions">
            <button
              className="button button--quiet"
              type="button"
              aria-pressed={greeting.snapshot.muted}
              onClick={() => greeting.setMuted(!greeting.snapshot.muted)}
            >
              {greeting.snapshot.muted ? 'Aktifkan sapaan' : 'Bisukan sapaan'}
            </button>
            <button
              className="button button--quiet"
              type="button"
              onClick={greeting.stopGreeting}
              disabled={greeting.snapshot.status !== 'speaking'}
            >
              Hentikan sapaan
            </button>
          </div>
          <p className="presence-event-note" aria-live="polite">
            {lastGreetingEvent
              ? `Sapaan diproses untuk sesi ${lastGreetingEvent.presenceSessionId}.`
              : lastZoneEvent
                ? `Zona interaksi dimasuki pada ${areaPercent(lastZoneEvent)} luas frame.`
                : 'Event akan muncul saat zona interaksi dimasuki secara stabil.'}
          </p>

          <button
            className="button button--quiet presence-reset-button"
            onClick={() => {
              presence.resetPresence();
              greeting.resetSession();
              setLastZoneEvent(null);
              setLastGreetingEvent(null);
            }}
          >
            Reset status kehadiran & sapaan
          </button>
        </section>

        <section className="presence-dev-card presence-config-card">
          <div className="presence-dev-card-heading">
            <div>
              <span className="presence-dev-kicker">KONFIGURASI</span>
              <h2>Ambang deteksi</h2>
            </div>
          </div>
          <label className="presence-range-control">
            <span>
              Confidence minimum <b>{config.confidenceThreshold.toFixed(2)}</b>
            </span>
            <input
              type="range"
              min="0.3"
              max="0.9"
              step="0.05"
              value={config.confidenceThreshold}
              onChange={(event) =>
                setConfig((current) =>
                  configWith(
                    current,
                    'confidenceThreshold',
                    Number(event.target.value),
                  ),
                )
              }
            />
          </label>
          <label className="presence-range-control">
            <span>
              Frame stabil <b>{config.stableDetectionFrames}</b>
            </span>
            <input
              type="range"
              min="2"
              max="8"
              step="1"
              value={config.stableDetectionFrames}
              onChange={(event) =>
                setConfig((current) =>
                  configWith(
                    current,
                    'stableDetectionFrames',
                    Number(event.target.value),
                  ),
                )
              }
            />
          </label>
          <label className="presence-range-control">
            <span>
              Masuk zona interaksi{' '}
              <b>{(config.interactionEnterAreaRatio * 100).toFixed(0)}%</b>
            </span>
            <input
              type="range"
              min="0.12"
              max="0.4"
              step="0.01"
              value={config.interactionEnterAreaRatio}
              onChange={(event) => {
                const value = Number(event.target.value);
                setConfig((current) => ({
                  ...current,
                  interactionEnterAreaRatio: value,
                  interactionExitAreaRatio: value * 0.8,
                }));
              }}
            />
          </label>
          <label className="presence-range-control">
            <span>
              Absen sebelum dinyatakan pergi{' '}
              <b>{(config.absenceDurationMs / 1_000).toFixed(1)} dtk</b>
            </span>
            <input
              type="range"
              min="500"
              max="5_000"
              step="250"
              value={config.absenceDurationMs}
              onChange={(event) =>
                setConfig((current) =>
                  configWith(
                    current,
                    'absenceDurationMs',
                    Number(event.target.value),
                  ),
                )
              }
            />
          </label>
          <label className="presence-range-control">
            <span>
              Cooldown sapaan <b>{config.greetingCooldownMs / 1_000} dtk</b>
            </span>
            <input
              type="range"
              min="5000"
              max="120000"
              step="5000"
              value={config.greetingCooldownMs}
              onChange={(event) =>
                setConfig((current) =>
                  configWith(
                    current,
                    'greetingCooldownMs',
                    Number(event.target.value),
                  ),
                )
              }
            />
          </label>
        </section>
      </div>

      <aside className="presence-privacy-note">
        <strong>Privasi dan batasan demo</strong>
        <p>
          Frame diproses di perangkat dan tidak diunggah atau disimpan. WASM dan
          runtime WebAssembly diambil dari paket MediaPipe versi terkunci,
          sedangkan model terverifikasi disajikan oleh server development lokal.
          MediaPipe menyebutkan bahwa API mengirim metrik penggunaan/performa ke
          Google; metrik tersebut bukan frame kamera. Tidak ada pengenalan
          wajah, pelacakan identitas, perekaman mikrofon, atau pengukuran jarak
          fisik.
        </p>
      </aside>
      <footer className="page-footer">
        <span>AVBP · Fitur development</span>
        <span>
          Kamera berhenti saat halaman ditutup atau tombol hentikan ditekan
        </span>
      </footer>
    </main>
  );
}
