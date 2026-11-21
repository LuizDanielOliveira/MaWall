/**
 * NUMEROS LADO A LADO, em celulas IGUAIS (largura e altura).
 *
 *   <StatRow
 *     label={t("owner.today.stats.label")}
 *     items={[
 *       { key: "orders", label: "Pedidos", value: <Odometer value="86" /> },
 *       { key: "ticket", label: t("owner.today.stats.ticket"), value: <Money cents={5654} /> },
 *     ]}
 *   />
 *
 * Quantas celulas vierem, tantas colunas iguais (uma permissao a menos tira a
 * celula e as outras seguem iguais entre si). Leitura que falhou: passe
 * `onRetry` e a celula vira o botao "Tentar de novo". O valor nao quebra; o rotulo
 * quebra em duas linhas se precisar, e a linha inteira acompanha.
 */
import type { CSSProperties, ReactNode } from "react";
import { OwnerIcon } from "./Icon";

export type StatItem = {
  key: string;
  label: ReactNode;
  value: ReactNode;
  /** Valor sem dado (erro, sem pedido): texto apagado, mesmo tamanho. */
  muted?: boolean;
  /**
   * Leitura falhou: a celula INTEIRA vira o botao de tentar de novo (a celula
   * tem mais de 48 px; um botao com texto nao caberia na largura de um terco).
   * `retryLabel` e o nome falado ("Em andamento. Tentar de novo").
   */
  onRetry?: () => void;
  retryLabel?: string;
};

export function StatRow({
  label,
  items,
  className,
}: {
  label: string;
  items: readonly StatItem[];
  className?: string;
}) {
  if (items.length === 0) return null;
  const style = { "--ow-cols": items.length } as CSSProperties;
  return (
    <section
      className={className ? `ow-card ow-stats ${className}` : "ow-card ow-stats"}
      aria-label={label}
      style={style}
      data-ow-equal="stats"
      data-ow-equal-width=""
    >
      {items.map((item) =>
        item.onRetry ? (
          <button
            key={item.key}
            type="button"
            className="ow-stat ow-stat--muted ow-stat--retry"
            aria-label={item.retryLabel}
            onClick={item.onRetry}
          >
            <span className="ow-stat__label">{item.label}</span>
            <b className="ow-stat__value">
              <OwnerIcon name="retry" />
              <span aria-hidden="true">—</span>
            </b>
          </button>
        ) : (
          <div key={item.key} className={item.muted ? "ow-stat ow-stat--muted" : "ow-stat"}>
            <span className="ow-stat__label">{item.label}</span>
            <b className="ow-stat__value">{item.value}</b>
          </div>
        ),
      )}
    </section>
  );
}
