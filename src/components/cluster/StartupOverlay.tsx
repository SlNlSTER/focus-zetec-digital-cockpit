interface StartupOverlayProps {
  visible: boolean;
  status?: string | null;
}

export function StartupOverlay({ visible, status = null }: StartupOverlayProps) {
  if (!visible) return null;

  return (
    <div
      aria-hidden={status ? undefined : true}
      className={`pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center ${status ? "bg-cluster-bg" : "bg-cluster-bg/85 backdrop-blur-xs"}`}
    >
      <div className={`flex flex-col items-center gap-5 ${status ? "" : "cluster-emblem-anim"}`}>
        {/* Ford-inspired luminous blue oval badge */}
        <svg viewBox="0 0 280 112" className="w-[260px] h-[104px] cluster-accent-glow">
          <defs>
            <linearGradient id="oval-chrome" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="var(--cluster-fg)" stopOpacity="0.95" />
              <stop offset="50%" stopColor="var(--cluster-muted)" stopOpacity="0.85" />
              <stop offset="100%" stopColor="var(--cluster-fg)" stopOpacity="0.9" />
            </linearGradient>
            <radialGradient id="oval-core" cx="50%" cy="35%" r="65%">
              <stop offset="0%" stopColor="var(--cluster-accent)" stopOpacity="0.95" />
              <stop offset="100%" stopColor="var(--cluster-bg)" stopOpacity="0.98" />
            </radialGradient>
          </defs>
          <ellipse
            cx="140"
            cy="56"
            rx="132"
            ry="48"
            fill="url(#oval-core)"
            stroke="url(#oval-chrome)"
            strokeWidth="4"
          />
          <ellipse
            cx="140"
            cy="56"
            rx="123"
            ry="41"
            fill="none"
            stroke="var(--cluster-fg)"
            strokeOpacity="0.35"
            strokeWidth="1.2"
          />
          <text
            x="140"
            y="64"
            textAnchor="middle"
            fill="var(--cluster-fg)"
            className="text-[38px] font-extrabold italic tracking-[0.12em]"
          >
            FOCUS
          </text>
        </svg>

        <div className="flex items-center gap-3 text-[13px] font-semibold tracking-[0.38em] uppercase text-cluster-accent">
          <span>MK3.5 ZETEC</span>
          <span className="opacity-40">•</span>
          <span>1.0 ECOBOOST</span>
        </div>
        {status && (
          <div role="status" aria-label="Telemetry startup" aria-live="polite"
            className="cluster-mono text-[14px] text-cluster-muted text-center uppercase">
            {status}
          </div>
        )}
      </div>
    </div>
  );
}