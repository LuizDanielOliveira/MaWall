import type { DocumentType, PaymentMethod } from "../../lib/api";
import i18n from "../../i18n";

// Formatos/labels canonicos do Design System.
export {
  formatCurrency as formatMoney,
  formatDate,
  formatDateTime,
  formatQuantity,
  formatTime,
} from "../../ui/formatters";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

const paymentMethodKey: Record<PaymentMethod, string> = {
  CASH: "documents.payment.cash",
  CREDIT_MACHINE: "documents.payment.creditMachine",
  DEBIT_MACHINE: "documents.payment.debitMachine",
  PIX_EXTERNAL: "documents.payment.pixExternal",
  PIX_ONLINE: "documents.payment.pixOnline",
  CARD_ONLINE: "documents.payment.cardOnline",
  CARD_TERMINAL_CREDIT: "documents.payment.cardTerminalCredit",
  CARD_TERMINAL_DEBIT: "documents.payment.cardTerminalDebit",
  CHANNEL_PREPAID: "documents.payment.channelPrepaid",
  VOUCHER: "documents.payment.voucher",
  COURTESY: "documents.payment.courtesy",
  PENDING: "documents.payment.pending",
};

// Usa i18n.t internamente: ha chamadores fora de components/documents
// (billing, table-action) que dependem desta assinatura sem `t`.
export function paymentMethodLabel(method: PaymentMethod | string): string {
  const key = paymentMethodKey[method as PaymentMethod];
  return key ? i18n.t(key) : method;
}

const billStatusKey: Record<string, string> = {
  OPEN: "documents.billStatus.open",
  PAYMENT_REQUESTED: "documents.billStatus.paymentRequested",
  PARTIALLY_PAID: "documents.billStatus.partiallyPaid",
  PAID: "documents.billStatus.paid",
  CLOSED: "documents.billStatus.closed",
  CANCELLED: "documents.billStatus.cancelled",
};

export function billStatusLabel(t: Translator, value: string): string {
  const key = billStatusKey[value];
  return key ? t(key) : value;
}

const purchaseStatusKey: Record<string, string> = {
  DRAFT: "documents.purchaseStatus.draft",
  ORDERED: "documents.purchaseStatus.ordered",
  PARTIALLY_RECEIVED: "documents.purchaseStatus.partiallyReceived",
  RECEIVED: "documents.purchaseStatus.received",
  CANCELLED: "documents.purchaseStatus.cancelled",
};

export function purchaseStatusLabel(t: Translator, value: string): string {
  const key = purchaseStatusKey[value];
  return key ? t(key) : value;
}

const unitKey: Record<string, string> = {
  UNIT: "documents.unit.unit",
  KG: "documents.unit.kg",
  G: "documents.unit.g",
  L: "documents.unit.l",
  ML: "documents.unit.ml",
  BOX: "documents.unit.box",
  PACKAGE: "documents.unit.package",
};

export function unitLabel(t: Translator, unit: string): string {
  const key = unitKey[unit];
  return key ? t(key) : unit.toLowerCase();
}

const documentTypeKey: Record<DocumentType, string> = {
  KITCHEN_TICKET: "documents.type.kitchenTicket",
  BAR_TICKET: "documents.type.barTicket",
  ORDER_RECEIPT: "documents.type.orderReceipt",
  CUSTOMER_PRE_BILL: "documents.type.preBill",
  CUSTOMER_FINAL_BILL: "documents.type.finalBill",
  PAYMENT_RECEIPT: "documents.type.paymentReceipt",
  CASH_REGISTER_SUMMARY: "documents.type.cashSummary",
  DAILY_REPORT: "documents.type.dailyReport",
  PURCHASE_ORDER: "documents.type.purchaseOrder",
  NFCE_DANFE: "documents.type.nfceDanfe",
};

export function documentTypeLabel(t: Translator, type: DocumentType): string {
  const key = documentTypeKey[type];
  return key ? t(key) : type;
}
