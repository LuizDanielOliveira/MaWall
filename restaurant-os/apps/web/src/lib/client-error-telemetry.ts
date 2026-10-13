export const CLIENT_ERROR_EVENT = "restaurant-os:client-error";

const SAFE_SURFACES = new Set(["application", "i18n-bootstrap", "bootstrap", "lazy-route", "delivery-map"]);
const SAFE_FAILURES = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "ApiError", "HttpRequestFailure"]);
const SAFE_SECTIONS = new Set(["orders", "tables", "cash", "billing", "payments", "checkout", "sell", "menu", "inventory", "customers", "reports", "settings", "integrations", "delivery", "reservations", "help", "alerts", "ai", "sinapse", "profile", "accounts", "login", "set-password", "reset-password"]);
export const SUPPORT_ERROR_CODES = new Set([
  "MFA_ENROLLMENT_REQUIRED", "MFA_STEP_UP_REQUIRED", "PAYMENT_ATTENTION_UNAVAILABLE",
  "REFUND_INTENT_SERVICE_UNAVAILABLE", "MERCADOPAGO_POINT_UNKNOWN_STATE", "INTEGRATION_CONNECTION_INACTIVE",
  "INTEGRATION_HTTP_CIRCUIT_OPEN", "INTEGRATION_HTTP_DEADLINE_EXCEEDED", "network_failure", "request_timeout",
  "http_401", "http_403", "http_409", "http_429", "http_500", "http_502", "http_503", "http_504",
]);

export type ClientErrorDiagnostic = Readonly<{
  version: 1;
  surface: string;
  failureType: string;
  routeClass: string;
  releaseSha: string;
  fingerprint: string;
  occurredAt: string;
  errorCode: string | null;
  requestReference: string | null;
}>;

function ownData(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return undefined;
  try { return Object.getOwnPropertyDescriptor(value, key)?.value; } catch { return undefined; }
}

export function routeClassOf(pathname: string): string {
  const safePath = pathname.split(/[?#]/, 1)[0] ?? "/";
  const parts = safePath.split("/").filter(Boolean);
  if (parts.length === 0) return "/";
  const first = parts[0] ?? "route";
  if (["app", "waiter", "platform", "kds", "auth"].includes(first)) {
    const second = !parts[1] ? "index" : SAFE_SECTIONS.has(parts[1]) ? parts[1] : "other";
    return `/${first}/${second}`;
  }
  return ["login", "signup", "reset-password", "forgot-password"].includes(first) ? `/${first}` : "/public";
}

function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildClientErrorDiagnostic(input: {
  surface: string;
  error: unknown;
  pathname?: string;
  releaseSha?: string;
  now?: number;
}): ClientErrorDiagnostic {
  let errorName: unknown;
  try { errorName = input.error instanceof Error ? input.error.name : null; } catch { errorName = null; }
  const failureType = typeof errorName === "string" && SAFE_FAILURES.has(errorName) ? errorName : "UnknownFailure";
  const surface = SAFE_SURFACES.has(input.surface) ? input.surface : "unknown";
  const routeClass = routeClassOf(input.pathname ?? "/");
  const releaseSha = /^[0-9a-f]{40}$/i.test(input.releaseSha ?? "")
    ? (input.releaseSha as string).toLowerCase()
    : "local";
  const payloadCode = ownData(ownData(input.error, "payload"), "code");
  const transportCode = ownData(input.error, "code");
  const candidateCode = typeof payloadCode === "string" && SUPPORT_ERROR_CODES.has(payloadCode) ? payloadCode : transportCode;
  const errorCode = typeof candidateCode === "string" && SUPPORT_ERROR_CODES.has(candidateCode) ? candidateCode : null;
  const requestId = ownData(input.error, "requestId");
  const requestReference = typeof requestId === "string" &&
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-hjkmnp-tv-z]{26}|[0-9a-f]{32,64})$/i.test(requestId)
    ? `request:…${requestId.slice(-8).toLowerCase()}` : null;
  const timestamp = Number.isFinite(input.now) ? (input.now as number) : Date.now();
  const occurredAt = Math.abs(timestamp) <= 8.64e15 ? new Date(timestamp).toISOString() : new Date(0).toISOString();
  return Object.freeze({
    version: 1,
    surface,
    failureType,
    routeClass,
    releaseSha,
    occurredAt,
    errorCode,
    requestReference,
    fingerprint: shortHash(
      [surface, failureType, routeClass, releaseSha].join("|"),
    ),
  });
}

function compiledReleaseSha(): string {
  try {
    // Vite replaces this exact expression with the published commit at build time.
    return import.meta.env.VITE_APP_COMMIT ?? "";
  } catch {
    return "";
  }
}

/** Emits only an allowlisted diagnostic. Error message, stack and URL query
 * never leave the boundary, so cart, token and customer PII cannot hitchhike. */
export function reportClientError(
  error: unknown,
  surface: string,
): ClientErrorDiagnostic {
  const diagnostic = buildClientErrorDiagnostic({
    error,
    surface,
    pathname: typeof window === "undefined" ? "/" : window.location.pathname,
    releaseSha: compiledReleaseSha(),
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CLIENT_ERROR_EVENT, { detail: diagnostic }),
    );
    window.performance?.mark?.("restaurant-os-client-error", {
      detail: diagnostic,
    });
  }
  // The structured event is the collection boundary; this log remains useful
  // before OBS-01 wires a remote sink and deliberately excludes the Error.
  console.error("[restaurant-os:client-error]", diagnostic);
  return diagnostic;
}
