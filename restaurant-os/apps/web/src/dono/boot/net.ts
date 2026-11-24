/**
 * O minimo de rede da partida do app do dono.
 *
 * Nao importa `lib/api.ts`: aquele cliente traz o i18n do painel e o objeto
 * `api` inteiro para o pacote de entrada. Aqui fica so o que a partida usa
 * antes do React (leituras cedo, refresh, logout): `fetch` com cookies, prazo
 * e um erro tipado com os mesmos nomes do cliente HTTP da camada de dados.
 */
import { config } from "../../lib/config";

export type BootErrorKind =
  | "network"
  | "timeout"
  | "unauthorized"
  | "forbidden"
  | "conflict"
  | "rate"
  | "server";

export class BootHttpError extends Error {
  readonly kind: BootErrorKind;
  readonly status: number | null;
  /** Segundos pedidos pelo servidor em `Retry-After`, quando houver. */
  readonly retryAfter: number | null;

  constructor(kind: BootErrorKind, status: number | null, retryAfter: number | null = null) {
    super(`DONO_BOOT_${kind.toUpperCase()}${status ? `_${status}` : ""}`);
    this.name = "BootHttpError";
    this.kind = kind;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Erro de rede ou prazo: nunca prova que a sessao acabou. */
export function isOfflineError(error: unknown): boolean {
  return (
    error instanceof BootHttpError &&
    (error.kind === "network" || error.kind === "timeout")
  );
}

export const BOOT_TIMEOUT_MS = 8_000;

/**
 * ALCANCE DO SERVIDOR, visto por TODA chamada do app (partida e dados): caiu
 * por rede ou prazo = fora de alcance; chegou qualquer resposta = de volta.
 * O `navigator.onLine` mente (Wi-Fi sem internet diz "online").
 */
let reachable = true;
const reachListeners = new Set<() => void>();

export function markReach(next: boolean): void {
  if (reachable === next) return;
  reachable = next;
  for (const listener of reachListeners) listener();
}

export const readReach = (): boolean => reachable;

export function subscribeReach(listener: () => void): () => void {
  reachListeners.add(listener);
  return () => {
    reachListeners.delete(listener);
  };
}

export function apiPath(path: string): string {
  return `${config.apiUrl}${path}`;
}

const CSRF_STORAGE_KEY = "restaurant-os:csrf-token";
const CSRF_COOKIE = "csrf_token";

/** O mesmo token que o painel guarda: sessionStorage primeiro, cookie depois. */
export function csrfHeader(): Record<string, string> {
  let token: string | null;
  try {
    token = window.sessionStorage.getItem(CSRF_STORAGE_KEY);
  } catch {
    token = null;
  }
  if (!token) {
    const match = document.cookie
      .split("; ")
      .find((part) => part.startsWith(`${CSRF_COOKIE}=`));
    token = match ? decodeURIComponent(match.slice(CSRF_COOKIE.length + 1)) : null;
  }
  return token ? { "X-CSRF-Token": token } : {};
}

export function rememberCsrfToken(token: unknown): void {
  if (typeof token !== "string" || token.length === 0) return;
  try {
    window.sessionStorage.setItem(CSRF_STORAGE_KEY, token);
  } catch {
    /* A sessao segue pelo cookie quando o armazenamento esta bloqueado. */
  }
}

export function forgetCsrfToken(): void {
  try {
    window.sessionStorage.removeItem(CSRF_STORAGE_KEY);
  } catch {
    /* Nada a limpar. */
  }
}

function kindForStatus(status: number): BootErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 429) return "rate";
  return "server";
}

function retryAfterSeconds(response: Response): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - Date.now()) / 1000)) : null;
}

/**
 * `fetch` com cookies e prazo. Resposta fora de 2xx vira `BootHttpError` com o
 * tipo; falha de rede vira `network`; prazo estourado vira `timeout`.
 */
export async function bootFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = BOOT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(apiPath(path), {
      ...init,
      credentials: "include",
      signal: controller.signal,
      headers: { Accept: "application/json", ...(init.headers ?? {}) },
    });
  } catch {
    markReach(false);
    throw new BootHttpError(controller.signal.aborted ? "timeout" : "network", null);
  } finally {
    window.clearTimeout(timer);
  }
  markReach(true);
  if (!response.ok) {
    throw new BootHttpError(
      kindForStatus(response.status),
      response.status,
      retryAfterSeconds(response),
    );
  }
  return response;
}

/** Corpo JSON de uma resposta 2xx; corpo ilegivel conta como falha do servidor. */
export async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new BootHttpError("server", response.status);
  }
}
