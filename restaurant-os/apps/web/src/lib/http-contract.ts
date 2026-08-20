export type ApiErrorKind =
  | "auth"
  | "permission"
  | "validation"
  | "conflict"
  | "rate"
  | "network"
  | "timeout"
  | "unavailable"
  | "malformed";

export type EndpointClass = "auth" | "read" | "command" | "long-running";

export const ENDPOINT_TIMEOUT_MS: Readonly<Record<EndpointClass, number>> =
  Object.freeze({
    auth: 10_000,
    read: 12_000,
    command: 25_000,
    "long-running": 60_000,
  });

const SAFE_REQUEST_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-hjkmnp-tv-z]{26}|[0-9a-f]{32,64})$/i;

export type RuntimeSchema<T> = Readonly<{
  /** Stable, versioned identity emitted in diagnostics; never contains data. */
  id: string;
  parse(value: unknown): T;
}>;

export class HttpRequestFailure extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly payload: unknown;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  readonly schemaId: string | null;
  readonly requestId: string | null;

  constructor(
    kind: ApiErrorKind,
    status: number,
    payload: unknown,
    code: string,
    retryAfterSeconds: number | null = null,
    schemaId: string | null = null,
    requestId: string | null = null,
  ) {
    super(code);
    this.name = "HttpRequestFailure";
    this.kind = kind;
    this.status = status;
    this.payload = payload;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    this.schemaId = schemaId;
    this.requestId = requestId;
  }
}

class ResponseDecodeFailure extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "ResponseDecodeFailure";
    this.code = code;
  }
}

export function endpointClassFor(path: string, method: string): EndpointClass {
  const normalizedMethod = method.toUpperCase();
  if (path.startsWith("/auth/")) return "auth";
  if (/\/(?:export|import|rebuild|reconcile)(?:\/|$)/.test(path)) {
    return "long-running";
  }
  return ["GET", "HEAD", "OPTIONS"].includes(normalizedMethod)
    ? "read"
    : "command";
}

export function kindForHttpStatus(status: number): ApiErrorKind {
  if (status === 401) return "auth";
  if (status === 403) return "permission";
  if (status === 409) return "conflict";
  if (status === 429) return "rate";
  if (status >= 500 || status === 408 || status === 425) return "unavailable";
  return "validation";
}

function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mediaType === "application/json" || mediaType.endsWith("+json");
}

function retryAfterSeconds(response: Response): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const when = Date.parse(raw);
  return Number.isFinite(when)
    ? Math.max(0, Math.ceil((when - Date.now()) / 1000))
    : null;
}

function safeResponseRequestId(response: Response): string | null {
  const candidate = response.headers.get("x-request-id")?.trim();
  return candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : null;
}

async function decodeResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.trim().length === 0) {
    if (!response.ok || response.status === 204 || response.status === 205) {
      return null;
    }
    throw new ResponseDecodeFailure("empty_success_body");
  }

  if (!isJsonContentType(response.headers.get("content-type"))) {
    if (!response.ok) return null;
    throw new ResponseDecodeFailure("unexpected_content_type");
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (!response.ok) return null;
    throw new ResponseDecodeFailure("invalid_json");
  }
}

function abortReason(): unknown {
  return typeof DOMException === "function"
    ? new DOMException("Request timed out", "TimeoutError")
    : new Error("Request timed out");
}

function requestScope(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
) {
  const controller = new AbortController();
  let timedOut = false;

  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) abortFromCaller();
  else callerSignal?.addEventListener("abort", abortFromCaller, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(abortReason());
  }, timeoutMs);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    callerAborted: () => callerSignal?.aborted === true,
    cleanup() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", abortFromCaller);
    },
  };
}

type FetchJsonOptions<T> = Readonly<{
  timeoutMs: number;
  signal?: AbortSignal;
  schema?: RuntimeSchema<T>;
  fetcher?: typeof fetch;
  isOnline?: () => boolean;
}>;

/**
 * One JSON request with a real deadline, caller cancellation and a strict
 * response boundary. Error responses may be HTML/empty, but a successful
 * response must be JSON (except 204/205) and satisfy its runtime schema.
 */
export async function fetchJson<T>(
  input: string | URL,
  init: RequestInit,
  options: FetchJsonOptions<T>,
): Promise<T> {
  const scope = requestScope(options.signal, options.timeoutMs);
  const fetcher = options.fetcher ?? fetch;
  const online =
    options.isOnline ?? (() => globalThis.navigator?.onLine !== false);

  try {
    let response: Response;
    try {
      response = await fetcher(input, { ...init, signal: scope.signal });
    } catch {
      const timedOut = scope.timedOut();
      const callerAborted = scope.callerAborted();
      throw new HttpRequestFailure(
        timedOut ? "timeout" : "network",
        0,
        null,
        timedOut
          ? "request_timeout"
          : callerAborted
            ? "request_aborted"
            : online()
              ? "network_failure"
              : "offline",
      );
    }
    const requestId = safeResponseRequestId(response);

    let payload: unknown;
    try {
      payload = await decodeResponse(response);
    } catch (error) {
      if (scope.timedOut() || scope.callerAborted()) {
        throw new HttpRequestFailure(
          scope.timedOut() ? "timeout" : "network",
          0,
          null,
          scope.timedOut() ? "request_timeout" : "request_aborted",
          null,
          null,
          requestId,
        );
      }
      if (error instanceof ResponseDecodeFailure) {
        throw new HttpRequestFailure(
          "malformed",
          response.status,
          null,
          error.code,
          null,
          null,
          requestId,
        );
      }
      throw new HttpRequestFailure(
        "network",
        0,
        null,
        online() ? "response_stream_failure" : "offline",
        null,
        null,
        requestId,
      );
    }

    if (!response.ok) {
      throw new HttpRequestFailure(
        kindForHttpStatus(response.status),
        response.status,
        payload,
        `http_${response.status}`,
        retryAfterSeconds(response),
        null,
        requestId,
      );
    }

    if (!options.schema) return payload as T;
    try {
      return options.schema.parse(payload);
    } catch {
      throw new HttpRequestFailure(
        "malformed",
        response.status,
        null,
        "schema_mismatch",
        null,
        options.schema.id,
        requestId,
      );
    }
  } finally {
    scope.cleanup();
  }
}
