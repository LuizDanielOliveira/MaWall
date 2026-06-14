import type { ReactNode } from "react";
import type { StatusInfo, Tone } from "../status";

/** Badge genérico, tom (cor) do Design System. */
export function Badge({
  tone = "neutral",
  dot = false,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={["ds-badge", `ds-badge-${tone}`, className]
      .filter(Boolean)
      .join(" ")}
    >
      {dot && <i className="ds-badge-dot" />}
      {children}
    </span>
  );
}

/** Badge de status — consome `{ label, tone }` do mapa canônico (ui/status). */
export function StatusBadge({
  info,
  dot = false,
  className,
}: {
  info: StatusInfo;
  dot?: boolean;
  className?: string;
}) {
  return (
    <Badge tone={info.tone} dot={dot} className={className}>
      {info.label}
    </Badge>
  );
}
