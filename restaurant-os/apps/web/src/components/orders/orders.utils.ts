import type {
  KitchenTicket,
  Order,
  OrderItem,
  OrderStatus,
  OrderChannel,
} from "../../lib/api";
import type { OrderTimelineEntry, OrdersPeriod } from "./orders.types";
import { formatCurrency, formatTime } from "../../ui/formatters";

export const orderStatusLabel: Record<OrderStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviado",
  IN_PREPARATION: "Em preparo",
  PARTIALLY_READY: "Parcialmente pronto",
  READY: "Pronto",
  DELIVERED: "Entregue",
  CANCELLED: "Cancelado",
};

export const orderChannelLabel: Record<OrderChannel, string> = {
  DINE_IN: "Mesa",
  COUNTER: "Balcão",
  TAKEAWAY: "Retirada",
  DELIVERY: "Entrega",
};

export const activeOrderStatuses = new Set<OrderStatus>([
  "DRAFT",
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
]);

export function getOrderElapsedMinutes(order: Order, now = Date.now()) {
  const reference = order.sentAt ?? order.createdAt;
  return Math.max(
    0,
    Math.floor((now - new Date(reference).getTime()) / 60_000),
  );
}

export function isOrderLate(order: Order, now = Date.now()) {
  return (
    Boolean(order.sentAt) &&
    activeOrderStatuses.has(order.status) &&
    order.status !== "DRAFT" &&
    getOrderElapsedMinutes(order, now) >= 20
  );
}

export function isOrderCritical(order: Order, now = Date.now()) {
  return isOrderLate(order, now) && getOrderElapsedMinutes(order, now) >= 35;
}

export function getOrderTableLabel(order: Order) {
  const table = order.session?.table;
  if (order.channel === "DINE_IN") {
    return table?.name || (table?.code ? `Mesa ${table.code}` : "Mesa");
  }
  const identity = order.customerName || order.code;
  return identity
    ? `${orderChannelLabel[order.channel]} · ${identity}`
    : orderChannelLabel[order.channel];
}

export function getOrderItemsCount(order: Order) {
  return (order.items ?? [])
    .filter((item) => item.status !== "CANCELLED")
    .reduce((total, item) => total + item.quantity, 0);
}

export function getOrderItemTotalCents(item: OrderItem) {
  return item.unitPriceCents * item.quantity;
}

export function getOrderTotalCents(order: Order) {
  if (typeof order.totalCents === "number") return order.totalCents;
  return (order.items ?? [])
    .filter((item) => item.status !== "CANCELLED")
    .reduce((total, item) => total + getOrderItemTotalCents(item), 0);
}

export function getOrderStations(order: Order) {
  const stations = new Set(
    (order.kitchenTickets ?? [])
      .map((ticket) => ticket.kitchenStation?.name)
      .filter((name): name is string => Boolean(name)),
  );

  return [...stations];
}

export function getOrderPeriodRange(period: OrdersPeriod) {
  const now = new Date();
  const from = new Date(now);

  if (period === "today") {
    from.setHours(0, 0, 0, 0);
  } else if (period === "24h") {
    from.setTime(now.getTime() - 24 * 60 * 60 * 1000);
  } else {
    from.setTime(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }

  return {
    from: from.toISOString(),
  };
}

export function getOrderTimeline(order: Order): OrderTimelineEntry[] {
  const entries: OrderTimelineEntry[] = [
    {
      id: "created",
      at: order.createdAt,
      label: "Pedido criado",
      tone: "neutral",
    },
  ];

  if (order.sentAt) {
    entries.push({
      id: "sent",
      at: order.sentAt,
      label: "Pedido enviado para produção",
      tone: "info",
    });
  }

  for (const ticket of order.kitchenTickets ?? []) {
    addTicketTimeline(entries, ticket);
  }

  if (order.cancelledAt) {
    entries.push({
      id: "cancelled",
      at: order.cancelledAt,
      label: order.cancelReason
        ? `Pedido cancelado: ${order.cancelReason}`
        : "Pedido cancelado",
      tone: "danger",
    });
  }

  return entries.sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  );
}

function addTicketTimeline(
  entries: OrderTimelineEntry[],
  ticket: KitchenTicket,
) {
  const station = ticket.kitchenStation?.name ?? "Produção";

  entries.push({
    id: `${ticket.id}-created`,
    at: ticket.createdAt,
    label: `Ticket criado: ${station}`,
    tone: "neutral",
  });

  if (ticket.startedAt) {
    entries.push({
      id: `${ticket.id}-started`,
      at: ticket.startedAt,
      label: `${station} iniciou o preparo`,
      tone: "warning",
    });
  }

  if (ticket.readyAt) {
    entries.push({
      id: `${ticket.id}-ready`,
      at: ticket.readyAt,
      label: `${station} marcou o ticket como pronto`,
      tone: "success",
    });
  }

  if (ticket.deliveredAt) {
    entries.push({
      id: `${ticket.id}-delivered`,
      at: ticket.deliveredAt,
      label: `${station} entregou o ticket`,
      tone: "success",
    });
  }
}

export function formatOrderMoney(cents: number) {
  return formatCurrency(cents);
}

export function formatOrderTime(value?: string | null) {
  if (!value) return "-";
  return formatTime(value);
}

export function shortOrderId(value: string) {
  return value.slice(-6).toUpperCase();
}

export function getOrderErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : "Não foi possível atualizar o pedido.";
  const normalized = message.toLowerCase();

  if (normalized.includes("não encontrado")) {
    return "Pedido não encontrado. Atualize a lista.";
  }

  if (normalized.includes("somente pedidos em rascunho")) {
    return "Este pedido já avançou e não pode ser cancelado por aqui.";
  }

  if (normalized.includes("permiss")) {
    return "Você não tem permissão para executar esta ação.";
  }

  return message;
}
