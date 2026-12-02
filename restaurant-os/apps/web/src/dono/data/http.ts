/**
 * CLIENTE HTTP DO APP DO DONO (camada de dados).
 *
 * - `fetch` com cookies, prazo de 8 s por tentativa com `AbortController`
 *   (somado ao sinal de quem chamou, sem `AbortSignal.any`, que o iOS 16 nao
 *   tem), erro tipado com os mesmos nomes da partida (`boot/net.ts`).
 * - Escrita leva `Idempotency-Key` por INTENCAO (quem chama passa a chave;
 *   a nova tentativa da mesma intencao manda a MESMA chave) e o CSRF da casa.
 * - `Retry-After` lido em segundos (numero ou data HTTP).
 * - 401: um refresh compartilhado (`session.refresh`) e repete UMA vez. O
 *   refresh que falha por rede vira erro `network`: nunca leva ao login.
 * - Leitura com `If-None-Match`: 304 volta como `{ notModified: true }` e quem
 *   chamou mantem o dado que ja tem.
 *
 * Nao importa `lib/api.ts` (traz o i18n e o objeto `api` do painel inteiro).
 */
import { BootHttpError, apiPath, csrfHeader, markReach } from "../boot/net";
import { session } from "../boot/session";

export type HttpErrorKind =
  | "network"
  | "timeout"
  | "unauthorized"
  | "forbidden"
  | "conflict"
  | "rate"
  | "server";

export class DonoHttpError extends Error {
  readonly kind: HttpErrorKind;
  readonly status: number | null;
  /** Segundos do `Retry-After`, quando o servidor mandou. */
  readonly retryAfterSec: number | null;
  /** `code` do corpo de erro, quando houver. */
  readonly code: string | null;
  /** Frase pronta para o dono vinda do servidor, quando houver. */
  readonly ownerMessage: string | null;

  constructor(
    kind: HttpErrorKind,
    status: number | null,
    extra: { retryAfterSec?: number | null; code?: string | null; ownerMessage?: string | null } = {},
  ) {
    super(`DONO_HTTP_${kind.toUpperCase()}${status ? `_${status}` : ""}`);
    this.name = "DonoHttpError";
    this.kind = kind;
    this.status = status;
    this.retryAfterSec = extra.retryAfterSec ?? null;
    this.code = extra.code ?? null;
    this.ownerMessage = extra.ownerMessage ?? null;
  }
}

/** Prazo de cada tentativa. */
export const HTTP_TIMEOUT_MS = 8_000;

/** Erro de rede ou prazo: o aparelho esta sem conexao (ou lento demais). */
export function isOfflineError(error: unknown): boolean {
  return error instanceof DonoHttpError && (error.kind === "network" || error.kind === "timeout");
}

/** Converte o erro da partida (`early`) no erro da camada de dados. */
export function fromBootError(error: unknown): unknown {
  if (error instanceof BootHttpError) {
    return new DonoHttpError(error.kind, error.status, { retryAfterSec: error.retryAfter });
  }
  return error;
}

function kindForStatus(status: number): HttpErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 429) return "rate";
  return "server";
}

export function retryAfterSeconds(raw: string | null, nowMs = Date.now()): number | null {
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - nowMs) / 1000)) : null;
}

async function errorFrom(response: Response): Promise<DonoHttpError> {
  let code: string | null = null;
  let ownerMessage: string | null = null;
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown } | null;
    if (body && typeof body.code === "string") code = body.code;
    if (body && typeof body.message === "string" && body.message.trim()) ownerMessage = body.message.trim();
  } catch {
    /* Corpo sem JSON: so o tipo do erro. */
  }
  return new DonoHttpError(kindForStatus(response.status), response.status, {
    retryAfterSec: retryAfterSeconds(response.headers.get("retry-after")),
    code,
    ownerMessage,
  });
}

type Attempt = { method: "GET" | "POST"; path: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal };

/** Uma tentativa: prazo proprio, sinal de quem chamou, erro tipado. */
async function attempt({ method, path, body, headers, signal }: Attempt): Promise<Response> {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, HTTP_TIMEOUT_MS);
  const forward = () => controller.abort();
  signal?.addEventListener("abort", forward, { once: true });
  try {
    const response = await fetch(apiPath(path), {
      method,
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(method === "GET" ? {} : csrfHeader()),
        ...(headers ?? {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    markReach(true);
    return response;
  } catch (error) {
    // Cancelado por quem chamou (TanStack Query): repassa o cancelamento.
    if (signal?.aborted && !timedOut) throw signal.reason ?? error;
    markReach(false);
    throw new DonoHttpError(timedOut ? "timeout" : "network", null);
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}

/** Tentativa com o refresh compartilhado no 401 (uma vez). */
async function send(request: Attempt): Promise<Response> {
  let response = await attempt(request);
  if (response.status === 401) {
    let refreshed: boolean;
    try {
      refreshed = await session.refresh();
    } catch {
      // Refresh sem rede nao prova nada sobre a sessao: e falta de conexao.
      throw new DonoHttpError("network", null);
    }
    if (!refreshed) throw new DonoHttpError("unauthorized", 401);
    response = await attempt(request);
  }
  return response;
}

async function readBody<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new DonoHttpError("server", response.status);
  }
}

export type GetResult<T> =
  | { notModified: false; data: T; etag: string | null }
  | { notModified: true; etag: string | null };

/** Leitura com `If-None-Match` opcional. */
export async function getJson<T>(
  path: string,
  options: { etag?: string | null; signal?: AbortSignal } = {},
): Promise<GetResult<T>> {
  const response = await send({
    method: "GET",
    path,
    signal: options.signal,
    headers: options.etag ? { "If-None-Match": options.etag } : undefined,
  });
  if (response.status === 304) {
    return { notModified: true, etag: response.headers.get("etag") ?? options.etag ?? null };
  }
  if (!response.ok) throw await errorFrom(response);
  return { notModified: false, data: await readBody<T>(response), etag: response.headers.get("etag") };
}

/** Escrita com a chave da intencao (obrigatoria: quem repete manda a mesma). */
export async function postJson<T>(
  path: string,
  body: unknown,
  options: { idempotencyKey: string; signal?: AbortSignal },
): Promise<T> {
  const response = await send({
    method: "POST",
    path,
    body,
    signal: options.signal,
    headers: { "Idempotency-Key": options.idempotencyKey },
  });
  if (!response.ok) throw await errorFrom(response);
  return readBody<T>(response);
}

/** Chave nova de intencao. */
export function newIntentKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return `dono-${crypto.randomUUID()}`;
  return `dono-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
