export type RemoteDataState =
  | "initial-loading"
  | "ready-empty"
  | "ready"
  | "stale-refetch"
  | "offline-stale"
  | "failed"
  | "unavailable"
  /**
   * Permissao negada (403) e um VEREDITO, nao uma falha de servidor. Ate
   * 02/09/2026 caia em "failed" e a tela oferecia "tentar de novo" para um
   * laco que jamais teria sucesso; o operador concluia que o sistema estava
   * quebrado quando o que faltava era permissao. Sem botao de repetir.
   */
  | "forbidden";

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

export type RemoteDataSourceState = {
  state: RemoteDataState;
  updatedAt?: number;
  enabled?: boolean;
};

export type AggregatedRemoteDataState = {
  state: RemoteDataState;
  updatedAt: number;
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

/**
 * 403 e o unico status que vira "forbidden". 401 continua "failed": sessao
 * expirada tem tratamento proprio na camada de auth, e um refetch depois da
 * renovacao do token PODE ter sucesso — o oposto de uma permissao que falta.
 */
export function isRemoteForbiddenError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as ErrorShape;
  return candidate.status === 403;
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
  const forbiddenFailure = relevant.some(
    (signal) => signal.isError && isRemoteForbiddenError(signal.error),
  );
  const updatedAt = oldestRemoteUpdate(relevant);
  const expired = Boolean(
    hasData && staleAfterMs && updatedAt > 0 && now - updatedAt > staleAfterMs,
  );
  // "Fresco" exige autoridade declarada E confirmada: janela staleAfterMs
  // explicita, dataUpdatedAt real (> 0) e relogio dentro da janela. Faltando
  // qualquer uma das tres, o refetch em voo segue rebaixando (fail-closed).
  const fresh = Boolean(
    staleAfterMs && updatedAt > 0 && now - updatedAt <= staleAfterMs,
  );

  // Any authoritative response wins over cache. This includes revoked access,
  // removed resources, validation and conflicts. A mixed multi-query surface
  // also fails closed when even one source returned such a verdict.
  // Permissao negada ganha do cache pela mesma razao: e resposta autoritativa.
  // E ganha de "failed" porque, com um 403 na mesa, repetir nao muda nada.
  if (forbiddenFailure) return "forbidden";
  if (authoritativeFailure) return "failed";

  if (hasData) {
    if (!online) return "offline-stale";
    // Um poll de fundo saudavel nao revoga a ultima autoridade confirmada:
    // dado DENTRO da janela declarada continua "ready" durante o refetch.
    // Sem janela declarada, sem timestamp confirmado ou fora da janela, o
    // cache e util mas nao e a resposta ao pedido atual — fica exposto como
    // stale ate o pedido assentar, mesmo sem marca de placeholder.
    if (availabilityFailure || placeholder || expired || (fetching && !fresh)) {
      return "stale-refetch";
    }
    if (allSucceeded && isEmpty) return "ready-empty";
    return "ready";
  }

  if (!online || unavailable || availabilityFailure) return "unavailable";
  if (hasError) return "failed";
  if (fetching || !allSucceeded) return "initial-loading";
  return isEmpty ? "ready-empty" : "ready";
}

const REMOTE_STATE_SEVERITY: Record<RemoteDataState, number> = {
  ready: 0,
  "ready-empty": 0,
  "initial-loading": 1,
  "stale-refetch": 2,
  "offline-stale": 3,
  unavailable: 4,
  failed: 5,
  // Acima de "failed": entre fontes agregadas, o veredito de permissao e o que
  // o operador precisa ler primeiro — repetir a falha ao lado nao devolve o
  // acesso que falta.
  forbidden: 6,
};

/**
 * Aggregates independent authorities without allowing a healthy source to
 * hide a failed one. The oldest confirmation is reported because a shell
 * timestamp may never imply that every source is newer than it really is.
 */
export function aggregateRemoteDataSources(
  sources: RemoteDataSourceState[],
): AggregatedRemoteDataState | null {
  const enabled = sources.filter((source) => source.enabled !== false);
  if (enabled.length === 0) return null;

  const state = enabled.reduce<RemoteDataState>((worst, source) => {
    if (REMOTE_STATE_SEVERITY[source.state] > REMOTE_STATE_SEVERITY[worst]) {
      return source.state;
    }
    if (
      REMOTE_STATE_SEVERITY[source.state] === REMOTE_STATE_SEVERITY[worst] &&
      worst === "ready-empty" &&
      source.state === "ready"
    ) {
      return "ready";
    }
    return worst;
  }, enabled[0]?.state ?? "unavailable");
  const confirmations = enabled
    .map((source) => source.updatedAt ?? 0)
    .filter((updatedAt) => Number.isFinite(updatedAt) && updatedAt > 0);

  return {
    state,
    updatedAt: confirmations.length > 0 ? Math.min(...confirmations) : 0,
  };
}

export function isRemoteAuthorityKnown(state: RemoteDataState): boolean {
  return state === "ready" || state === "ready-empty";
}

export function isRemoteDataRenderable(state: RemoteDataState): boolean {
  return (
    isRemoteAuthorityKnown(state) ||
    state === "stale-refetch" ||
    state === "offline-stale"
  );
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
