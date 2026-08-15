/**
 * O TOTAL DE UM PEDIDO — e de quem e a autoridade sobre ele.
 *
 * DEFEITO QUE ESTE MODULO EXISTE PARA FECHAR: a tela lia `Order.totalCents` e
 * mostrava R$ 0,00 em TODO pedido de mesa. A coluna e `Int @default(0)` e
 * NINGUEM a escreve no fluxo dine-in — `OrdersService.create/addItem/send` e o
 * `kitchen.service` so mexem em status; a autoridade de dinheiro da mesa e a
 * Bill, recalculada a cada mudanca. Como `typeof 0 === "number"`, o
 * curto-circuito devolvia 0 e a soma dos itens (que estava logo abaixo) era
 * codigo morto. O operador conferia a venda pelo numero errado.
 *
 * A regra, por canal, e a mesma do servidor:
 *
 * - DINE_IN: a linha do pedido e a verdade. Soma os itens (o cancelado sai, e
 *   `unitPriceCents` ja inclui os complementos escolhidos). Sem a lista de
 *   itens no payload, a resposta e "nao sei" — nunca zero.
 * - Balcao, retirada e entrega: o pedido nasce em `DirectOrderService`, que
 *   GRAVA `totalCents` com taxa e desconto ja aplicados. Somar itens ali
 *   esconderia a taxa de entrega e o cupom.
 *
 * O terceiro estado (`unknown`) e o ponto do contrato: quem chama precisa
 * mostrar ausencia, e nao um zero inventado.
 */

const DINE_IN = "DINE_IN";

/** Preco da linha: unitario (ja com complementos) vezes quantidade. */
export function orderItemTotalCents(item) {
  return item.unitPriceCents * item.quantity;
}

function sumItems(items) {
  return items
    .filter((item) => item.status !== "CANCELLED")
    .reduce((total, item) => total + orderItemTotalCents(item), 0);
}

/**
 * Devolve `{ cents, source }`. `cents` e `null` somente quando nao ha como
 * saber — e ai `source` e `"unknown"`.
 */
export function resolveOrderTotal(order) {
  const items = Array.isArray(order?.items) ? order.items : null;
  const serverCents =
    typeof order?.totalCents === "number" ? order.totalCents : null;

  if (order?.channel === DINE_IN) {
    if (!items) return { cents: null, source: "unknown" };
    return { cents: sumItems(items), source: "items" };
  }

  if (serverCents !== null) return { cents: serverCents, source: "server" };
  if (items) return { cents: sumItems(items), source: "items" };
  return { cents: null, source: "unknown" };
}
