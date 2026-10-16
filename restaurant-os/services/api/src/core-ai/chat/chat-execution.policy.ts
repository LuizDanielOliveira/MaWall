/**
 * Prazo de uma pergunta comum. Cabem ate tres rodadas de ferramentas e a
 * resposta (o laco para de oferecer ferramentas quando falta pouco: ver
 * `MIN_MS_FOR_TOOL_ROUND` no servico). O cliente espera 5 s a mais.
 */
export const AI_CHAT_DEADLINE_MS = 40_000;
/**
 * Prazo quando a pessoa liga a pesquisa na web ou o pensamento mais fundo:
 * a busca le paginas do lado do provedor e o raciocinio vai mais longe. Cabe
 * uma rodada de pesquisas em paralelo (45 s), uma segunda rodada curta para o
 * que a primeira revelou e a escrita. O cliente espera 5 s a mais que isto.
 */
export const AI_CHAT_EXTENDED_DEADLINE_MS = 110_000;
/** Separate deep-question deadline; the ordinary 40 s canary contract stays fixed. */
export const AI_CHAT_DEEP_DEADLINE_MS = 120_000;

export function chatDeepDeadlineMs(configured?: number): number {
  return Number.isFinite(configured) &&
    configured! >= AI_CHAT_EXTENDED_DEADLINE_MS
    ? Math.min(300_000, Math.floor(configured!))
    : AI_CHAT_DEEP_DEADLINE_MS;
}

export const AI_CHAT_TOOL_TIMEOUT_MS = 5_000;
export const AI_CHAT_USER_RATE_LIMIT = 8;
export const AI_CHAT_USER_RATE_WINDOW_MS = 60_000;
export const AI_CHAT_TENANT_CONCURRENCY = 2;
export const AI_CHAT_CANCELLATION_POLL_MS = 500;
