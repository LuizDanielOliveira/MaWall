import {
  AlertTriangle,
  Archive,
  CircleCheck,
  CircleDollarSign,
  Clock3,
  ReceiptText,
  Undo2,
} from "lucide-react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { describeWaited } from "../../lib/waited.ts";
import { emberPointerDown } from "../../ui/press-ember";
import type { BillQueueEntry, BillReason } from "./bill-queue";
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
 *
 * COR QUE SIGNIFICA (17/09/2026). A linha e a mesma de Mesas
 * (`TablesSection.tsx`): o motivo sai como `data-reason`, a folha escolhe UM
 * tom por motivo e o tom se propaga — borda esquerda, numero da conta, selo,
 * espera e valor na faixa quente, e a chamada de acao. O TSX so emite os
 * atributos; nenhuma cor mora aqui.
 */
const REASON_ICON: Record<BillReason, typeof Clock3> = {
  overpaid: Undo2,
  requested: ReceiptText,
  partial: CircleDollarSign,
  forgotten: AlertTriangle,
  closing: CircleCheck,
  open: Clock3,
  settled: Archive,
};

/**
 * A chamada de acao da linha e UMA palavra por motivo. Ela nao e um segundo
 * botao — a linha inteira e o controle, e a palavra diz o que abrir a conta
 * vai permitir fazer. Um botao dentro de outro botao seria HTML invalido e um
 * segundo alvo para o dedo errar.
 */
const REASON_ACTION: Record<BillReason, string> = {
  overpaid: "billing.queue.action.refund",
  requested: "billing.queue.action.receive",
  partial: "billing.queue.action.receive",
  forgotten: "billing.queue.action.resolve",
  closing: "billing.queue.action.close",
  open: "billing.queue.action.view",
  settled: "billing.queue.action.view",
};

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
  const { bill, reason, band, waitedMinutes, remainingCents, overpaidCents } =
    entry;
  const ReasonIcon = REASON_ICON[reason];
  const parts = describeWaited(waitedMinutes);
  const waited = t(`billing.queue.waited.${parts.unit}`, parts);
  const money = overpaidCents > 0 ? overpaidCents : remainingCents;

  return (
    <li
      className="bil-row"
      /*
       * A identidade que o navegador usa para saber que ESTA linha e a mesma
       * antes e depois da troca de filtro — e por isso desliza ate a posicao
       * nova em vez de sumir e reaparecer. `view-transition-name` nao aceita
       * valor comecando por digito, entao o id vai prefixado.
       */
      style={{ "--bil-vt": `conta-${bill.id}` } as CSSProperties}
      data-reason={reason}
      data-band={band}
      data-late={entry.late ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
    >
      <button
        type="button"
        className="bil-row-btn press-ember"
        aria-pressed={selected}
        onPointerDown={emberPointerDown}
        onClick={onSelect}
      >
        {/*
         * O numero da conta NAO e decoracao: e a identidade da linha, e fica
         * legivel para o leitor de tela, que anuncia "9370A7, Balcao, conta
         * pedida ha 20 min" — na mesma ordem em que o olho le.
         */}
        <span className="bil-num">{shortBillId(bill.id)}</span>

        <span className="bil-what">
          <strong>{getBillTableLabel(t, bill)}</strong>
          <small>
            <span className="bil-pill">
              <ReasonIcon size={12} aria-hidden="true" />
              {t(`billing.queue.reason.${reason}`)}
            </span>
          </small>
        </span>

        <span className="bil-wait" data-late={entry.late ? "true" : undefined}>
          {parts.unit === "now" ? "—" : waited}
        </span>

        <span className="bil-money">
          <strong>{formatMoney(money)}</strong>
          <span>
            {overpaidCents > 0
              ? t("billing.queue.toRefund")
              : t("billing.queue.ofTotal", {
                  total: formatMoney(bill.totalCents),
                })}
          </span>
        </span>

        <span className="bil-act is-primary">{t(REASON_ACTION[reason])}</span>
      </button>
    </li>
  );
}
