/** Medidor circular (conic-gradient) — usado no painel "Sinais vitais". */
export function Gauge({
  pct,
  value,
  label,
  sub,
  color,
}: {
  /** Preenchimento do arco, 0–100. */
  pct: number;
  /** Texto grande no centro do anel. */
  value: string;
  label: string;
  sub: string;
  color: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className="bd-gauge">
      <div
        className="bd-gauge-ring"
        style={{ background: `conic-gradient(${color} ${clamped * 3.6}deg, var(--ros-border) 0deg)` }}
      >
        <div className="bd-gauge-hole">
          <strong style={{ color }}>{value}</strong>
        </div>
      </div>
      <span className="bd-gauge-label">{label}</span>
      <span className="bd-gauge-sub">{sub}</span>
    </div>
  );
}
