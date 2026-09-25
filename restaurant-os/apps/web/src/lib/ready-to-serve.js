/**
 * PRATO PRONTO ESPERANDO O GARCOM — a regra escrita uma vez.
 *
 * POR QUE ISTO EXISTE. Ate 24/09/2026 tres telas decidiam "pronto" cada uma
 * do seu jeito, e a mesma mesa aparecia com duas cores:
 *
 *  - o mapa e a maquete (`salon-telemetry.ts`) so aceitavam o PEDIDO inteiro
 *    em `READY`: um pedido `PARTIALLY_READY` com um prato no passe ficava
 *    azul, "em producao";
 *  - a fila de Mesas (`table-urgency.ts`) aceitava um TICKET `READY`;
 *  - o garcom (`waiter-data.ts`) aceitava ticket OU item `READY`, e so sem
 *    detalhe nenhum caia no status agregado do pedido.
 *
 * A regra que fica e a do garcom, que era a unica que olhava o que existe de
 * fato no passe:
 *
 *  1. pedido cancelado nunca tem nada para servir;
 *  2. basta um item ou um ticket em `READY` — o detalhe manda;
 *  3. sem item e sem ticket nenhum (payload antigo, compacto), o status do
 *     pedido e a unica noticia: `READY` ou `PARTIALLY_READY` contam.
 *
 * O item 3 NAO vale quando ha detalhe: um pedido `READY` com todos os tickets
 * ja `DELIVERED` e um agregado atrasado, nao um prato esperando — e o mapa
 * antigo o pintava de pronto.
 *
 * Quem escolhe a SESSAO e cada tela; aqui so se decide, dados os pedidos, se
 * ha prato para servir. `tableHasReadyToServe` usa a sessao ABERTA, que e o
 * que a lista de mesas da API traz (`where: OPEN, take: 1`).
 */

/** O pedido tem prato pronto esperando entrega? */
export function orderHasReadyToServe(order) {
  if (!order || order.status === "CANCELLED") return false;
  const items = order.items ?? [];
  const tickets = order.kitchenTickets ?? [];
  if (
    items.some((item) => item.status === "READY") ||
    tickets.some((ticket) => ticket.status === "READY")
  ) {
    return true;
  }
  return (
    items.length === 0 &&
    tickets.length === 0 &&
    (order.status === "READY" || order.status === "PARTIALLY_READY")
  );
}

/** Algum destes pedidos tem prato pronto esperando entrega? */
export function ordersHaveReadyToServe(orders) {
  return (orders ?? []).some(orderHasReadyToServe);
}

/** A mesa tem prato pronto esperando entrega, na sessao aberta? */
export function tableHasReadyToServe(table) {
  const session = (table?.sessions ?? []).find(
    (candidate) => candidate.status === "OPEN",
  );
  return ordersHaveReadyToServe(session?.orders);
}
