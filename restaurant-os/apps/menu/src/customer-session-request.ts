import { ShopError } from './api.ts';
import { ENDPOINT_TIMEOUT_MS, fetchJson, HttpRequestFailure, type RuntimeSchema } from './http-contract.ts';

/** Cookies are restricted to first-party customer bootstrap/rotation. Public/PSP requests still omit them. */
let pending: Promise<unknown> = Promise.resolve();
export async function customerSessionRequest<T>(path: string, init: RequestInit, options?: { schema?: RuntimeSchema<T>; signal?: AbortSignal }): Promise<T> {
  const run = () => perform<T>(path, init, options);
  // Browser locks serialize Set-Cookie mutations across tabs. Fallback also serializes this tab.
  if (typeof navigator !== 'undefined' && navigator.locks?.request) return navigator.locks.request('shop:customer-session-cookie:v1', run);
  const request = pending.then(run, run); pending = request.then(() => undefined, () => undefined); return request;
}
async function perform<T>(path: string, init: RequestInit, options?: { schema?: RuntimeSchema<T>; signal?: AbortSignal }): Promise<T> {
  // A lista de rotas que levam o cookie de sessao e a MINIMA: o `otp/verify`
  // saiu junto com a entrada por SMS (D-R3-1; revisao de engenharia da R3, E6).
  if (!/^\/s\/[a-z0-9][a-z0-9-]{1,48}[a-z0-9]\/auth\/(?:password\/(?:login|register)|session\/(?:refresh|logout))$/.test(path) || init.method !== 'POST') throw new TypeError('customer:session-route');
  try {
    return await fetchJson<T>(`/api/public/v1${path}`, {
      ...init, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { accept: 'application/json', 'content-type': 'application/json', ...init.headers, 'x-customer-session-transport': 'cookie-v1' },
    }, { timeoutMs: ENDPOINT_TIMEOUT_MS.auth, signal: options?.signal, schema: options?.schema });
  } catch (error) {
    if (!(error instanceof HttpRequestFailure)) throw error;
    const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {};
    const message = typeof payload.message === 'string' && payload.message.trim() ? payload.message : null;
    const code = typeof payload.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(payload.code) ? payload.code : error.code;
    throw new ShopError(error.status, message ?? error.code, error.retryAfterSeconds, error.kind, code, error.schemaId, message);
  }
}
