import { ApiError } from "../../lib/api-error";

/**
 * Falha de uma ESCRITA do salao (aplicar/descartar sugestao da Sinapse) —
 * a parte pura, sem React, para o teste montado e o teste de logica lerem a
 * mesma regra.
 *
 * Regra: so a frase do SERVIDOR (ApiError com mensagem) chega a tela. Qualquer
 * outro Error vira a frase do catalogo, porque a mensagem de um Error interno
 * (`assistant_authority_unconfirmed`, por exemplo) e para o log, nao para o
 * operador — ate 02/09/2026 ela era renderizada crua.
 */
export const ASSISTANT_AUTHORITY_UNCONFIRMED =
  "assistant_authority_unconfirmed";

export type SalonActionErrorCopy = { key: string } | { text: string };

export function salonActionErrorCopy(
  error: unknown,
  fallbackKey: string,
): SalonActionErrorCopy {
  if (
    error instanceof Error &&
    error.message === ASSISTANT_AUTHORITY_UNCONFIRMED
  ) {
    return { key: "floor.brain.authorityUnconfirmed" };
  }
  if (error instanceof ApiError && error.message.trim().length > 0) {
    return { text: error.message };
  }
  return { key: fallbackKey };
}
