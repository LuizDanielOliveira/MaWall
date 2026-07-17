import type { ReactNode } from "react";

/** Estado vazio util: icone + titulo + descricao + acoes opcionais. */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={["ds-empty", className].filter(Boolean).join(" ")}>
      {icon && <div className="ds-empty-icon">{icon}</div>}
      <p className="ds-empty-title">{title}</p>
      {description && <p className="ds-empty-desc">{description}</p>}
      {actions && <div className="ds-empty-actions">{actions}</div>}
    </div>
  );
}
