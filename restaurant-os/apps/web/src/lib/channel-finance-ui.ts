import type {
  ChannelFinanceResult,
  ChannelFinanceUnavailable,
} from "./api";
import { addCalendarDays } from "../ui/formatters";

/**
 * Regras de tela do Financeiro do canal, fora do componente para o
 * react-refresh (e para o contrato testar sem montar React).
 */

/** Teto do parceiro para `sales` (provado por sonda: 400 acima disso). */
export const FINANCE_SALES_MAX_DAYS = 8;
/** Teto documentado de `financial-events`. */
export const FINANCE_EVENTS_MAX_DAYS = 33;
/** Liquidacoes/antecipacoes: um trimestre por consulta. */
export const FINANCE_SETTLEMENTS_MAX_DAYS = 93;

export type FinanceRange = { beginDate: string; endDate: string };

export function isFinanceUnavailable<T>(
  value: ChannelFinanceResult<T> | undefined,
): value is ChannelFinanceUnavailable {
  return Boolean(value && (value as ChannelFinanceUnavailable).unavailable);
}

export function daysBetween(range: FinanceRange): number {
  const begin = Date.parse(`${range.beginDate}T00:00:00Z`);
  const end = Date.parse(`${range.endDate}T00:00:00Z`);
  if (!Number.isFinite(begin) || !Number.isFinite(end)) return 0;
  return Math.round((end - begin) / 86_400_000) + 1;
}

/**
 * Recorta o periodo ao teto do parceiro, mantendo o FIM (o operador quer o
 * mais recente). Devolve tambem se houve recorte, para a tela avisar.
 */
export function clampRange(range: FinanceRange, maxDays: number): {
  range: FinanceRange;
  clamped: boolean;
} {
  const days = daysBetween(range);
  if (days <= maxDays || days <= 0) return { range, clamped: false };
  return {
    range: {
      beginDate: addCalendarDays(range.endDate, -(maxDays - 1)),
      endDate: range.endDate,
    },
    clamped: true,
  };
}


