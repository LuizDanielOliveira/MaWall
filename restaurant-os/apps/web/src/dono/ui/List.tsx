/**
 * LISTA SIMPLES: grupo com titulo e linhas de 56-64 px, sem cartao.
 *
 *   <ListGroup title={loja.name}>
 *     <Row leading={<Icon name="store" />} title={t("lojaOnline")} detail={estado}
 *          onPress={abrir} chevron />
 *     <Row title={produto.name}
 *          trailing={<Switch checked={on} label={nome} onChange={salvar} />} />
 *   </ListGroup>
 *
 * - Com `onPress` a linha inteira e o alvo (um <button>); entao o `trailing`
 *   NAO pode ser interativo (botao dentro de botao). Com `Switch` ou `Button`
 *   no `trailing`, a linha fica sem `onPress`.
 * - Titulo e detalhe quebram em linha (nunca reticencias).
 * - `as="div"`: linha solta, fora de um `ListGroup`.
 */
import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { cx } from "./layers";
import { Pressable } from "./Pressable";

export type RowProps = {
  title: ReactNode;
  detail?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** Seta a direita (abre algo). So com `onPress`. */
  chevron?: boolean;
  tone?: "default" | "warn" | "alert" | "muted";
  disabled?: boolean;
  busy?: boolean;
  as?: "li" | "div";
  className?: string;
};

export function Row({
  title,
  detail,
  leading,
  trailing,
  onPress,
  chevron = false,
  tone = "default",
  disabled,
  busy,
  as = "li",
  className,
}: RowProps) {
  const content = (
    <>
      {leading ? <span className="dn-row__lead">{leading}</span> : null}
      <span className="dn-row__text">
        <span className="dn-row__title">{title}</span>
        {detail ? <span className="dn-row__detail">{detail}</span> : null}
      </span>
      {trailing ? <span className="dn-row__trail">{trailing}</span> : null}
      {onPress && chevron ? <Icon name="forward" className="dn-row__chev" /> : null}
    </>
  );
  const Wrapper = as;
  return (
    <Wrapper className={cx("dn-row", `dn-row--${tone}`, detail ? "dn-row--two" : null, className)}>
      {onPress ? (
        <Pressable className="dn-row__hit" onPress={() => onPress()} disabled={disabled} busy={busy}>
          {content}
        </Pressable>
      ) : (
        <div className="dn-row__hit">{content}</div>
      )}
    </Wrapper>
  );
}

export type ListGroupProps = {
  title?: ReactNode;
  /** Frase curta abaixo das linhas. */
  note?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function ListGroup({ title, note, children, className }: ListGroupProps) {
  return (
    <section className={cx("dn-list", className)}>
      {title ? <h2 className="dn-list__title">{title}</h2> : null}
      <ul className="dn-list__rows" role="list">
        {children}
      </ul>
      {note ? <p className="dn-list__note">{note}</p> : null}
    </section>
  );
}
