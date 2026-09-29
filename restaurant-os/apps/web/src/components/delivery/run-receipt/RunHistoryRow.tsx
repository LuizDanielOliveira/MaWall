import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../../ui/formatters";
import type { RunHistoryRowModel } from "./run-receipt-model";
import { receiptText, receiptValueText } from "./run-receipt-text";

/**
 * UMA CORRIDA EM UMA LINHA — o mesmo desenho no historico da doca e nos
 * paineis do caixa: codigo, entregador, saida, estado do acerto (com o motivo
 * da pendencia) e os numeros da revisao cabeca, pelas regras de texto do
 * recibo (`historyRowOf`).
 */
export function RunHistoryRowBody({ row }: { row: RunHistoryRowModel }) {
  const { t } = useTranslation();
  return (
    <>
      <span className="rr-line-top">
        <b>{receiptText(t, row.title)}</b>
        <span>{row.courierName}</span>
        <time dateTime={row.dispatchedAt}>
          {t("runReceipt.history.dispatched", {
            time: formatDateTime(row.dispatchedAt),
          })}
        </time>
      </span>
      <span className="rr-line-state" data-tone={row.tone}>
        {receiptText(t, row.stateText)}
        {row.reason && <small>{receiptText(t, row.reason)}</small>}
      </span>
      <span className="rr-line-facts">
        {row.facts.map((fact) => (
          <span key={fact.id} data-fact={fact.id} data-tone={fact.tone ?? undefined}>
            {receiptText(t, fact.label)}{" "}
            <b>{receiptValueText(t, fact.value)}</b>
          </span>
        ))}
        {row.badges.map((badge, index) => (
          <em key={index}>{receiptText(t, badge)}</em>
        ))}
      </span>
    </>
  );
}

export function RunHistoryRow({
  row,
  selected,
  onOpen,
}: {
  row: RunHistoryRowModel;
  selected: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="rr-line rr-line-button"
      data-history-run={row.runId}
      aria-current={selected ? "true" : undefined}
      onClick={onOpen}
    >
      <RunHistoryRowBody row={row} />
    </button>
  );
}
