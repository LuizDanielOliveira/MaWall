import { ApiError } from "./api-error.ts";

/**
 * UM tradutor de erro para as telas de operacao.
 *
 * O que estava errado: ~30 sites faziam `error instanceof Error ? error.message
 * : fallback`, e a `message` de um ApiError e, por construcao, ou a frase do
 * servidor ou "Erro HTTP {{status}} em {{path}}" — um caminho de endpoint num
 * alerta vermelho, na tela de quem esta fechando uma conta. O painel de contas
 * ainda casava a frase do servidor por SUBSTRING ("ja fechada", "producao"):
 * qualquer mudanca de texto no servidor derrubava a traducao sem aviso.
 *
 * A politica aqui e diferente da do auth (`auth-error-message.js`), e de
 * proposito: no login, ler a mensagem remota e oraculo; na operacao, a recusa
 * do servidor E copy de operador ("Informe o motivo do desconto."). Entao a
 * ordem e: codigo estruturado → frase do servidor quando ela e frase de gente
 * (4xx, curta, sem cara de diagnostico) → copy por status → fallback da tela.
 * Nunca `error.message`, nunca "Erro HTTP ... em /path".
 */
export type OperatorTranslate = (
  key: string,
  values?: Record<string, unknown>,
) => string;

const SERVER_CODE = /^[A-Z][A-Z0-9_]{2,63}$/;
const CODE_KEY_PREFIX = "operatorErrors.codes.";
const MAX_SERVER_MESSAGE = 240;
/** Cara de diagnostico: endpoint, HTTP, stack, JSON, varias linhas. */
const TECHNICAL = /\bHTTP\b|https?:\/\/|\/[a-z0-9-]+\/[a-z0-9-]|\bstatusCode\b|\bat\s+[\w.]+\s*\(|\n|[{}[\]<>]|\berror:|\bException\b/i;

function payloadOf(error: ApiError): Record<string, unknown> | null {
  const payload = error.payload;
  return payload !== null && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null;
}

/** `code` estruturado do servidor, ou null. Nunca o `http_<status>` do transporte. */
export function serverErrorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const code = payloadOf(error)?.code;
  return typeof code === "string" && SERVER_CODE.test(code) ? code : null;
}

/**
 * Um campo NUMERICO inteiro e nao negativo do corpo estruturado do servidor
 * (ex.: `line` de uma recusa de CSV), ou null. So numero: nunca uma string do
 * corpo, para nenhuma tela interpolar texto do servidor por este caminho.
 */
export function serverErrorInteger(
  error: unknown,
  field: string,
): number | null {
  if (!(error instanceof ApiError)) return null;
  const value = payloadOf(error)?.[field];
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

/** Frase do servidor quando ela e frase de gente: 4xx, curta, sem cara de diagnostico. */
export function serverOperatorPhrase(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status < 400 || error.status >= 500) return null;
  // Primeiro o `message` do corpo; sem corpo utilizavel, a frase que o
  // transporte ja escolheu para a ApiError (que e o mesmo `message` do corpo
  // quando ele existe, ou o texto da resposta). O filtro abaixo e o que
  // impede "Erro HTTP 500 em /bills/1" e HTML de gateway de passarem.
  const raw = payloadOf(error)?.message;
  const message = Array.isArray(raw)
    ? raw.filter((part) => typeof part === "string").join(" ")
    : typeof raw === "string"
      ? raw
      : error.message;
  if (!message) return null;
  const trimmed = message.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SERVER_MESSAGE) return null;
  if (TECHNICAL.test(trimmed)) return null;
  return trimmed;
}

function translated(t: OperatorTranslate, key: string, values?: Record<string, unknown>) {
  try {
    const copy = t(key, values);
    return typeof copy === "string" && copy.trim().length > 0 && copy !== key
      ? copy
      : null;
  } catch {
    return null;
  }
}

function copyKeyForStatus(status: number): string | null {
  if (status === 401) return "api.errors.sessionExpired";
  if (status === 403) return "api.errors.forbidden";
  if (status === 404) return "api.errors.notFound";
  if (status === 409) return "api.errors.conflict";
  if (status === 429) return "api.errors.tooManyRequests";
  return null;
}

/**
 * Para modulos sem `useTranslation` (utils e funcoes de modulo): embrulha o
 * `i18n.t` global no contrato de traducao deste tradutor.
 */
export function i18nTranslate(i18n: {
  t: (key: string, options?: Record<string, unknown>) => unknown;
}): OperatorTranslate {
  return (key, values) => String(i18n.t(key, values ?? {}));
}

export function operatorErrorMessage(
  error: unknown,
  t: OperatorTranslate,
  fallback: string,
): string {
  if (!(error instanceof ApiError)) return fallback;

  // 1. Codigo estruturado vence tudo — inclusive um 503 com codigo proprio.
  const code = serverErrorCode(error);
  if (code) {
    const values: Record<string, unknown> = {};
    if (error.retryAfterSeconds != null) {
      values.retryAfterSeconds = error.retryAfterSeconds;
      values.retryAfterMinutes = Math.max(1, Math.ceil(error.retryAfterSeconds / 60));
    }
    const payload = payloadOf(error);
    if (payload && typeof payload.retryAfterSeconds === "number") {
      values.retryAfterSeconds = payload.retryAfterSeconds;
      values.retryAfterMinutes = Math.max(1, Math.ceil(payload.retryAfterSeconds / 60));
    }
    const copy = translated(t, `${CODE_KEY_PREFIX}${code}`, values);
    if (copy) return copy;
  }

  // 2. Transporte: rede, timeout, resposta incompativel.
  if (error.kind === "network") return translated(t, "api.errors.network") ?? fallback;
  if (error.kind === "timeout") return translated(t, "api.errors.timeout") ?? fallback;
  if (error.kind === "malformed") return translated(t, "api.errors.malformed") ?? fallback;
  // 3. 5xx, 408 e 425 sao "indisponivel" por construcao (kindForHttpStatus):
  //    a frase do gateway nunca chega ao operador.
  if (error.kind === "unavailable") {
    return translated(t, "api.errors.unavailable") ?? fallback;
  }

  // 4. Frase de operador do servidor (4xx, curta, sem cara de diagnostico).
  const phrase = serverOperatorPhrase(error);
  if (phrase) return phrase;

  // 5. Copy por status; 6. fallback da tela.
  const statusKey = copyKeyForStatus(error.status);
  return (statusKey && translated(t, statusKey)) ?? fallback;
}
