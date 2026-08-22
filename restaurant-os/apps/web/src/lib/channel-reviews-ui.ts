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
  return Math.ceil((deadline.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
}
