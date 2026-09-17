import { useTranslation } from "react-i18next";
import { describeWaited } from "../../lib/waited.ts";
import type { BillQueueEntry } from "./bill-queue";
import { formatMoney, getBillTableLabel, shortBillId } from "./billing.utils";

/**
 * A LINHA DA FILA: QUEM, POR QUE, HA QUANTO TEMPO, E QUANTO FALTA.
 *
 * O cartao antigo mostrava total, pago e restante lado a lado, com a mesma
 * tipografia — tres numeros disputando a leitura quando so um deles responde a
 * pergunta da tela. E media o tempo sempre desde a ABERTURA da conta, entao
 * quem tinha acabado de pedir a maquininha aparecia esperando "ha 3h".
 *
 * Agora o tempo e o do MOTIVO (`waitedSince`, em `bill-queue.ts`) e o numero
 * grande e o que falta entrar. O total continua visivel, pequeno, porque o
 * operador precisa dele para conferir com o cliente.
 */
export function BillCard({
  entry,
  selected,
  onSelect,
}: {
  entry: BillQueueEntry;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const { bill, reason, waitedMinutes, remainingCents, overpaidCents } = entry;
  const parts = describeWaited(waitedMinutes);
  const waited = t(`billing.queue.waited.${parts.unit}`, parts);
  const money = overpaidCents > 0 ? overpaidCents : remainingCents;

  return (
    <li>
      <button
        type="button"
        className={[
          "bil-row",
          "press-ember",
          selected ? "is-selected" : "",
          entry.late ? "is-late" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-reason={reason}
        data-band={entry.band}
        aria-pressed={selected}
        onClick={onSelect}
      >
        <span className="bil-row-title">
          <strong>{getBillTableLabel(t, bill)}</strong>
          <span>
            {t("billing.common.billNumber", { id: shortBillId(bill.id) })}
          </span>
        </span>

        <span className="bil-row-why">
          {t(`billing.queue.reason.${reason}`)}
          {parts.unit === "now" ? "" : ` · ${waited}`}
        </span>

        <span className="bil-row-money">
          <strong>{formatMoney(money)}</strong>
          <span>
            {overpaidCents > 0
              ? t("billing.queue.toRefund")
              : t("billing.queue.ofTotal", {
                  total: formatMoney(bill.totalCents),
                })}
          </span>
        </span>
      </button>
    </li>
  );
}
