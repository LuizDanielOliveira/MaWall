/**
 * Regras de tela das avaliacoes do canal, fora do componente para o
 * react-refresh (e para o contrato testar sem montar React).
 *
 * Os numeros e a URL sao os que o adapter documenta
 * (`IFOOD_REVIEW_ANSWER_WINDOW_DAYS`, `IFOOD_REVIEW_ANSWER_EDIT_WINDOW_MINUTES`,
 * `IFOOD_REVIEW_POLICY_URL` em services/api/.../ifood.adapter.ts): a tela e
 * a API precisam contar o mesmo prazo e apontar para a mesma politica.
 */

/** Politica de Avaliacoes do iFood — link fixo na tela. */
export const IFOOD_REVIEW_POLICY_URL =
  "https://www.ifood.com.br/politica-de-avaliacoes";

/** A loja tem 5 dias corridos, a partir da publicacao, para responder. */
export const REVIEW_ANSWER_WINDOW_DAYS = 5;

/**
 * A resposta publicada pode ser editada por 10 minutos — no app do parceiro.
 * A API v2 nao expoe PUT, entao a tela so AVISA, nao edita.
 */
export const REVIEW_ANSWER_EDIT_WINDOW_MINUTES = 10;

/** Instante limite para responder: publicacao + 5 dias. Null sem data. */
export function reviewAnswerDeadline(publishedAt: string | null): Date | null {
  if (!publishedAt) return null;
  const published = new Date(publishedAt);
  if (Number.isNaN(published.getTime())) return null;
  return new Date(
    published.getTime() + REVIEW_ANSWER_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  );
}

/** Dias inteiros que faltam (negativo = prazo vencido). Null sem data. */
export function reviewAnswerDaysLeft(
  publishedAt: string | null,
  now: Date = new Date(),
): number | null {
  const deadline = reviewAnswerDeadline(publishedAt);
  if (!deadline) return null;
  return Math.ceil(
    (deadline.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
  );
}

/** Tamanhos de pagina da consulta ao vivo (o iFood capa em 50). */
export const REVIEW_LIVE_PAGE_SIZES = [10, 25, 50, 100] as const;

function dayString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Periodo inicial da consulta ao vivo: os ultimos 7 dias, em dia local. */
export function liveReviewDefaultDates(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { from: dayString(from), to: dayString(now) };
}

/**
 * Dias locais (`AAAA-MM-DD`) -> instantes ISO COM fuso para o parceiro:
 * inicio do primeiro dia e fim do ultimo. O iFood responde 400 de corpo vazio
 * para data sem fuso; dia ilegivel simplesmente nao entra no filtro.
 */
export function liveReviewDayRange(
  fromDay: string,
  toDay: string,
): { dateFrom?: string; dateTo?: string } {
  const parse = (day: string, endOfDay: boolean) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
    const [year, month, date] = day.split("-").map(Number);
    const value = endOfDay
      ? new Date(year, month - 1, date, 23, 59, 59, 999)
      : new Date(year, month - 1, date, 0, 0, 0, 0);
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  };
  const dateFrom = parse(fromDay, false);
  const dateTo = parse(toDay, true);
  return {
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
  };
}
