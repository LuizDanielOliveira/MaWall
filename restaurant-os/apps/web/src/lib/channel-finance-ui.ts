import type { ChannelFinanceResult, ChannelFinanceUnavailable } from "./api";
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
export function clampRange(
  range: FinanceRange,
  maxDays: number,
): {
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

/**
 * Polling dos pedidos de conciliacao sob demanda: 30 s, dobrando ate o teto
 * de 5 min, enquanto houver pedido sem `downloadPath`. O parceiro leva
 * "alguns minutos" para gerar o arquivo; sondar a cada 10 s gastaria cota e
 * sondar so no clique perdia o arquivo quando a aba fechava.
 */
export const ON_DEMAND_POLL_BASE_MS = 30_000;
export const ON_DEMAND_POLL_MAX_MS = 300_000;

/** 30 s -> 60 -> 120 -> 240 -> 300 (teto). `attempt` comeca em 0. */
export function onDemandPollInterval(attempt: number): number {
  const step = Math.max(0, Math.floor(attempt));
  return Math.min(ON_DEMAND_POLL_MAX_MS, ON_DEMAND_POLL_BASE_MS * 2 ** step);
}

/** Ha pedido ainda sem arquivo? E o que mantem o polling vivo. */
export function hasPendingOnDemand(
  items:
    | ReadonlyArray<{
        downloadPath: string | null;
        downloadAvailable?: boolean;
      }>
    | undefined,
): boolean {
  return Boolean(
    items?.some((item) => !item.downloadAvailable && !item.downloadPath),
  );
}

/**
 * Data de um evento financeiro para a tabela: o parceiro preenche
 * `reference.date` no evento de pedido, `competence`/`period` nos lancamentos
 * avulsos. Sem nada, null — a coluna mostra "—" em vez de sumir.
 */
export function financeEventDate(event: {
  reference: { date: string | null };
  period: { beginDate: string | null; endDate: string | null };
  competence: string | null;
}): string | null {
  return (
    event.reference.date ??
    event.period.beginDate ??
    event.period.endDate ??
    event.competence
  );
}
