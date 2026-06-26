import type { MouseEventHandler, ReactNode } from "react";

/**
 * Card de métrica: label pequeno + valor grande + subtexto opcional.
 * Se receber `onClick`, vira um botão acessível (cross-link) com realce no hover.
 */
export function MetricCard({
  label,
  value,
  sub,
  icon,
  className,
  onClick,
  hint,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  className?: string;
  /** Quando presente, o card vira um botão clicável (navega/abre algo). */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Texto de tooltip/acessibilidade (ex.: "Ir para o Caixa"). */
  hint?: string;
}) {
  const classes = [
    "ds-metric",
    onClick ? "ds-metric-clickable" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const body = (
    <>
      <div className="ds-metric-head">
        <span className="ds-metric-label">{label}</span>
        {icon && <span className="ds-metric-icon">{icon}</span>}
      </div>
      <span className="ds-metric-value">{value}</span>
      {sub && <span className="ds-metric-sub">{sub}</span>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={classes}
        onClick={onClick}
        title={hint}
        aria-label={hint ?? (typeof label === "string" ? label : undefined)}
      >
        {body}
      </button>
    );
  }

  return <div className={classes}>{body}</div>;
}
