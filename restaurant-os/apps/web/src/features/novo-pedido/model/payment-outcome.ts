/*
 * O RECEBIMENTO SEM RESPOSTA (critico A2, 09/11/2026).
 *
 * O pagamento pode ter entrado mesmo quando a resposta se perde: sem rede, com
 * tempo esgotado, com 5xx, com o comando ainda rodando no servidor. Antes, todo
 * erro que nao era "caixa fechado" virava "O pagamento nao passou", e o X ou o
 * "Cobrar depois" pousava "Falta receber" numa conta ja PAGA: o caixa passava
 * de novo na maquininha e o cliente pagava duas vezes.
 *
 * Agora o erro e julgado em tres:
 * - `wallet`: sem caixa aberto, a pergunta da carteira (como antes);
 * - `refused`: recusa definitiva (4xx com motivo): o pagamento NAO entrou;
 * - `check`: incerto, ou "esta conta ja esta paga". Antes de afirmar qualquer
 *   coisa, a tela rele a conta (`paymentFate`): paga ou coberta e recebido;
 *   senao, "Tentar de novo" repete o MESMO corpo com a MESMA chave, e o
 *   servidor devolve o recibo se o primeiro gravou.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type PaymentVerdict =
  | { kind: "wallet" }
  | { kind: "check" }
  | { kind: "refused" };

type ErrorLike = { status?: unknown; payload?: unknown };

function codeOf(error: ErrorLike): string | null {
  const payload = error.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const code = (payload as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/** O comando pode ter rodado (ou a conta ja esta paga): a conta decide. */
const CHECK_CODES = new Set([
  "BILL_ALREADY_PAID",
  "IDEMPOTENCY_COMMAND_PENDING",
  "IDEMPOTENCY_KERNEL_UNAVAILABLE",
]);

export function classifyPaymentError(error: unknown): PaymentVerdict {
  const value = (error ?? {}) as ErrorLike;
  const code = codeOf(value);
  if (code === "CASH_REGISTER_REQUIRED") return { kind: "wallet" };
  if (code && CHECK_CODES.has(code)) return { kind: "check" };
  const status = typeof value.status === "number" ? value.status : 0;
  if (!status || status >= 500 || status === 408 || status === 429) return { kind: "check" };
  return { kind: "refused" };
}

/** O que a conta relida mostra (o `Bill` da API, so o que importa aqui). */
export type BillReading = {
  status: string;
  totalCents: number;
  paidCents: number;
  payments?: ReadonlyArray<{
    method: string;
    amountCents: number;
    tenderedCents?: number | null;
    reversals?: ReadonlyArray<unknown> | null;
  }> | null;
};

export type PaymentFate =
  /**
   * Paga ou coberta. `ours`: um pagamento vivo tem a forma e o valor desta
   * tentativa (o dinheiro com excedente grava o aplicado e o entregue; o
   * corpo leva o entregue). Sem ele, alguem ja recebeu por outro caminho.
   */
  | { kind: "received"; ours: boolean }
  /** Ainda deve: o recebimento desta tela nao entrou (ou ainda nao entrou). */
  | { kind: "due"; remainingCents: number }
  /** Cancelada no meio: nao ha o que receber. */
  | { kind: "cancelled" };

export function paymentFate(
  bill: BillReading,
  attempt: { method: string; amountCents: number } | null,
): PaymentFate {
  if (bill.status === "CANCELLED") return { kind: "cancelled" };
  const remainingCents = Math.max(0, bill.totalCents - bill.paidCents);
  const covered = bill.status === "PAID" || bill.status === "CLOSED" || remainingCents === 0;
  if (!covered) return { kind: "due", remainingCents };
  const ours = attempt
    ? (bill.payments ?? []).some(
        (payment) =>
          payment.method === attempt.method &&
          (payment.amountCents === attempt.amountCents ||
            payment.tenderedCents === attempt.amountCents) &&
          !payment.reversals?.length,
      )
    : false;
  return { kind: "received", ours };
}
