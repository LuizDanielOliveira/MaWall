import type { Order } from "../../lib/api";
import { addCartLine, type DirectCartLine } from "./direct-cart.js";
import { isMarketplaceOrigin } from "../../lib/channel-origin.js";

/**
 * EDITAR E CANCELAR O PEDIDO JA FEITO — o espelho da regra do servidor
 * (`services/api/src/orders/order-amend.service.ts#assertEditable`).
 *
 * A tela so oferece o botao quando o servidor aceitaria: pedido sem mesa, que
 * nao e do iFood, ainda nao entregue nem cancelado, conta sem pagamento e
 * corrida que nao saiu. O servidor confere de novo, com as travas; isto e so
 * para nao mostrar um botao que sempre falha.
 */
const EDITABLE_STATUSES = new Set([
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
]);
const EDITABLE_BILL_STATUSES = new Set(["OPEN", "PAYMENT_REQUESTED"]);
const EDITABLE_DELIVERY_STATUSES = new Set(["PENDING", "ASSIGNED"]);
// Cancelar aceita tambem a corrida JA cancelada pela Central de Rotas: sem
// isto o pedido ficava em preparo com a conta aberta e sem botao nenhum.
const CANCELLABLE_DELIVERY_STATUSES = new Set([
  ...EDITABLE_DELIVERY_STATUSES,
  "CANCELLED",
]);

function orderAccepts(
  order: Order | null | undefined,
  deliveryStatuses: ReadonlySet<string>,
): boolean {
  if (!order) return false;
  if (isMarketplaceOrigin(order.origin)) return false;
  if (order.tableSessionId || order.channel === "DINE_IN") return false;
  if (!EDITABLE_STATUSES.has(order.status)) return false;
  const bill = order.bill;
  if (!bill || !EDITABLE_BILL_STATUSES.has(bill.status)) return false;
  if ((bill.paidCents ?? 0) > 0) return false;
  const delivery = order.delivery;
  if (delivery && !deliveryStatuses.has(delivery.status)) return false;
  return true;
}

export function orderIsEditable(order: Order | null | undefined): boolean {
  return orderAccepts(order, EDITABLE_DELIVERY_STATUSES);
}

export function orderIsCancellable(order: Order | null | undefined): boolean {
  return orderAccepts(order, CANCELLABLE_DELIVERY_STATUSES);
}

/**
 * A sacola de partida do editar: os itens ATIVOS do pedido, cada um com as
 * escolhas que o cliente fez. A assinatura da linha e a mesma da venda nova
 * (`selectionSignature`), e e ela que o servidor compara para saber o que
 * ficou, o que saiu e o que entrou.
 */
export function cartFromOrder(
  order: Order | null | undefined,
): DirectCartLine[] {
  let lines: DirectCartLine[] = [];
  for (const item of order?.items ?? []) {
    if (item.status === "CANCELLED") continue;
    const modifiers = (item.modifiers ?? []).flatMap((modifier) =>
      modifier.modifierId
        ? [{ modifierId: modifier.modifierId, quantity: modifier.quantity }]
        : [],
    );
    const summary = (item.modifiers ?? [])
      .map((modifier) =>
        modifier.quantity > 1
          ? `${modifier.quantity}x ${modifier.nameSnapshot}`
          : modifier.nameSnapshot,
      )
      .join(" · ");
    lines = addCartLine(lines, {
      productId: item.productId,
      name: item.product?.name ?? "",
      unitPriceCents: item.unitPriceCents,
      quantity: item.quantity,
      modifiers,
      modifierSummary: summary,
    });
  }
  return lines;
}

/**
 * A sugestao de cliente so busca quando o termo ajuda: 2 letras do nome, ou 4
 * digitos do telefone (menos que isso casa meia agenda).
 */
export function suggestionTermIsUseful(term: string): boolean {
  const trimmed = term.trim();
  if (/^[+\d\s().-]+$/.test(trimmed))
    return trimmed.replace(/\D/g, "").length >= 4;
  return trimmed.length >= 2;
}
