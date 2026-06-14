/* ==========================================================================
 * Mapa canônico de status do RestaurantOS Design System.
 * Fonte ÚNICA de label + tom (cor) para mesa, pedido, conta, caixa, alerta,
 * reserva, fila e compra. Demais módulos delegam para cá.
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

export type Tone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "primary"
  | "neutral";

export type StatusInfo = { label: string; tone: Tone };

export const tableStatus: Record<TableStatus, StatusInfo> = {
  AVAILABLE: { label: "Disponível", tone: "success" },
  OCCUPIED: { label: "Ocupada", tone: "warning" },
  WAITING_SERVICE: { label: "Chamando", tone: "warning" },
  ORDER_IN_PROGRESS: { label: "Em preparo", tone: "info" },
  WAITING_PAYMENT: { label: "Aguardando pagamento", tone: "primary" },
  DIRTY: { label: "Suja", tone: "neutral" },
  BLOCKED: { label: "Bloqueada", tone: "danger" },
};

export const orderStatus: Record<OrderStatus, StatusInfo> = {
  DRAFT: { label: "Rascunho", tone: "neutral" },
  SENT: { label: "Enviado", tone: "info" },
  IN_PREPARATION: { label: "Em preparo", tone: "warning" },
  PARTIALLY_READY: { label: "Parcialmente pronto", tone: "warning" },
  READY: { label: "Pronto", tone: "primary" },
  DELIVERED: { label: "Entregue", tone: "success" },
  CANCELLED: { label: "Cancelado", tone: "danger" },
};

export const billStatus: Record<BillStatus, StatusInfo> = {
  OPEN: { label: "Aberta", tone: "info" },
  PAYMENT_REQUESTED: { label: "Conta solicitada", tone: "warning" },
  PARTIALLY_PAID: { label: "Parcialmente paga", tone: "warning" },
  PAID: { label: "Paga", tone: "success" },
  CLOSED: { label: "Fechada", tone: "neutral" },
  CANCELLED: { label: "Cancelada", tone: "danger" },
};

export const cashRegisterStatus: Record<CashRegisterStatus, StatusInfo> = {
  OPEN: { label: "Aberto", tone: "success" },
  CLOSED: { label: "Fechado", tone: "neutral" },
};

export const reservationStatus: Record<ReservationStatus, StatusInfo> = {
  PENDING: { label: "Pendente", tone: "neutral" },
  CONFIRMED: { label: "Confirmada", tone: "info" },
  SEATED: { label: "Sentada", tone: "success" },
  CANCELLED: { label: "Cancelada", tone: "danger" },
  NO_SHOW: { label: "No-show", tone: "warning" },
};

export const waitlistStatus: Record<WaitlistStatus, StatusInfo> = {
  WAITING: { label: "Aguardando", tone: "warning" },
  CALLED: { label: "Chamado", tone: "info" },
  SEATED: { label: "Sentado", tone: "success" },
  CANCELLED: { label: "Cancelado", tone: "danger" },
  EXPIRED: { label: "Expirado", tone: "neutral" },
};

export const purchaseStatus: Record<PurchaseOrderStatus, StatusInfo> = {
  DRAFT: { label: "Rascunho", tone: "neutral" },
  ORDERED: { label: "Pedido", tone: "info" },
  PARTIALLY_RECEIVED: { label: "Parcialmente recebido", tone: "warning" },
  RECEIVED: { label: "Recebido", tone: "success" },
  CANCELLED: { label: "Cancelado", tone: "danger" },
};

export const alertSeverity: Record<AlertSeverity, StatusInfo> = {
  INFO: { label: "Informativo", tone: "info" },
  WARNING: { label: "Atenção", tone: "warning" },
  CRITICAL: { label: "Crítico", tone: "danger" },
};

export const alertStatus: Record<AlertStatus, StatusInfo> = {
  OPEN: { label: "Aberto", tone: "warning" },
  ACKNOWLEDGED: { label: "Em atendimento", tone: "info" },
  RESOLVED: { label: "Resolvido", tone: "success" },
  DISMISSED: { label: "Ignorado", tone: "neutral" },
};

/* ---- rótulos simples (sem tom) ----------------------------------------- */

export const paymentMethodLabel: Record<PaymentMethod, string> = {
  CASH: "Dinheiro",
  CREDIT_MACHINE: "Crédito na maquininha",
  DEBIT_MACHINE: "Débito na maquininha",
  PIX_EXTERNAL: "Pix externo",
  VOUCHER: "Voucher",
  COURTESY: "Cortesia",
  PENDING: "Pendente",
};

export const cashMovementLabel: Record<CashMovementType, string> = {
  OPENING: "Abertura",
  IN: "Entrada",
  OUT: "Saída",
  WITHDRAWAL: "Sangria",
  CLOSING: "Fechamento",
  ADJUSTMENT: "Ajuste",
};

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
