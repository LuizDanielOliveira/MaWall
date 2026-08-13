import type { FloorMap } from "./api";
import {
  deriveRemoteDataState,
  type RemoteDataState,
  type RemoteQuerySignal,
} from "./remote-data-state.ts";

export type FloorMapAuthorityState = RemoteDataState | "known-missing";

type StatusShape = { status?: unknown };
type FloorMapPayload = Record<string, unknown>;

export type FloorMapAuthorityInput = {
  signal: RemoteQuerySignal;
  hasData: boolean;
  online: boolean;
  enabled?: boolean;
  staleAfterMs?: number;
  now?: number;
};

export function isKnownMissingFloorMap(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      (error as StatusShape).status === 404,
  );
}

export class MalformedFloorMapError extends Error {
  readonly kind = "malformed";
  readonly status = 200;
  readonly code = "floor_map_schema_mismatch";

  constructor() {
    super("floor_map_schema_mismatch");
    this.name = "MalformedFloorMapError";
  }
}

/**
 * The active-map endpoint predates the shared runtime schemas. Keep its
 * authority honest here: a syntactically valid JSON object is not a FloorMap
 * unless the identity, version and persisted layout envelope are usable.
 */
export function parseActiveFloorMap(value: unknown): FloorMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MalformedFloorMapError();
  }
  const candidate = value as FloorMapPayload;
  const requiredStrings = [
    candidate.id,
    candidate.tenantId,
    candidate.branchId,
    candidate.name,
    candidate.createdAt,
    candidate.updatedAt,
  ];
  const dataIsRecord = Boolean(
    candidate.data &&
      typeof candidate.data === "object" &&
      !Array.isArray(candidate.data),
  );
  const versionIsValid =
    typeof candidate.version === "number" &&
    Number.isInteger(candidate.version) &&
    candidate.version >= 0;
  const optionalCollectionsAreValid =
    (candidate.areas === undefined || Array.isArray(candidate.areas)) &&
    (candidate.objects === undefined || Array.isArray(candidate.objects));

  if (
    requiredStrings.some(
      (field) => typeof field !== "string" || field.trim().length === 0,
    ) ||
    !versionIsValid ||
    typeof candidate.isActive !== "boolean" ||
    !dataIsRecord ||
    !optionalCollectionsAreValid
  ) {
    throw new MalformedFloorMapError();
  }

  return candidate as FloorMap;
}

/** A 404 is a confirmed absence; every other response keeps HTTP semantics. */
export function deriveFloorMapAuthorityState({
  signal,
  hasData,
  online,
  enabled = true,
  staleAfterMs = 60_000,
  now,
}: FloorMapAuthorityInput): FloorMapAuthorityState {
  if (!enabled) return "unavailable";
  if (signal.isError && isKnownMissingFloorMap(signal.error)) {
    return "known-missing";
  }
  return deriveRemoteDataState({
    signals: [signal],
    hasData,
    isEmpty: false,
    online,
    staleAfterMs,
    now,
  });
}

export function floorMapRemoteState(
  state: FloorMapAuthorityState,
): RemoteDataState {
  return state === "known-missing" ? "ready-empty" : state;
}

export function canCreateFloorMap(
  state: FloorMapAuthorityState,
): state is "known-missing" {
  return state === "known-missing";
}

export class FloorMapAuthorityError extends Error {
  readonly state: FloorMapAuthorityState;

  constructor(state: FloorMapAuthorityState) {
    super(`floor_map_authority_${state}`);
    this.name = "FloorMapAuthorityError";
    this.state = state;
  }
}

/**
 * The sole mutation gate for obtaining a writable floor map. A confirmed map
 * is reused; a new one is created only after an authoritative 404.
 */
export async function resolveWritableFloorMap({
  state,
  activeMap,
  create,
}: {
  state: FloorMapAuthorityState;
  activeMap: FloorMap | null;
  create: () => Promise<FloorMap>;
}): Promise<FloorMap> {
  if (state === "ready" && activeMap) return activeMap;
  if (canCreateFloorMap(state)) return create();
  throw new FloorMapAuthorityError(state);
}
