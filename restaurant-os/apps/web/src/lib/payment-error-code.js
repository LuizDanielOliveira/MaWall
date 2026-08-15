/**
 * O CODIGO do erro de pagamento, e o que a tela deve dizer sobre ele.
 *
 * POR QUE ISTO EXISTE. O backend recusa pagamento por motivos MUITO diferentes
 * — caixa fechado, cobranca Pix pendente, entrega cancelada, comando ainda em
 * execucao, comando com desfecho desconhecido — e a tela do garcom mostrava
 * `error.message` cru para todos eles. O operador com o cliente na frente lia
 * "O comando de pagamento nao esta mais executavel" e nao tinha o que fazer.
 *
 * Reconhecer a FRASE nao serve: ela muda na primeira traducao. O contrato e o
 * `code` do corpo da resposta.
 */

/** Codigos do dominio -> nome da mensagem no catalogo de cada tela. */
const MESSAGE_BY_CODE = {
  CASH_REGISTER_REQUIRED: "cashRegisterRequired",
  PIX_CHARGE_ACTIVE: "pixChargeActive",
  DELIVERY_CANCELLED_PAYMENT_BLOCKED: "deliveryCancelled",
  // O comando ainda esta rodando: repetir a MESMA chave e seguro e correto.
  IDEMPOTENCY_COMMAND_PENDING: "commandPending",
  // Desfecho desconhecido ou ja consumido: reexecutar poderia cobrar duas
  // vezes, entao a saida e conferir a conta antes de tentar de novo.
  IDEMPOTENCY_OUTCOME_UNKNOWN: "commandUnknown",
  IDEMPOTENCY_COMMAND_NOT_EXECUTABLE: "commandUnknown",
  IDEMPOTENCY_COMMAND_FINALIZATION_RACE: "commandUnknown",
  IDEMPOTENCY_RECONCILED_NO_RETRY: "commandReconciled",
  IDEMPOTENCY_FINGERPRINT_MISMATCH: "commandFingerprintMismatch",
  PAYMENT_IDEMPOTENCY_EFFECT_CONFLICT: "commandEffectConflict",
  IDEMPOTENCY_AMBIGUOUS_LIMIT_REACHED: "commandAmbiguousLimit",
  ACTIVE_BRANCH_REQUIRED: "activeBranchRequired",
  IDEMPOTENCY_KERNEL_UNAVAILABLE: "kernelUnavailable",
};

/** Le o `code` do corpo do erro, sem depender do texto da mensagem. */
export function paymentErrorCode(error) {
  const payload = error?.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const code = payload.code;
  return typeof code === "string" && code.trim() ? code.trim() : null;
}

/**
 * Nome da mensagem para o codigo do erro, ou `null` quando o backend nao
 * classificou o motivo — nesse caso a tela cai na mensagem do servidor, que e
 * a informacao mais especifica disponivel.
 */
export function paymentErrorMessageName(error) {
  const code = paymentErrorCode(error);
  return code ? (MESSAGE_BY_CODE[code] ?? null) : null;
}

/**
 * "Nao ha caixa aberto nesta filial."
 *
 * Isto NAO e um beco: e uma pergunta. Quem recebe este codigo deve oferecer a
 * escolha (abrir o caixa ou guardar na carteira com um motivo), nunca encerrar
 * a tentativa numa frase vermelha. Mora aqui, e nao duplicado em cada tela,
 * porque o PDV e o app do garcom precisam responder a mesma coisa.
 */
export function isCashRegisterRequired(error) {
  return paymentErrorCode(error) === "CASH_REGISTER_REQUIRED";
}

/** Codigos classificados, para os testes de contrato das telas. */
export function classifiedPaymentErrorCodes() {
  return Object.keys(MESSAGE_BY_CODE);
}
