import { MAIN_STORE_ID } from "./brand-lens";

type InBrand = { brandId?: string | null };

/**
 * O QUE AS OUTRAS MARCAS TEM DE URGENTE (04/11/2026).
 *
 * Dentro de uma marca, a lista de Pedidos mostra so ela. Mas o iFood cancela em
 * 8 minutos, de qualquer marca, e a cozinha e uma so: quem esta olhando uma loja
 * nao pode perder o pedido da outra. As listas ja vem em ordem de prazo.
 */
export function brandElsewhere<Order extends InBrand, Dispute extends InBrand>({
  activeBrandId,
  orders,
  disputes,
}: {
  activeBrandId: string | null;
  orders: readonly Order[];
  disputes: readonly Dispute[];
}) {
  if (!activeBrandId) return null;
  const isOther = (row: InBrand) =>
    (row.brandId ?? MAIN_STORE_ID) !== activeBrandId;
  const otherOrders = orders.filter(isOther);
  const otherDisputes = disputes.filter(isOther);
  if (otherOrders.length === 0 && otherDisputes.length === 0) return null;
  return {
    order: otherOrders[0] ?? null,
    orderCount: otherOrders.length,
    dispute: otherDisputes[0] ?? null,
    disputeCount: otherDisputes.length,
  };
}

/** Quanto falta, ja na unidade em que a faixa fala. */
export function remainingTime(deadlineMs: number | null, nowMs: number) {
  if (deadlineMs === null) return null;
  const leftMs = deadlineMs - nowMs;
  if (leftMs <= 0) return { unit: "late" as const, value: 0 };
  // Arredonda para cima: "faltam 0 min" nao existe, e faltando 61 s ainda sao 2 min.
  if (leftMs >= 60_000)
    return { unit: "minutes" as const, value: Math.ceil(leftMs / 60_000) };
  return { unit: "seconds" as const, value: Math.ceil(leftMs / 1_000) };
}
