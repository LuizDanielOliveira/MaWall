export const CLIENT_ERROR_EVENT = "restaurant-os:client-error";

export type ClientErrorDiagnostic = Readonly<{
  version: 1;
  surface: string;
  failureType: string;
  routeClass: string;
  releaseSha: string;
  fingerprint: string;
}>;

function safeIdentifier(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const normalized = value.replace(/[^a-zA-Z0-9:_-]/g, "").slice(0, 64);
  return normalized || fallback;
}

export function routeClassOf(pathname: string): string {
  const safePath = pathname.split(/[?#]/, 1)[0] ?? "/";
  const parts = safePath.split("/").filter(Boolean);
  if (parts.length === 0) return "/";
  const first = safeIdentifier(parts[0], "route");
  if (["app", "waiter", "platform", "kds", "auth"].includes(first)) {
    const second = safeIdentifier(parts[1], "index");
    return `/${first}/${second}`;
  }
  return `/${first}`;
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
}): ClientErrorDiagnostic {
  const failureType = safeIdentifier(
    input.error instanceof Error ? input.error.name : "UnknownFailure",
    "UnknownFailure",
  );
  const surface = safeIdentifier(input.surface, "unknown");
  const routeClass = routeClassOf(input.pathname ?? "/");
  const releaseSha = /^[0-9a-f]{40}$/i.test(input.releaseSha ?? "")
    ? (input.releaseSha as string).toLowerCase()
    : "local";
  return Object.freeze({
    version: 1,
    surface,
    failureType,
    routeClass,
    releaseSha,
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
