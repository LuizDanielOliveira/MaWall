/**
 * VAZIO e ERRO, no lugar do dado.
 *
 *   <EmptyState icon="check" title={frase} detail={detalhe} />
 *   <ErrorLine message={frase} onRetry={() => query.refetch()} busy={isFetching} />
 *   <ErrorLine inline message={frase} onRetry={...} />   // frase ao lado do botao
 *
 * - "Tentar de novo" e um botao de 48 px no proprio lugar; tentando, o botao
 *   gira (`busy`), sem toast.
 * - As frases quebram em linha; a regra das 2 linhas a 360 px e de quem
 *   escreve (`data-dn-message` marca para a sonda medir).
 */
import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { cx } from "./layers";
import { t } from "./t";

export type EmptyStateProps = {
  title: ReactNode;
  detail?: ReactNode;
  icon?: IconName;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ title, detail, icon = "check", action, className }: EmptyStateProps) {
  return (
    <div className={cx("dn-empty", className)}>
      <span className="dn-empty__icon" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <p className="dn-empty__title" data-dn-message="">
        {title}
      </p>
      {detail ? <p className="dn-empty__detail">{detail}</p> : null}
      {action ? <div className="dn-empty__action">{action}</div> : null}
    </div>
  );
}

export type ErrorLineProps = {
  message: ReactNode;
  onRetry: () => void;
  busy?: boolean;
  inline?: boolean;
  className?: string;
};

export function ErrorLine({ message, onRetry, busy = false, inline = false, className }: ErrorLineProps) {
  return (
    <div className={cx("dn-error", inline && "dn-error--inline", className)} role="status">
      <p className="dn-error__text" data-dn-message="">
        {message}
      </p>
      <Button variant="soft" icon="retry" busy={busy} onPress={() => onRetry()}>
        {t("retry")}
      </Button>
    </div>
  );
}
