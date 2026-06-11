import {
  ApiError,
  type CashMovementType,
  type PaymentMethod,
} from "../../lib/api";

export const paymentMethodLabel: Record<PaymentMethod, string> = {
  CASH: "Dinheiro",
  CREDIT_MACHINE: "Crédito maquininha",
  DEBIT_MACHINE: "Débito maquininha",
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

export function formatCashMoney(valueCents: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(valueCents / 100);
}

export function cashMoneyInput(valueCents = 0) {
  return (valueCents / 100).toFixed(2).replace(".", ",");
}

export function parseCashMoney(value: string) {
  const normalized = value
    .trim()
    .replace(/\s/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : -1;
}

export function formatCashDate(value?: string | null) {
  if (!value) return "Não informado";
  return new Date(value).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function getCashErrorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Não foi possível concluir a operação financeira.";
}
