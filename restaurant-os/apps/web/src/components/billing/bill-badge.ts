import { describeWaited } from "../../lib/waited.ts";
import type { BillQueueEntry } from "./bill-queue";
import { formatBillTime, formatMoney, type Translator } from "./billing.utils";

/*
 * O SELO DA CONTA: "estado · detalhe real" (17/09/2026).
 *
 * O tiquete e o recibo mostram o MESMO selo, e por isso a frase nasce num
 * modulo so: "Parcial · falta R$ 32,00", "Conta pedida · 20 min",
 * "Aberta · 41 min · 6 pessoas", "Esquecida · 4 dias". Cada pedaco vem de um
 * dado que o servidor da — o que ele nao da, nao entra:
 *
 *   - o tempo e o do MOTIVO (`waitedMinutes`, bill-queue.ts), nunca a idade
 *     da conta;
 *   - "N pessoas" e `session.partySize`, e so aparece quando existe;
 *   - "falta R$ X" e `remainingCents`; "devolver R$ X" e `overpaidCents`;
 *   - a conta encerrada mostra a hora do fechamento (`closedAt`) se houver.
 */
export type BillBadge = {
  readonly label: string;
  /** Os pedacos depois do estado, ja em palavras. Vazio = so o estado. */
  readonly details: readonly string[];
  /** O pedaco que e TEMPO, para a folha pintar o atraso; `null` se nao ha. */
  readonly waited: string | null;
};

export function describeBillBadge(
  t: Translator,
  entry: BillQueueEntry,
): BillBadge {
  const { bill, reason } = entry;
  const label = t(`billing.queue.reason.${reason}`);
  const parts = describeWaited(entry.waitedMinutes);
  const waited =
    parts.unit === "now"
      ? null
      : t(`billing.queue.waited.${parts.unit}`, parts);
  const covers = bill.session?.partySize ?? 0;

  if (reason === "overpaid") {
    return {
      label,
      details: [
        t("billing.queue.toRefundAmount", {
          amount: formatMoney(entry.overpaidCents),
        }),
      ],
      waited: null,
    };
  }
  if (reason === "partial") {
    return {
      label,
      details: [
        t("billing.queue.stillDue", {
          amount: formatMoney(entry.remainingCents),
        }),
      ],
      waited: null,
    };
  }
  if (reason === "settled") {
    const closedAt = bill.closedAt ? formatBillTime(bill.closedAt) : null;
    return { label, details: closedAt ? [closedAt] : [], waited: null };
  }
  const details: string[] = [];
  if (waited) details.push(waited);
  if (reason === "open" && covers > 0) {
    details.push(t("billing.queue.people", { count: covers }));
  }
  return { label, details, waited };
}
