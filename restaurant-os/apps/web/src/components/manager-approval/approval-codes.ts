/*
 * O GERENTE CONFIRMA NO APARELHO DO CAIXA: os codigos do servidor num lugar so
 * (11/11/2026). Os Ajustes do novo pedido e a tela da Conta leem daqui; nenhum
 * dos dois tem mapa proprio. Codigo novo do servidor entra SO aqui, com a
 * frase nos dois idiomas (`managerApproval.<chave>` para a caixa do gerente;
 * cada tela traduz a frase das recusas de ajuste no proprio texto).
 */

/** As acoes que o gerente aprova (`POST /auth/step-up/approve`, contrato 1). */
export const APPROVAL_ACTION = Object.freeze({
  discount: "bill.discount.high",
  fee: "order.delivery_fee.override",
  service: "bill.service.adjust",
});

/** Quem pode aprovar a acao nesta filial (contrato 7.2). */
export type Approver = { id: string; name: string; role: string | null };

/** A frase de quem nao pode aprovar esta acao. */
export type LacksKey = "errLacks" | "errLacksFee" | "errLacksService";

export type MgrError = { key: string; name?: string; minutes?: number; noMfa?: boolean; keepCode?: boolean } | null;

/** As recusas do `POST /auth/step-up/approve` com codigo proprio -> frase da caixa. */
export const MGR_CODES: Readonly<Record<string, string>> = Object.freeze({
  MFA_FACTOR_INVALID: "errCode",
  // Codigo valido ja usado (o mesmo passo de 30 s): nao e erro de digitacao.
  MFA_CODE_ALREADY_USED: "errUsed",
  // Outra aprovacao do mesmo gerente no mesmo instante: o codigo NAO foi gasto.
  APPROVAL_IN_PROGRESS: "errBusy",
  APPROVER_MFA_REQUIRED: "errNoMfa",
  APPROVER_NOT_FOUND: "errGone",
  APPROVAL_AMOUNT_INVALID: "errAmount",
  APPROVAL_ACTION_UNKNOWN: "errAction",
  ACTIVE_BRANCH_REQUIRED: "errBranch",
  APPROVAL_UNAVAILABLE: "errUnavailable",
  // O proprio logado sem o app (step-up do painel).
  MFA_ENROLLMENT_REQUIRED: "errNoMfaSelf",
});

type ErrorLike = { status?: unknown; payload?: unknown; message?: unknown; retryAfterSeconds?: unknown };

function payloadOf(error: unknown): { code?: unknown; retryAfterSeconds?: unknown; reason?: unknown; lock?: unknown } | null {
  const value = (error ?? {}) as ErrorLike;
  return value.payload && typeof value.payload === "object" ? (value.payload as { code?: unknown }) : null;
}

/** O `code` do corpo da recusa (ou nulo). */
export function codeOf(error: unknown): string | null {
  const code = payloadOf(error)?.code;
  return typeof code === "string" ? code : null;
}

/**
 * A recusa do `POST /auth/step-up/approve`, em frase de quem opera: o codigo
 * errado ou ja usado, a aprovacao travada (com o tempo), sem a permissao, sem
 * o app, fora da loja; o resto e a rede. `noMfa` marca o gerente sem o app
 * (a caixa tira ele da escolha e, sem ninguem, diz onde cadastrar).
 */
export function approvalError(error: unknown, name: string, lacksKey: LacksKey = "errLacks", self = false): MgrError {
  const value = (error ?? {}) as ErrorLike;
  const payload = payloadOf(error);
  const code = typeof payload?.code === "string" ? payload.code : "";
  const status = typeof value.status === "number" ? value.status : 0;
  if (self) {
    // O PROPRIO LOGADO (`POST /auth/mfa/step-up`): o codigo errado conta na
    // trava de LOGIN da conta dele (mfa.service registerFailedSecondFactor);
    // travada, 401 ACCOUNT_TEMPORARILY_LOCKED com retryAfterSeconds. O 429 e o
    // teto de 5 por minuto da rota. Nao sao "as aprovacoes".
    if (code === "MFA_FACTOR_INVALID") return { key: "errCodeSelf", name };
    if (code === "ACCOUNT_TEMPORARILY_LOCKED") {
      const raw = typeof payload?.retryAfterSeconds === "number" ? payload.retryAfterSeconds : value.retryAfterSeconds;
      const seconds = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
      return { key: "errSelfLockedFor", name, minutes: Math.max(1, Math.ceil(seconds / 60)) };
    }
    if (status === 429) return { key: "errSelfThrottle", name };
  }
  const known = Object.prototype.hasOwnProperty.call(MGR_CODES, code) ? MGR_CODES[code] : null;
  if (known) return { key: known, name, ...(code === "APPROVER_MFA_REQUIRED" ? { noMfa: true } : {}), ...(code === "APPROVAL_IN_PROGRESS" ? { keepCode: true } : {}) };
  // A trava DIARIA (20 erros em 24 h): o gerente destrava entrando na conta dele; sem minutos.
  if (code === "APPROVALS_TEMPORARILY_LOCKED" && payload?.lock === "DAILY") return { key: "errLockedDaily", name };
  // A trava das APROVACOES (429 `APPROVALS_TEMPORARILY_LOCKED` com
  // `retryAfterSeconds`; a do login do gerente nao sai mais desta rota): os minutos.
  if (code === "APPROVALS_TEMPORARILY_LOCKED" || code === "ACCOUNT_TEMPORARILY_LOCKED" || status === 429 || typeof payload?.retryAfterSeconds === "number") {
    const raw = typeof payload?.retryAfterSeconds === "number" ? payload.retryAfterSeconds : value.retryAfterSeconds;
    const seconds = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
    return seconds ? { key: "errLockedFor", name, minutes: Math.max(1, Math.ceil(seconds / 60)) } : { key: "errLocked" };
  }
  if (code === "APPROVER_LACKS_PERMISSION") return { key: lacksKey, name };
  if (status >= 400 && status < 500 && status !== 408) return { key: "errRefused" };
  return { key: "errNetwork" };
}

/* ------------------- recusas de ajuste (desconto, taxa...) ------------------- */

/** Para onde a recusa leva o foco (a secao dos Ajustes). */
export type AdjustRefusal = "discount" | "disabled" | "surcharge" | "reason" | "fee" | "service";

/**
 * O PONTO UNICO das recusas de ajuste com codigo: codigo -> [grupo, frase
 * propria]. Os Ajustes dizem `novoPedido.adjust.refused.<frase>`; a Conta,
 * `billing.adjustments.refused.<frase>`.
 */
export const ADJUST_CODES: Readonly<Record<string, readonly [AdjustRefusal, string]>> = Object.freeze({
  DISCOUNT_PERCENT_MISMATCH: ["discount", "percentMismatch"],
  DISCOUNT_OVER_ITEMS: ["discount", "overItems"],
  DISCOUNT_INVALID: ["discount", "discount"],
  DISCOUNT_PERCENT_INVALID: ["discount", "discount"],
  BILL_DISCOUNTS_DISABLED: ["disabled", "disabled"],
  SURCHARGE_LIMIT: ["surcharge", "surcharge"],
  SURCHARGE_NAME_RESERVED: ["surcharge", "surchargeReserved"],
  SURCHARGE_NAME_INVALID: ["surcharge", "surcharge"],
  SURCHARGE_AMOUNT_INVALID: ["surcharge", "surcharge"],
  ADJUSTMENT_REASON_REQUIRED: ["reason", "reason"],
  ADJUSTMENT_NOTE_REQUIRED: ["reason", "reason"],
  ADJUSTMENT_NOTE_TOO_LONG: ["reason", "reason"],
  DELIVERY_FEE_INVALID: ["fee", "feeInvalid"],
  SERVICE_PERCENT_INVALID: ["service", "servicePercent"],
  SERVICE_TABLE_ONLY: ["service", "serviceTableOnly"],
});

export function adjustRefusalOf(code: string | null): readonly [AdjustRefusal, string] | null {
  return code && Object.prototype.hasOwnProperty.call(ADJUST_CODES, code) ? ADJUST_CODES[code] : null;
}

/** O porque do `APPROVAL_REQUIRED` (contrato 2.5). */
export type ApprovalReason = "OVER_BRANCH_LIMIT" | "HIGH_AMOUNT" | "NO_DISCOUNT_PERMISSION";
const APPROVAL_REASONS: readonly string[] = ["OVER_BRANCH_LIMIT", "HIGH_AMOUNT", "NO_DISCOUNT_PERMISSION"];

/** O `reason` do `APPROVAL_REQUIRED`, quando o servidor manda um conhecido. */
export function approvalReasonOf(error: unknown): ApprovalReason | undefined {
  const reason = payloadOf(error)?.reason;
  return typeof reason === "string" && APPROVAL_REASONS.includes(reason) ? (reason as ApprovalReason) : undefined;
}

/**
 * Falta o gerente? `invalid` = a aprovacao que veio venceu (ou ja foi usada);
 * `required` = este ajuste precisa dela. `BILL_DISCOUNT_OVER_LIMIT` (servidor
 * antigo) e o limite da filial.
 */
export function approvalVerdict(error: unknown): { why: "invalid" | "required"; reason?: ApprovalReason } | null {
  const code = codeOf(error);
  if (code === "APPROVAL_INVALID") return { why: "invalid" };
  if (code === "BILL_DISCOUNT_OVER_LIMIT") return { why: "required", reason: "OVER_BRANCH_LIMIT" };
  if (code === "APPROVAL_REQUIRED" || code === "MFA_STEP_UP_REQUIRED") return { why: "required", reason: approvalReasonOf(error) };
  return null;
}
