/**
 * Catálogo tipado dos eventos do agregado Bill (aggregateType = "Bill"),
 * 2º agregado event-sourced (A2), mesmo molde do Order. Os eventos de
 * payment_registered/closed já existiam; opened/payment_requested/resumed/
 * cancelled foram adicionados para a projeção reconstruir o lifecycle.
 */
export const BILL_AGGREGATE_TYPE = 'Bill';

export const BillEventType = {
  Opened: 'bill.opened',
  PaymentRequested: 'bill.payment_requested',
  PaymentRegistered: 'bill.payment_registered',
  PaymentReversed: 'bill.payment_reversed',
  DiscountApplied: 'bill.discount_applied',
  Resumed: 'bill.resumed',
  Closed: 'bill.closed',
  Cancelled: 'bill.cancelled',
} as const;

export type BillEventType = (typeof BillEventType)[keyof typeof BillEventType];

export interface BillOpenedPayload {
  billId: string;
  tableSessionId: string | null;
  orderId?: string | null;
  channel?: string;
}

// payment_requested / payment_registered carregam valores ABSOLUTOS (não delta),
// então a projeção seta direto, sem acumular.
export interface BillAmountsPayload {
  billId: string;
  tableSessionId: string | null;
  orderId?: string | null;
  channel?: string;
  status: string;
  totalCents: number;
  paidCents?: number;
}

export interface BillClosedPayload {
  billId: string;
  tableSessionId: string | null;
  orderId?: string | null;
  channel?: string;
  status: string;
}

/** v1 contains a compensating delta; v2 also includes the locked bill snapshot. */
export interface BillPaymentReversedPayload {
  billId: string;
  paymentId: string;
  reversalId: string;
  kind: string;
  amountCents: number;
  status?: string;
  totalCents?: number;
  paidCents?: number;
}
