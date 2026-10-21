const PUBLIC_FAILURE_CODES = new Set([
  "PUBLIC_STORE_UNAVAILABLE",
  "PUBLIC_STORE_CLOSED",
  "PUBLIC_PAYMENT_METHOD_UNAVAILABLE",
  "PUBLIC_FULFILLMENT_UNAVAILABLE",
  "PUBLIC_ORDER_CAPACITY_EXCEEDED",
  "PUBLIC_CHECKOUT_CAPTCHA_REQUIRED",
  "PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH",
  "IDEMPOTENCY_CONFLICT",
  "IDEMPOTENCY_IN_PROGRESS",
  // 02/10/2026: "exigir conta" vale para TODO pedido (decisao D3). Se a
  // filial-sentinela ganhar a chave, o robo precisa dizer isso no alerta em
  // vez de um 401 cru — a correcao e desligar a chave NA SENTINELA.
  "CUSTOMER_SESSION_REQUIRED",
]);
const FAILURE_STAGES = new Set([
  "state-recovery",
  "replay",
  "submit",
  "tracking",
  "cancel",
  "state-clear",
  "heartbeat",
]);

export class SyntheticMonitorError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = "SyntheticMonitorError";
    this.code = code;
    if (PUBLIC_FAILURE_CODES.has(options.businessCode)) {
      this.businessCode = options.businessCode;
    }
  }
}

export function syntheticFailureLog(error) {
  const safe = asSyntheticError(error);
  return {
    event: "synthetic_monitor_failed",
    code: safe.code,
    ...(FAILURE_STAGES.has(safe.stage) ? { stage: safe.stage } : {}),
    ...(PUBLIC_FAILURE_CODES.has(safe.businessCode)
      ? { businessCode: safe.businessCode }
      : {}),
  };
}

export function asSyntheticError(error) {
  if (error instanceof SyntheticMonitorError) return error;
  const causeCode =
    error && typeof error === "object" && typeof error.code === "string"
      ? error.code
      : null;
  return new SyntheticMonitorError(
    causeCode && /^[A-Z0-9_]{1,64}$/.test(causeCode)
      ? causeCode
      : "SYNTHETIC_MONITOR_FAILED",
    "Synthetic monitor failed.",
    { cause: error },
  );
}
