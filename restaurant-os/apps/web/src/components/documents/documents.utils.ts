import type { DocumentType, PaymentMethod } from "../../lib/api";
import * as status from "../../ui/status";

// Formatos/labels canônicos do Design System.
export {
  formatCurrency as formatMoney,
  formatDate,
  formatDateTime,
  formatQuantity,
} from "../../ui/formatters";

export function paymentMethodLabel(method: PaymentMethod | string): string {
  return status.paymentMethodLabel[method as PaymentMethod] ?? method;
}

export function billStatusLabel(value: string): string {
  return status.billStatus[value as keyof typeof status.billStatus]?.label ?? value;
}

export function purchaseStatusLabel(value: string): string {
  return (
    status.purchaseStatus[value as keyof typeof status.purchaseStatus]?.label ??
    value
  );
}

const unitLabels: Record<string, string> = {
  UNIT: "un",
  KG: "kg",
  G: "g",
  L: "L",
  ML: "ml",
  BOX: "cx",
  PACKAGE: "pct",
};

export function unitLabel(unit: string): string {
  return unitLabels[unit] ?? unit.toLowerCase();
}

const documentTypeLabels: Record<DocumentType, string> = {
  KITCHEN_TICKET: "Comanda Cozinha",
  BAR_TICKET: "Comanda Bar",
  CUSTOMER_PRE_BILL: "Pré-conta",
  CUSTOMER_FINAL_BILL: "Conta final",
  PAYMENT_RECEIPT: "Recibo de pagamento",
  CASH_REGISTER_SUMMARY: "Resumo de caixa",
  DAILY_REPORT: "Relatório diário",
  PURCHASE_ORDER: "Pedido de compra",
};

export function documentTypeLabel(type: DocumentType): string {
  return documentTypeLabels[type] ?? type;
}
