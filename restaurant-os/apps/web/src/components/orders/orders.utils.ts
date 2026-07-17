import type {
  KitchenTicket,
  Order,
  OrderItem,
  OrderStatus,
  OrderChannel,
} from "../../lib/api";
import type { OrderTimelineEntry, OrdersPeriod } from "./orders.types";
import { formatCurrency, formatTime } from "../../ui/formatters";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

const orderStatusKey: Record<OrderStatus, string> = {
  DRAFT: "orders.status.draft",
  SENT: "orders.status.sent",
  IN_PREPARATION: "orders.status.inPreparation",
  PARTIALLY_READY: "orders.status.partiallyReady",
  READY: "orders.status.ready",
  DELIVERED: "orders.status.delivered",
  CANCELLED: "orders.status.cancelled",
};

export function orderStatusLabel(t: Translator, status: OrderStatus) {
  return t(orderStatusKey[status]);
}

const orderChannelKey: Record<OrderChannel, string> = {
  DINE_IN: "orders.channel.dineIn",
  COUNTER: "orders.channel.counter",
  TAKEAWAY: "orders.channel.takeaway",
  DELIVERY: "orders.channel.delivery",
};

export function orderChannelLabel(t: Translator, channel: OrderChannel) {
  return t(orderChannelKey[channel]);
}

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

export function getOrderTableLabel(t: Translator, order: Order) {
  const table = order.session?.table;
  if (order.channel === "DINE_IN") {
    return (
      table?.name ||
      (table?.code
        ? t("orders.common.table", { code: table.code })
        : t("orders.common.tableFallback"))
    );
  }
  const identity = order.customerName || order.code;
  return identity
    ? `${orderChannelLabel(t, order.channel)} · ${identity}`
    : orderChannelLabel(t, order.channel);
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

export function getOrderTimeline(
  t: Translator,
  order: Order,
): OrderTimelineEntry[] {
  const entries: OrderTimelineEntry[] = [
    {
      id: "created",
      at: order.createdAt,
      label: t("orders.timelineEvents.created"),
      tone: "neutral",
    },
  ];

  if (order.sentAt) {
    entries.push({
      id: "sent",
      at: order.sentAt,
      label: t("orders.timelineEvents.sentToProduction"),
      tone: "info",
    });
  }

  for (const ticket of order.kitchenTickets ?? []) {
    addTicketTimeline(t, entries, ticket);
  }

  if (order.cancelledAt) {
    entries.push({
      id: "cancelled",
      at: order.cancelledAt,
      label: order.cancelReason
        ? t("orders.timelineEvents.cancelledWithReason", {
            reason: order.cancelReason,
          })
        : t("orders.timelineEvents.cancelled"),
      tone: "danger",
    });
  }

  return entries.sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  );
}

function addTicketTimeline(
  t: Translator,
  entries: OrderTimelineEntry[],
  ticket: KitchenTicket,
) {
  const station =
    ticket.kitchenStation?.name ?? t("orders.timelineEvents.stationFallback");

  entries.push({
    id: `${ticket.id}-created`,
    at: ticket.createdAt,
    label: t("orders.timelineEvents.ticketCreated", { station }),
    tone: "neutral",
  });

  if (ticket.startedAt) {
    entries.push({
      id: `${ticket.id}-started`,
      at: ticket.startedAt,
      label: t("orders.timelineEvents.ticketStarted", { station }),
      tone: "warning",
    });
  }

  if (ticket.readyAt) {
    entries.push({
      id: `${ticket.id}-ready`,
      at: ticket.readyAt,
      label: t("orders.timelineEvents.ticketReady", { station }),
      tone: "success",
    });
  }

  if (ticket.deliveredAt) {
    entries.push({
      id: `${ticket.id}-delivered`,
      at: ticket.deliveredAt,
      label: t("orders.timelineEvents.ticketDelivered", { station }),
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

export function getOrderErrorMessage(t: Translator, error: unknown) {
  const message =
    error instanceof Error ? error.message : t("orders.errors.update");
  // Normaliza sem diacriticos para casar com as mensagens do backend.
  const normalized = message
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

  if (normalized.includes("nao encontrado")) {
    return t("orders.errors.notFound");
  }

  if (normalized.includes("somente pedidos em rascunho")) {
    return t("orders.errors.draftOnly");
  }

  if (normalized.includes("permiss")) {
    return t("orders.errors.permission");
  }

  return message;
}
