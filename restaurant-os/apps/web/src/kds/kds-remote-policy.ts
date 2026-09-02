type KdsRemoteState =
  | "initial-loading"
  | "ready-empty"
  | "ready"
  | "stale-refetch"
  | "offline-stale"
  | "failed"
  | "unavailable"
  // Permissao negada bloqueia igual a falha: nenhum comando sai sem autoridade.
  | "forbidden";

export type KdsMutationPolicy = "authoritative" | "offline-queue" | "blocked";

/**
 * Offline work is an explicit, narrow KDS capability. Only an actual browser
 * offline state with a validated identity scope may enqueue the four
 * allowlisted ticket transitions. REST/proxy failures never grant that mode,
 * and direct partner notifications always require authoritative data.
 */
export function resolveKdsMutationPolicy({
  remoteState,
  offlineScopeAvailable,
  demo,
}: {
  remoteState: KdsRemoteState;
  offlineScopeAvailable: boolean;
  demo: boolean;
}): KdsMutationPolicy {
  if (demo || remoteState === "ready" || remoteState === "ready-empty") {
    return "authoritative";
  }
  if (remoteState === "offline-stale" && offlineScopeAvailable) {
    return "offline-queue";
  }
  return "blocked";
}
