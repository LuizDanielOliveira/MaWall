import type { Order, OrderItem } from "../../lib/api";

/**
 * De onde veio o numero:
 * - `server`: `Order.totalCents`, mantido pelo servidor (balcao/retirada/entrega,
 *   ja com taxa e desconto);
 * - `items`: soma das linhas nao canceladas (mesa, onde a coluna nunca e escrita);
 * - `unknown`: o payload nao permite saber. A tela mostra ausencia, nunca zero.
 */
export type OrderTotalSource = "server" | "items" | "unknown";

export type OrderTotal = {
  cents: number | null;
  source: OrderTotalSource;
};

export function orderItemTotalCents(item: OrderItem): number;

export function resolveOrderTotal(order: Order): OrderTotal;
