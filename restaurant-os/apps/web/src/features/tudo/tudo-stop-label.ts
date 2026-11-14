import type { CourierStop } from "./tudo-model";
import { money } from "./tudo-view";

/**
 * O que a parada do motoboy diz do dinheiro (bloco dos motoboys da Tela de
 * Tudo). Fora do `TudoSide.tsx` para ser testada sozinha: arquivo de
 * componente so exporta componente.
 *
 * O dinheiro do link vem do cartao do pedido, a mesma regra de Prontos
 * (14/11/2026): pago no link com a conta ainda sem o registro nao e "cobrar"
 * -- a entrega nasce "PENDING" e a conta ainda deve --, e o Pix sem o
 * dinheiro nao e "pago" nem "cobrar".
 */
export function stopLabel(
  stop: CourierStop,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  const delivery = stop.delivery;
  if (stop.done) {
    return delivery.paymentMethod === "CASH" && delivery.amountReceivedCents
      ? t("tudo.couriers.stopDeliveredCash", { amount: money(delivery.amountReceivedCents) })
      : t("tudo.couriers.stopDelivered");
  }
  const due = delivery.bill?.remainingCents ?? delivery.totalCents;
  if (stop.card?.payPending) return t("tudo.couriers.stopPending", { amount: money(due) });
  return delivery.paymentStatus === "PREPAID" || due <= 0 || stop.card?.prepaid
    ? t("tudo.couriers.stopPaid", { amount: money(delivery.totalCents) })
    : t("tudo.couriers.stopCharge", { amount: money(due) });
}
