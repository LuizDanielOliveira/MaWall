import type { ReactNode } from "react";

/** Cabeçalho de página padrão: kicker + título + subtítulo + ações. */
export function PageHeader({
  kicker,
  kickerIcon,
  title,
  subtitle,
  actions,
  className,
}: {
  kicker?: string;
  kickerIcon?: ReactNode;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={["ds-page-header", className].filter(Boolean).join(" ")}>
      <div>
        {kicker && (
          <span className="ds-page-kicker">
            {kickerIcon}
            {kicker}
          </span>
        )}
        <h1>{title}</h1>
        {subtitle && <p className="ds-page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="ds-page-actions">{actions}</div>}
    </header>
  );
}
