export type RemoteDataState =
  | "initial-loading"
  | "ready-empty"
  | "ready"
  | "stale-refetch"
  | "offline-stale"
  | "failed"
  | "unavailable";

export type RemoteQuerySignal = {
  isLoading?: boolean;
  isFetching?: boolean;
  isError?: boolean;
  isSuccess?: boolean;
  isPlaceholderData?: boolean;
  dataUpdatedAt?: number;
  error?: unknown;
};

export type RemoteDataStateInput = {
  signals: RemoteQuerySignal[];
  /** True only when every datum needed to render the surface is known. */
  hasData: boolean;
  /** Empty is meaningful only after every authoritative request succeeds. */
  isEmpty: boolean;
  online: boolean;
  unavailable?: boolean;
  staleAfterMs?: number;
  now?: number;
};

type ErrorShape = {
  kind?: unknown;
  status?: unknown;
  code?: unknown;
};

const AVAILABILITY_KINDS = new Set(["network", "timeout", "malformed"]);
const TRANSIENT_HTTP_STATUSES = new Set([408, 425, 429]);

/** Permission/validation/conflict failures are not service outages. */
export function isRemoteAvailabilityError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as ErrorShape;
  if (typeof candidate.status === "number") {
    if (TRANSIENT_HTTP_STATUSES.has(candidate.status)) return true;
    if (candidate.status >= 500) return true;
    // A resposta HTTP e autoritativa mesmo quando o proxy devolveu HTML ou
    // outro corpo invalido. Em particular, 401/403 precisam revogar o cache.
    if (candidate.status >= 400) return false;
  }
  if (
    typeof candidate.kind === "string" &&
    AVAILABILITY_KINDS.has(candidate.kind)
  ) {
    return true;
  }
  return false;
}

export function oldestRemoteUpdate(signals: RemoteQuerySignal[]): number {
  const updates = signals
    .map((signal) => signal.dataUpdatedAt ?? 0)
    .filter((updatedAt) => updatedAt > 0);
  return updates.length > 0 ? Math.min(...updates) : 0;
}

/**
 * A single source of truth for remote UI state. Realtime connectivity is
 * deliberately absent: an open socket never certifies a REST read.
 */
export function deriveRemoteDataState({
  signals,
  hasData,
  isEmpty,
  online,
  unavailable = false,
  staleAfterMs,
  now = Date.now(),
}: RemoteDataStateInput): RemoteDataState {
  const relevant = signals.length > 0 ? signals : [{}];
  const hasError = relevant.some((signal) => signal.isError);
  const fetching = relevant.some(
    (signal) => signal.isFetching || signal.isLoading,
  );
  const placeholder = relevant.some((signal) => signal.isPlaceholderData);
  const allSucceeded = relevant.every((signal) => signal.isSuccess);
  const availabilityFailure = relevant.some(
    (signal) => signal.isError && isRemoteAvailabilityError(signal.error),
  );
  const authoritativeFailure = relevant.some(
    (signal) => signal.isError && !isRemoteAvailabilityError(signal.error),
  );
  const updatedAt = oldestRemoteUpdate(relevant);
  const expired = Boolean(
    hasData && staleAfterMs && updatedAt > 0 && now - updatedAt > staleAfterMs,
  );

  // Any authoritative response wins over cache. This includes revoked access,
  // removed resources, validation and conflicts. A mixed multi-query surface
  // also fails closed when even one source returned such a verdict.
  if (authoritativeFailure) return "failed";

  if (hasData) {
    if (!online) return "offline-stale";
    // A healthy background poll does not revoke the last confirmed authority.
    // Only availability failures may preserve an errored cached payload.
    if (availabilityFailure || placeholder || expired) return "stale-refetch";
    if (allSucceeded && isEmpty) return "ready-empty";
    return "ready";
  }

  if (!online || unavailable || availabilityFailure) return "unavailable";
  if (hasError) return "failed";
  if (fetching || !allSucceeded) return "initial-loading";
  return isEmpty ? "ready-empty" : "ready";
}

export function isRemoteAuthorityKnown(state: RemoteDataState): boolean {
  return state === "ready" || state === "ready-empty";
}

export type RetryGate = {
  run: (operation: () => Promise<unknown> | unknown) => Promise<void>;
  pending: () => boolean;
};

/** Collapses double clicks into the same retry without clearing cached data. */
export function createRetryGate(): RetryGate {
  let current: Promise<void> | null = null;
  return {
    run(operation) {
      if (current) return current;
      current = Promise.resolve()
        .then(operation)
        .then(() => undefined)
        .finally(() => {
          current = null;
        });
      return current;
    },
    pending: () => current !== null,
  };
}
