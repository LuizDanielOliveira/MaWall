/**
 * CARIMBO DE FRESCOR: "Atualizado as 20:14" ou "Atualizando".
 *
 *   <Stamp at={home.asOf} updating={isFetching} />
 *   <Stamp at={home.asOf} tone="warn" />     // copia velha (sem conexao)
 *
 * `at` e ISO (ou ms). Hora no fuso da loja (`clock` do i18n). Sem `at` e sem
 * `updating`, nao desenha nada. Nao e regiao viva: o dono le quando quer.
 */
import { clock } from "../i18n";
import { Icon } from "./Icon";
import { cx } from "./layers";
import { Spinner } from "./Spinner";
import { t } from "./t";

export type StampProps = {
  at?: string | number | null;
  updating?: boolean;
  tone?: "muted" | "warn";
  className?: string;
};

export function Stamp({ at, updating = false, tone = "muted", className }: StampProps) {
  if (!updating && (at === undefined || at === null)) return null;
  const iso = typeof at === "number" ? new Date(at).toISOString() : at;
  const time = iso ? clock(iso) : "";
  return (
    <span className={cx("dn-stamp", `dn-stamp--${tone}`, className)}>
      {updating ? <Spinner className="dn-stamp__icon" /> : <Icon name="clock" size="sm" className="dn-stamp__icon" />}
      <span>{updating || !time ? t("updating") : t("updatedAt", { time })}</span>
    </span>
  );
}
