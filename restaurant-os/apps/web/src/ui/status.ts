/* ==========================================================================
 * Mapa canonico de status do RestaurantOS Design System.
 * Fonte UNICA de label + tom (cor) para mesa, pedido, conta, caixa, alerta,
 * reserva, fila e compra. Demais modulos delegam para ca.
 *
 * i18n: os labels sao resolvidos em tempo de leitura (getters) via i18n.t,
 * entao nada acentuado/traduzido e avaliado no import do modulo e a troca
 * de idioma reflete na proxima leitura.
 * ======================================================================== */

import type {
  AlertSeverity,
  AlertStatus,
  BillStatus,
  CashMovementType,
  CashRegisterStatus,
  OrderStatus,
  PaymentMethod,
  PurchaseOrderStatus,
  ReservationStatus,
  TableStatus,
  WaitlistStatus,
} from "../lib/api";
import i18n from "../i18n";

export type Tone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "primary"
  | "neutral";

export type StatusInfo = { label: string; tone: Tone };

/** Cria um StatusInfo cujo label e traduzido no momento da leitura. */
function statusInfo(key: string, tone: Tone): StatusInfo {
  return {
    get label() {
      return i18n.t(key);
    },
    tone,
  };
}

export const tableStatus: Record<TableStatus, StatusInfo> = {
  AVAILABLE: statusInfo("ui.status.table.available", "success"),
  OCCUPIED: statusInfo("ui.status.table.occupied", "warning"),
  WAITING_SERVICE: statusInfo("ui.status.table.waitingService", "warning"),
  ORDER_IN_PROGRESS: statusInfo("ui.status.table.orderInProgress", "info"),
  WAITING_PAYMENT: statusInfo("ui.status.table.waitingPayment", "primary"),
  DIRTY: statusInfo("ui.status.table.dirty", "neutral"),
  BLOCKED: statusInfo("ui.status.table.blocked", "danger"),
};

export const orderStatus: Record<OrderStatus, StatusInfo> = {
  DRAFT: statusInfo("ui.status.order.draft", "neutral"),
  SENT: statusInfo("ui.status.order.sent", "info"),
  IN_PREPARATION: statusInfo("ui.status.order.inPreparation", "warning"),
  PARTIALLY_READY: statusInfo("ui.status.order.partiallyReady", "warning"),
  READY: statusInfo("ui.status.order.ready", "primary"),
  DELIVERED: statusInfo("ui.status.order.delivered", "success"),
  CANCELLED: statusInfo("ui.status.order.cancelled", "danger"),
};

export const billStatus: Record<BillStatus, StatusInfo> = {
  OPEN: statusInfo("ui.status.bill.open", "info"),
  PAYMENT_REQUESTED: statusInfo("ui.status.bill.paymentRequested", "warning"),
  PARTIALLY_PAID: statusInfo("ui.status.bill.partiallyPaid", "warning"),
  PAID: statusInfo("ui.status.bill.paid", "success"),
  CLOSED: statusInfo("ui.status.bill.closed", "neutral"),
  CANCELLED: statusInfo("ui.status.bill.cancelled", "danger"),
};

export const cashRegisterStatus: Record<CashRegisterStatus, StatusInfo> = {
  OPEN: statusInfo("ui.status.cashRegister.open", "success"),
  CLOSED: statusInfo("ui.status.cashRegister.closed", "neutral"),
};

export const reservationStatus: Record<ReservationStatus, StatusInfo> = {
  PENDING: statusInfo("ui.status.reservation.pending", "neutral"),
  CONFIRMED: statusInfo("ui.status.reservation.confirmed", "info"),
  SEATED: statusInfo("ui.status.reservation.seated", "success"),
  CANCELLED: statusInfo("ui.status.reservation.cancelled", "danger"),
  NO_SHOW: statusInfo("ui.status.reservation.noShow", "warning"),
};

export const waitlistStatus: Record<WaitlistStatus, StatusInfo> = {
  WAITING: statusInfo("ui.status.waitlist.waiting", "warning"),
  CALLED: statusInfo("ui.status.waitlist.called", "info"),
  SEATED: statusInfo("ui.status.waitlist.seated", "success"),
  CANCELLED: statusInfo("ui.status.waitlist.cancelled", "danger"),
  EXPIRED: statusInfo("ui.status.waitlist.expired", "neutral"),
};

export const purchaseStatus: Record<PurchaseOrderStatus, StatusInfo> = {
  DRAFT: statusInfo("ui.status.purchase.draft", "neutral"),
  ORDERED: statusInfo("ui.status.purchase.ordered", "info"),
  PARTIALLY_RECEIVED: statusInfo("ui.status.purchase.partiallyReceived", "warning"),
  RECEIVED: statusInfo("ui.status.purchase.received", "success"),
  CANCELLED: statusInfo("ui.status.purchase.cancelled", "danger"),
};

export const alertSeverity: Record<AlertSeverity, StatusInfo> = {
  INFO: statusInfo("ui.status.alertSeverity.info", "info"),
  WARNING: statusInfo("ui.status.alertSeverity.warning", "warning"),
  CRITICAL: statusInfo("ui.status.alertSeverity.critical", "danger"),
};

export const alertStatus: Record<AlertStatus, StatusInfo> = {
  OPEN: statusInfo("ui.status.alertStatus.open", "warning"),
  ACKNOWLEDGED: statusInfo("ui.status.alertStatus.acknowledged", "info"),
  RESOLVED: statusInfo("ui.status.alertStatus.resolved", "success"),
  DISMISSED: statusInfo("ui.status.alertStatus.dismissed", "neutral"),
};

/* ---- rotulos simples (sem tom) ------------------------------------------ */

/** Mapa de rotulos com traducao em tempo de leitura (getters por chave). */
function labelMap<K extends string>(keys: Record<K, string>): Record<K, string> {
  const map = {} as Record<K, string>;
  for (const prop of Object.keys(keys) as K[]) {
    Object.defineProperty(map, prop, {
      enumerable: true,
      get: () => i18n.t(keys[prop]),
    });
  }
  return map;
}

export const paymentMethodLabel: Record<PaymentMethod, string> = labelMap({
  CASH: "ui.status.paymentMethod.cash",
  CREDIT_MACHINE: "ui.status.paymentMethod.creditMachine",
  DEBIT_MACHINE: "ui.status.paymentMethod.debitMachine",
  PIX_EXTERNAL: "ui.status.paymentMethod.pixExternal",
  PIX_ONLINE: "ui.status.paymentMethod.pixOnline",
  CARD_ONLINE: "ui.status.paymentMethod.cardOnline",
  CARD_TERMINAL_CREDIT: "ui.status.paymentMethod.cardTerminalCredit",
  CARD_TERMINAL_DEBIT: "ui.status.paymentMethod.cardTerminalDebit",
  CHANNEL_PREPAID: "ui.status.paymentMethod.channelPrepaid",
  VOUCHER: "ui.status.paymentMethod.voucher",
  COURTESY: "ui.status.paymentMethod.courtesy",
  PENDING: "ui.status.paymentMethod.pending",
});

export const cashMovementLabel: Record<CashMovementType, string> = labelMap({
  OPENING: "ui.status.cashMovement.opening",
  IN: "ui.status.cashMovement.in",
  OUT: "ui.status.cashMovement.out",
  WITHDRAWAL: "ui.status.cashMovement.withdrawal",
  CLOSING: "ui.status.cashMovement.closing",
  ADJUSTMENT: "ui.status.cashMovement.adjustment",
});

/* ---- helpers ------------------------------------------------------------ */

export function tableStatusLabel(status: TableStatus): string {
  return tableStatus[status]?.label ?? status;
}
export function orderStatusLabel(status: OrderStatus): string {
  return orderStatus[status]?.label ?? status;
}
export function billStatusLabelOf(status: BillStatus): string {
  return billStatus[status]?.label ?? status;
}
