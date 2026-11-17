/**
 * Catálogo tipado dos eventos do agregado Order (aggregateType = "Order").
 *
 * Estes são a VERDADE do ciclo de vida do pedido no spine event-sourced. Os
 * strings de eventType reaproveitam o vocabulário já emitido em
 * orders.service (order.created/sent/cancelled, order.item.*), para que o
 * EventStoreEntry e os TableSessionEvent contem a mesma história.
 *
 * Regra: payload precisa carregar verdade SUFICIENTE para reconstruir o read
 * model só a partir do evento (sem reler tabelas mutáveis). Por isso item.added
 * carrega quantidade/preço, e sent carrega o status resultante.
 */
import type { ReadyHow } from '../kitchen/ready-clock';

export const ORDER_AGGREGATE_TYPE = 'Order';

export const OrderEventType = {
  Created: 'order.created',
  ItemAdded: 'order.item.added',
  ItemUpdated: 'order.item.updated',
  ItemCancelled: 'order.item.cancelled',
  // Transições de item pós-envio (cozinha/bar), em lote por ticket.
  ItemReady: 'order.item.ready',
  ItemDelivered: 'order.item.delivered',
  Sent: 'order.sent',
  // Lifecycle pós-envio: status progride na cozinha/bar (IN_PREPARATION,
  // PARTIALLY_READY, READY, DELIVERED) e no caixa (PAID). Dono do update é
  // quem muda o Order.status (KitchenService.recalculateOrderStatus, bills).
  StatusChanged: 'order.status.changed',
  Cancelled: 'order.cancelled',
} as const;

export type OrderEventType =
  (typeof OrderEventType)[keyof typeof OrderEventType];

export interface OrderCreatedPayload {
  orderId: string;
  tableSessionId: string | null;
  channel?: string;
  status: string;
}

export interface OrderItemAddedPayload {
  orderId: string;
  orderItemId: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  status: string;
}

export interface OrderItemUpdatedPayload {
  orderId: string;
  orderItemId: string;
  quantity?: number;
  unitPrice?: number;
}

export interface OrderItemCancelledPayload {
  orderId: string;
  orderItemId: string;
}

export interface OrderSentItem {
  orderItemId: string;
  status: string;
  productId?: string | null;
  // Tempo de preparo do produto (min) no momento do envio — base do prazo.
  prepMinutes?: number | null;
  // Pronto pelo tempo (15/11/2026): o item nasceu numa comanda com relogio
  // (`KitchenTicket.readyDeadlineAt`). Entao `prepMinutes` e o prazo da loja
  // congelado na comanda, em minutos desde o envio, e nao o tempo do produto.
  // Ausente nos eventos de antes e nos itens fora do relogio.
  readyClock?: true;
}

export interface OrderSentPayload {
  orderId: string;
  tableSessionId: string | null;
  channel?: string;
  billId?: string | null;
  status: string;
  itemsCount: number;
  hasProductionItems: boolean;
  // Estado por-item resultante do envio (produção → IN_PREPARATION,
  // serviço → DELIVERED) para a projeção item-level reconstruir sem reler tabelas.
  items?: OrderSentItem[];
}

// order.item.ready / order.item.delivered: transição em lote de itens de um ticket.
export interface OrderItemsBatchStatusPayload {
  orderId: string;
  orderItemIds: string[];
  status: string;
  // Pronto pelo tempo: como o pronto foi dado (so em order.item.ready).
  // Ausente nos eventos de antes.
  readyHow?: ReadyHow;
}

export interface OrderStatusChangedPayload {
  orderId: string;
  fromStatus: string;
  status: string;
}

export interface OrderCancelledPayload {
  orderId: string;
  reason?: string;
}

export type OrderEventPayload =
  | OrderCreatedPayload
  | OrderItemAddedPayload
  | OrderItemUpdatedPayload
  | OrderItemCancelledPayload
  | OrderItemsBatchStatusPayload
  | OrderSentPayload
  | OrderStatusChangedPayload
  | OrderCancelledPayload;
