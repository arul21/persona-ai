export function Brand() {
  return (
    <div className="brand-lockup" aria-label="Bank Nusantara">
      <span className="brand-mark" aria-hidden="true">
        N
      </span>
      <span className="brand-name">Bank Nusantara</span>
    </div>
  );
}

export function DemoNotice() {
  return (
    <div className="demo-notice" role="note">
      <span className="demo-dot" />
      Lingkungan demonstrasi · Informasi simulasi, bukan informasi resmi bank
    </div>
  );
}

export function AssistantAvatar({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`assistant-avatar${compact ? ' assistant-avatar--compact' : ''}`}
      role="img"
      aria-label="Avatar virtual AVA"
    >
      <span className="avatar-glow" />
      <span className="avatar-head" />
      <span className="avatar-neck" />
      <span className="avatar-shoulders" />
      <span className="avatar-light" />
    </div>
  );
}
