import type { ReactNode } from "react";

/** Card de métrica: label pequeno + valor grande + subtexto opcional. */
export function MetricCard({
  label,
  value,
  sub,
  icon,
  className,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={["ds-metric", className].filter(Boolean).join(" ")}>
      <div className="ds-metric-head">
        <span className="ds-metric-label">{label}</span>
        {icon && <span className="ds-metric-icon">{icon}</span>}
      </div>
      <span className="ds-metric-value">{value}</span>
      {sub && <span className="ds-metric-sub">{sub}</span>}
    </div>
  );
}
