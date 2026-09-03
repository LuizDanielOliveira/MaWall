import { ApiError, type CashMovementType, type PaymentMethod } from "../../lib/api";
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

export function paymentMethodLabel(t: Translator, method: PaymentMethod) {
  return t(paymentMethodKey[method]);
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

export function getCashErrorMessage(t: Translator, error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return t("cash.common.operationError");
}
