import type { DeliveryDto } from "../../lib/api";

/*
 * O MOTIVO CURTO DA FILA DE SAIDAS (27/09/2026) — U04.
 *
 * Cada pedido da fila diz, quando o SERVIDOR sabe, o que o segura ou o libera:
 * a cozinha ("Pronto para sair", "Na cozinha") e a reserva ("Agendado 19:30").
 * Tres regras, e nenhuma e opcional:
 *
 *  - NUNCA "PRONTO" POR AUSENCIA. Servidor antigo (sem os campos), `null` ou
 *    um valor que esta versao nao conhece nao viram motivo nenhum.
 *  - HORA ILEGIVEL NAO ENTRA. Um carimbo que nao vira data some da frase —
 *    nunca derruba a linha (o `RangeError` do quadro da cozinha, R2-A1).
 *  - AGENDADO E SO O FUTURO. Uma reserva cuja hora ja passou nao segura mais
 *    nada; o motivo some com ela.
 *
 * A cozinha e a reserva sao fatos independentes: um pedido agendado pode ja
 * estar na cozinha, e os dois aparecem. Presenca do motoboy NAO mora aqui —
 * "pronto para sair" e da comanda, nunca de quem vai leva-la.
 */

export type QueueReason =
  | { kind: "ready"; at: string | null }
  | { kind: "inKitchen" }
  | { kind: "scheduled"; at: string };

const legible = (value: string | null | undefined): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

export function queueReasons(
  delivery: Pick<
    DeliveryDto,
    "kitchenState" | "kitchenReadyAt" | "scheduledFor"
  >,
  nowMs: number,
): QueueReason[] {
  const reasons: QueueReason[] = [];
  if (delivery.kitchenState === "READY") {
    reasons.push({
      kind: "ready",
      at: legible(delivery.kitchenReadyAt) ? delivery.kitchenReadyAt : null,
    });
  } else if (delivery.kitchenState === "IN_KITCHEN") {
    reasons.push({ kind: "inKitchen" });
  }
  const scheduledFor = delivery.scheduledFor;
  if (legible(scheduledFor) && Date.parse(scheduledFor) > nowMs) {
    reasons.push({ kind: "scheduled", at: scheduledFor });
  }
  return reasons;
}
