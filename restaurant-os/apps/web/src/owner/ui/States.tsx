/**
 * OS TRES ESTADOS DE UM DADO, todos com ALTURA FIXA (a tela nao pula quando
 * o dado chega, falha ou vem vazio).
 *
 *   <Loading height="3.5rem" />                      // bloco que pulsa, mesma altura do dado
 *   <Loading height="4.75rem" lines={3} />           // 3 linhas de lista, iguais
 *   <ErrorRetry height="3.5rem" onRetry={() => query.refetch()} />
 *   <ErrorRetry inline onRetry={...} />              // texto ao lado do botao (numero grande)
 *   <Empty height="14.25rem" icon="dish">{t("owner.today.hot.empty")}</Empty>
 *   <Skeleton width="5rem" height="1.5rem" />       // o traco de UM numero dentro de uma celula
 *
 * - `height` e um comprimento CSS (`rem`); quem usa passa a altura do dado real.
 * - "Tentar de novo" e o botao de 48 px no LUGAR do dado; enquanto tenta, o
 *   proprio botao avisa (`busy`), sem toast.
 * - As mensagens cabem em 2 linhas a 360 px (`data-ow-message`, a sonda mede).
 */
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { OwnerIcon, type OwnerIconName } from "./Icon";

const sized = (height?: string): CSSProperties | undefined =>
  height ? { minHeight: height } : undefined;

export function Loading({
  height,
  lines = 1,
  className,
}: {
  height?: string;
  lines?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={className ? `ow-loading ${className}` : "ow-loading"}
      role="status"
      aria-label={t("owner.state.loading")}
      data-ow-equal={lines > 1 ? "loading" : undefined}
    >
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <span
          key={index}
          className="ow-loading__line"
          style={{ ...sized(height), "--ow-i": index } as CSSProperties}
        />
      ))}
    </div>
  );
}

/**
 * Um traco que pulsa no lugar de UM dado (numero, nome), com o tamanho dele:
 * `<Skeleton width="4rem" height="1.5rem" />`.
 */
export function Skeleton({ width, height }: { width: string; height: string }) {
  return <span className="ow-skel" aria-hidden="true" style={{ width, height }} />;
}

export function ErrorRetry({
  onRetry,
  busy = false,
  height,
  inline = false,
  message,
  className,
}: {
  onRetry: () => void;
  busy?: boolean;
  height?: string;
  inline?: boolean;
  message?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const classes = ["ow-error", inline ? "ow-error--inline" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes} style={sized(height)} role="alert">
      <p data-ow-message="">{message ?? t("owner.state.error")}</p>
      <button
        type="button"
        className="ow-btn-soft"
        onClick={onRetry}
        disabled={busy}
        aria-busy={busy || undefined}
      >
        <OwnerIcon name="retry" className={busy ? "ow-icon--spin" : undefined} />
        {t("owner.state.retry")}
      </button>
    </div>
  );
}

export function Empty({
  icon = "check",
  height,
  children,
  className,
}: {
  icon?: OwnerIconName;
  height?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `ow-empty ${className}` : "ow-empty"} style={sized(height)}>
      <span className="ow-empty__icon">
        <OwnerIcon name={icon} />
      </span>
      <p data-ow-message="">{children}</p>
    </div>
  );
}
