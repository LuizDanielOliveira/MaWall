import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../../ui/press-ember";
import { describeBillBadge } from "./bill-badge";
import type { BillQueueEntry } from "./bill-queue";
import { formatMoney, getBillTableLabel, shortBillId } from "./billing.utils";

/**
 * O TIQUETE (17/09/2026): quem, em que estado, e quanto falta.
 *
 * 72 px, coluna de estado de 4 px a esquerda. O nome em display de 18 px com
 * o codigo em mono ao lado; embaixo, o selo "estado · detalhe real"; a
 * direita, o valor que FALTA em mono de 22 px no tom e "de R$ total" em 11 px.
 * Nao ha palavra de acao: a linha inteira e o controle, e o recibo diz o que
 * fazer.
 *
 * COR QUE SIGNIFICA. O motivo sai como `data-reason`, a folha escolhe UM tom
 * por motivo (`--bil-tone`) e o tom se propaga — coluna, selo, valor, e no
 * recibo a barra e o botao. O TSX so emite os atributos; nenhuma cor mora
 * aqui. O vermelho da marca aparece so no anel de selecao.
 */
export function BillCard({
  entry,
  selected,
  compact = false,
  cascadeIndex,
  onSelect,
}: {
  entry: BillQueueEntry;
  selected: boolean;
  /** O atalho do recibo vazio: o mesmo tiquete, em 56 px. */
  compact?: boolean;
  /**
   * A posicao na cascata da fila (indice GLOBAL da pagina, BillsList.tsx):
   * vira `--ros-cascade-i` e o primeiro so pousa. Os atalhos do recibo vazio
   * nao cascateiam e nao passam nada.
   */
  cascadeIndex?: number;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const { bill, reason, remainingCents, overpaidCents } = entry;
  const badge = describeBillBadge(t, entry);
  /*
   * A segunda linha do nome: para a mesa, o codigo da conta; para a venda
   * direta, o nome do cliente quando o pedido o traz (o codigo ja esta no
   * proprio nome, "Balcao B-3312").
   */
  const secondary = bill.tableSessionId
    ? `#${shortBillId(bill.id)}`
    : (bill.order?.customerName ?? `#${shortBillId(bill.id)}`);
  /*
   * O VALOR QUE FALTA — e o que ele e. Pago a mais mostra o excesso, "a
   * devolver"; o resto mostra o que falta, "de R$ total". A conta ENCERRADA
   * nao tem "falta" nem "tudo entrou": a fechada mostra o total, "recebida";
   * a cancelada mostra o total, "cancelada" — nada faltava nem entrou nela.
   */
  const settled = reason === "settled";
  const money =
    overpaidCents > 0 && !settled
      ? overpaidCents
      : remainingCents > 0 && !settled
        ? remainingCents
        : bill.totalCents;
  const moneyNote = settled
    ? t(
        bill.status === "CANCELLED"
          ? "billing.queue.settledCancelled"
          : "billing.queue.settledClosed",
      )
    : overpaidCents > 0
      ? t("billing.queue.toRefund")
      : remainingCents > 0
        ? t("billing.queue.ofTotal", { total: formatMoney(bill.totalCents) })
        : t("billing.queue.paidInFull");

  return (
    <li
      className={compact ? "bil-row is-compact" : "bil-row"}
      /*
       * A identidade que o navegador usa para saber que ESTE tiquete e o
       * mesmo antes e depois da troca de filtro — e por isso desliza ate a
       * posicao nova em vez de sumir e reaparecer. `view-transition-name`
       * nao aceita valor comecando por digito, entao o id vai prefixado.
       */
      style={
        {
          "--bil-vt": `conta-${bill.id}`,
          ...(cascadeIndex !== undefined
            ? { "--ros-cascade-i": cascadeIndex }
            : {}),
        } as CSSProperties
      }
      data-reason={reason}
      data-selected={selected ? "true" : undefined}
      data-cascade={cascadeIndex === 0 ? "lead" : undefined}
    >
      <button
        type="button"
        className="bil-row-btn press-ember"
        aria-pressed={selected}
        onPointerDown={emberPointerDown}
        onClick={onSelect}
      >
        <span className="bil-what">
          <strong className="bil-name">
            {getBillTableLabel(t, bill)}
            <span className="bil-num">{secondary}</span>
          </strong>
          <span className="bil-pill">
            <i aria-hidden="true" />
            {badge.label}
            {badge.details.map((detail) => (
              <span
                key={detail}
                className="bil-wait"
                data-late={
                  detail === badge.waited && entry.late ? "true" : undefined
                }
              >
                {detail}
              </span>
            ))}
          </span>
        </span>

        <span className="bil-money">
          <strong>{formatMoney(money)}</strong>
          <span>{moneyNote}</span>
        </span>
      </button>
    </li>
  );
}
