import { ApiError } from "../../lib/api";
import { formatCurrency, formatDateTime } from "../../ui/formatters";

// Rótulos/formatos canônicos (Design System), reexportados para os call sites.
export {
  paymentMethodLabel,
  cashMovementLabel,
} from "../../ui/status";
export { formatCurrency as formatCashMoney } from "../../ui/formatters";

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
  return formatDateTime(value);
}

export function getCashErrorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Não foi possível concluir a operação financeira.";
}
