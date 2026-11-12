import type { CashMovementType, PaymentMethod } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { paymentErrorMessageName } from "../../lib/payment-error-code.js";
import {
  formatCurrency,
  formatDateTime,
  parseMoneyInput,
} from "../../ui/formatters";

export { formatCurrency as formatCashMoney } from "../../ui/formatters";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

// Rotulos agora saem do i18n: funcoes que recebem `t` para que a troca de
// idioma re-renderize os call sites via useTranslation.
const paymentMethodKey: Record<PaymentMethod, string> = {
  CASH: "cash.paymentMethod.cash",
  CREDIT_MACHINE: "cash.paymentMethod.creditMachine",
  DEBIT_MACHINE: "cash.paymentMethod.debitMachine",
  PIX_EXTERNAL: "cash.paymentMethod.pixExternal",
  PIX_ONLINE: "cash.paymentMethod.pixOnline",
  CARD_ONLINE: "cash.paymentMethod.cardOnline",
  CARD_TERMINAL_CREDIT: "cash.paymentMethod.cardTerminalCredit",
  CARD_TERMINAL_DEBIT: "cash.paymentMethod.cardTerminalDebit",
  CHANNEL_PREPAID: "cash.paymentMethod.channelPrepaid",
  VOUCHER: "cash.paymentMethod.voucher",
  COURTESY: "cash.paymentMethod.courtesy",
  PENDING: "cash.paymentMethod.pending",
};

export function paymentMethodLabel(t: Translator, method: PaymentMethod | string) {
  const key = paymentMethodKey[method as PaymentMethod];
  return key ? t(key) : method;
}

const cashMovementKey: Record<CashMovementType, string> = {
  OPENING: "cash.movement.opening",
  IN: "cash.movement.in",
  OUT: "cash.movement.out",
  WITHDRAWAL: "cash.movement.withdrawal",
  CLOSING: "cash.movement.closing",
  ADJUSTMENT: "cash.movement.adjustment",
};

export function cashMovementLabel(t: Translator, type: CashMovementType) {
  return t(cashMovementKey[type]);
}

export function cashMoneyInput(valueCents = 0) {
  return formatCurrency(valueCents);
}

export function parseCashMoney(value: string): number | null {
  const parsed = parseMoneyInput(value);
  return parsed.ok ? parsed.cents : null;
}

export function formatCashDate(t: Translator, value?: string | null) {
  if (!value) return t("cash.common.notInformed");
  return formatDateTime(value);
}

/**
 * A recusa de uma conta pendente, dita NA LINHA dela (nunca o texto cru do
 * servidor: ele vem em portugues ate no en-US e passa de duas linhas).
 * Os codigos sao os do contrato do #523 (`PATCH /bills/:id/close` com
 * `voidCancelledDelivery` e o "Receber mesmo assim"). `BILL_HAS_PAYMENT` cobre
 * tambem o CAS que perdeu a corrida (a conta mudou no meio).
 *
 * Os codigos do caminho de PAGAMENTO (comando pendente, desfecho desconhecido,
 * caixa fechado...) usam o mesmo mapa do garcom (`payment-error-code.js`), com
 * frase curta da linha que diz a acao certa: desfecho desconhecido manda
 * CONFERIR a conta antes de tentar de novo, nunca "tente de novo". "A conta
 * mudou" e so do 409 SEM codigo; qualquer outro codigo cai no tradutor de
 * sempre da tela.
 */
const PENDING_BILL_CODES: Record<string, string> = {
  BILL_HAS_PAYMENT: "cash.pending.errors.hasPayment",
  DELIVERY_NOT_CANCELLED: "cash.pending.errors.deliveryNotCancelled",
  BILL_REFUND_IN_PROGRESS: "cash.pending.errors.refundInProgress",
  PIX_CHARGE_ACTIVE: "cash.pending.errors.onlineChargeActive",
  ORDER_EDIT_CHANNEL: "cash.pending.errors.channelOrder",
  ORDER_EDIT_PREPAID: "cash.pending.errors.prepaidOrder",
  ORDER_EDIT_ITEM_DELIVERED: "cash.pending.errors.itemDelivered",
  DELIVERY_CANCELLED_PAYMENT_BLOCKED: "cash.pending.errors.deliveryCancelledBlocked",
};

export function pendingBillNotice(t: Translator, error: unknown): string {
  const payload = (error as { payload?: unknown } | null)?.payload;
  const code = payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as { code?: unknown }).code
    : null;
  if (typeof code === "string" && PENDING_BILL_CODES[code]) return t(PENDING_BILL_CODES[code]);
  const payment = paymentErrorMessageName(error);
  if (payment) return t(`cash.pending.paymentErrors.${payment}`);
  const hasCode = typeof code === "string" && code.trim().length > 0;
  if (!hasCode && (error as { status?: unknown } | null)?.status === 409) {
    return t("cash.pending.errors.billChanged");
  }
  return getCashErrorMessage(t, error);
}

export function getCashErrorMessage(t: Translator, error: unknown) {
  return operatorErrorMessage(error, t, t("cash.common.operationError"));
}
