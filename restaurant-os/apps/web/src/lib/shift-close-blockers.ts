/**
 * O QUE SEGURA O TURNO, LIDO DO CORPO DA RECUSA.
 *
 * O servidor recusa o fechamento com 400 e um corpo proprio:
 * `{ code: "SHIFT_CLOSE_BLOCKED", blockers: { ... }, message }`. Ate
 * 03/09/2026 o painel jogava esse corpo fora: `CashCenter.closeShift`
 * chamava `api.closeShift(token, id)` sem `force`, sem campo de motivo, e o
 * `catch` virava uma faixa de texto. O gerente lia "resolva antes de
 * encerrar" e nao tinha saida NENHUMA na tela — a unica saida, `force` com
 * motivo, existia so na API.
 *
 * Este modulo e deliberadamente pequeno e sem dependencia de `api.ts`: ele e
 * o contrato entre a recusa do servidor e a lista que a tela mostra, e um
 * teste tem de poder importa-lo sozinho.
 */

/** Um contador por tipo de bloqueio, do jeito que o servidor devolve. */
export type ShiftCloseBlockers = {
  openCashRegisters: number;
  openTableSessions: number;
  unsettledBills: number;
  pendingKitchenTickets: number;
  total: number;
};

/**
 * O mesmo minimo que `SHIFT_FORCE_REASON_MIN_LENGTH` cobra na API. A tela
 * cobra ANTES de gastar uma ida ao servidor; quem manda continua sendo a API.
 */
export const SHIFT_FORCE_REASON_MIN_LENGTH = 10;

/** Os codigos que trazem a lista de bloqueios no corpo. */
const CODIGOS_COM_BLOQUEIOS = new Set([
  "SHIFT_CLOSE_BLOCKED",
  "SHIFT_FORCE_REASON_REQUIRED",
  // Caixa aberto tem codigo proprio desde 03/09/2026 e vem com a MESMA lista:
  // a tela mostra tudo o que ficou em pe, e so nao oferece o gesto de forcar.
  "SHIFT_CLOSE_CASH_OPEN",
]);

function contador(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : 0;
}

/**
 * Devolve os bloqueios quando a recusa e a lista do que falta; `null` para
 * qualquer outro erro (rede, permissao, turno ja fechado). Fail-closed: corpo
 * ilegivel nao vira uma lista inventada — vira `null`, e a tela mostra a
 * mensagem do servidor como sempre mostrou.
 */
export function readShiftCloseBlockers(
  error: unknown,
): ShiftCloseBlockers | null {
  if (typeof error !== "object" || error === null) return null;
  const payload = (error as { payload?: unknown }).payload;
  if (typeof payload !== "object" || payload === null) return null;
  const { code, blockers } = payload as { code?: unknown; blockers?: unknown };
  if (typeof code !== "string" || !CODIGOS_COM_BLOQUEIOS.has(code)) return null;
  if (typeof blockers !== "object" || blockers === null) return null;
  const bruto = blockers as Record<string, unknown>;
  return {
    openCashRegisters: contador(bruto.openCashRegisters),
    openTableSessions: contador(bruto.openTableSessions),
    unsettledBills: contador(bruto.unsettledBills),
    pendingKitchenTickets: contador(bruto.pendingKitchenTickets),
    total: contador(bruto.total),
  };
}

/** O motivo so vale depois de aparado; a API aplica a mesma regra. */
export function forceReasonIsUsable(reason: string): boolean {
  return reason.trim().length >= SHIFT_FORCE_REASON_MIN_LENGTH;
}

/**
 * PODE FORCAR? — a pergunta que decide se o campo de motivo aparece.
 *
 * Caixa aberto e o unico bloqueio que `force` NAO derruba: o servidor recusa
 * com `SHIFT_CLOSE_CASH_OPEN` antes de olhar o motivo. Oferecer o campo ali
 * seria pedir ao gerente uma justificativa que nunca vai ser aceita — e, pior,
 * sugerir que dinheiro nao conferido some com dez caracteres de texto. A saida
 * do caixa e uma so: conferir e fechar o caixa, que tem tela propria.
 *
 * Sem pendencia nenhuma tambem nao ha o que forcar: o botao normal ja fecha.
 */
export function forceIsPossible(
  blockers: ShiftCloseBlockers | null | undefined,
): boolean {
  if (!blockers) return false;
  return blockers.openCashRegisters === 0 && blockers.total > 0;
}
