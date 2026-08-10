/**
 * Normaliza a fronteira de leitura durante um rolling deploy.
 *
 * A rota historica devolve um array. A mesma rota pode, por uma janela curta
 * de rollout, ja devolver o envelope cursor antes de todos os clientes terem
 * migrado. O modo legacy aceita somente esses dois contratos conhecidos; um
 * shape diferente continua falhando explicitamente em vez de virar uma lista
 * vazia e esconder perda de dados.
 *
 * @template T
 * @param {T[] | { items: T[], nextCursor: string | null, hasMore: boolean, asOf: string }} value
 * @param {string} [observedAt]
 * @returns {{ items: T[], nextCursor: string | null, hasMore: boolean, asOf: string }}
 */
export function normalizeLegacyCursorPage(value, observedAt) {
  if (Array.isArray(value)) {
    return {
      items: value,
      nextCursor: null,
      hasMore: false,
      asOf: observedAt ?? new Date().toISOString(),
    };
  }

  if (value && typeof value === "object" && Array.isArray(value.items)) {
    return value;
  }

  throw new TypeError(
    "Legacy integration read expected an array or cursor-page envelope",
  );
}
