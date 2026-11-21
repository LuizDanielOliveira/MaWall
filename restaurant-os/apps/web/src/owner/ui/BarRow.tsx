/**
 * LINHA COM BARRA (o `.srow` do prototipo) e a LISTA delas, com linhas iguais.
 *
 *   <BarList equal="onde-canal" label={t("owner.today.where.title")}>
 *     <BarRow name="iFood" value="R$ 1.240,50" share="45%" bar={100} />
 *     <BarRow name="99Food" empty emptyText="Sem venda hoje" bar={0} />
 *     <BarRow lead={<BrandMark ... />} name="Caseritta" value=... sub="50 pedidos" bar={62} />
 *   </BarList>
 *
 * - `bar` e a largura da barra de 0 a 100 (relativa a MAIOR linha); anda com
 *   transicao, nunca pisca.
 * - Todas as linhas da lista tem a MESMA altura: a lista e uma grade com
 *   linhas `1fr`, entao um nome que quebra em duas linhas estica todas juntas.
 * - `index` escalona a entrada (`--ow-i`), como o resto do app.
 */
import type { CSSProperties, ReactNode } from "react";

export function BarList({
  equal,
  label,
  children,
  className,
}: {
  /** Nome do grupo para a sonda de irmaos iguais. */
  equal: string;
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={className ? `ow-card ow-bars ${className}` : "ow-card ow-bars"}
      role="list"
      aria-label={label}
      data-ow-equal={equal}
    >
      {children}
    </div>
  );
}

export function BarRow({
  name,
  lead,
  value,
  share,
  sub,
  bar,
  empty = false,
  emptyText,
  index = 0,
}: {
  name: ReactNode;
  lead?: ReactNode;
  value?: ReactNode;
  share?: ReactNode;
  sub?: ReactNode;
  bar: number;
  empty?: boolean;
  emptyText?: ReactNode;
  index?: number;
}) {
  const style = {
    "--ow-i": index,
    "--ow-bar": `${Math.max(0, Math.min(100, bar))}%`,
  } as CSSProperties;
  return (
    <div className={empty ? "ow-bar-row ow-bar-row--empty" : "ow-bar-row"} role="listitem" style={style}>
      <span className="ow-bar-row__name">
        {lead}
        <span>{name}</span>
      </span>
      <span className="ow-bar-row__value">
        {empty ? (
          <em>{emptyText}</em>
        ) : (
          <>
            {value}
            {share !== undefined ? <em>{share}</em> : null}
          </>
        )}
      </span>
      <span className="ow-bar-row__track" aria-hidden="true">
        <i />
      </span>
      {sub !== undefined ? <span className="ow-bar-row__sub">{sub}</span> : null}
    </div>
  );
}
