export const HEARTBEAT_AUTHORITY_VERSION = 1;
export const HEARTBEAT_ORDERING_STATUS = "SERIALIZED_DURABLE_OBJECT_SQLITE_V1";
export const SYNTHETIC_HEARTBEAT_SOURCE = "synthetic-monitor";

const COMMAND_KEYS = Object.freeze([
  "heartbeat",
  "receivedAt",
  "streamId",
  "version",
]);
const HEARTBEAT_KEYS = Object.freeze([
  "code",
  "environment",
  "observedAt",
  "releaseSha",
  "source",
  "stage",
  "status",
]);
const RESULT_KEYS = Object.freeze([
  "disposition",
  "heartbeat",
  "orderingStatus",
  "version",
]);
const SNAPSHOT_KEYS = Object.freeze([
  "code",
  "environment",
  "lastSuccessAt",
  "observedAt",
  "orderingStatus",
  "receivedAt",
  "releaseSha",
  "sequence",
  "source",
  "stage",
  "status",
  "streamId",
  "version",
]);
const RESULT_DISPOSITIONS = new Set([
  "accepted",
  "conflict",
  "duplicate",
  "regressed",
]);
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_ENVIRONMENT = /^(?:production|staging)$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const STAGES = new Set([
  "state-recovery",
  "submit",
  "replay",
  "tracking",
  "cancel",
  "state-clear",
  "heartbeat",
]);

export function heartbeatStreamId(environment) {
  if (!SAFE_ENVIRONMENT.test(environment ?? "")) {
    throw authorityError("HEARTBEAT_AUTHORITY_ENVIRONMENT_INVALID");
  }
  return `${environment}:${SYNTHETIC_HEARTBEAT_SOURCE}`;
}

export function normalizeAuthorityCommand(value, expectedStreamId) {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, COMMAND_KEYS) ||
    value.version !== HEARTBEAT_AUTHORITY_VERSION ||
    value.streamId !== expectedStreamId ||
    !isCanonicalInstant(value.receivedAt) ||
    !isRecord(value.heartbeat) ||
    !hasExactKeys(value.heartbeat, HEARTBEAT_KEYS)
  ) {
    throw authorityError("HEARTBEAT_AUTHORITY_COMMAND_INVALID");
  }

  const heartbeat = value.heartbeat;
  if (
    heartbeat.source !== SYNTHETIC_HEARTBEAT_SOURCE ||
    value.streamId !== heartbeatStreamId(heartbeat.environment) ||
    !isCanonicalInstant(heartbeat.observedAt) ||
    !new Set(["healthy", "failed"]).has(heartbeat.status) ||
    !SHA_40.test(heartbeat.releaseSha ?? "") ||
    (heartbeat.status === "healthy" && heartbeat.code !== null) ||
    (heartbeat.status === "failed" && !SAFE_CODE.test(heartbeat.code ?? "")) ||
    (heartbeat.stage !== null && !STAGES.has(heartbeat.stage))
  ) {
    throw authorityError("HEARTBEAT_AUTHORITY_COMMAND_INVALID");
  }

  return Object.freeze({
    version: HEARTBEAT_AUTHORITY_VERSION,
    streamId: value.streamId,
    receivedAt: value.receivedAt,
    heartbeat: Object.freeze({
      source: heartbeat.source,
      environment: heartbeat.environment,
      observedAt: heartbeat.observedAt,
      status: heartbeat.status,
      releaseSha: heartbeat.releaseSha,
      code: heartbeat.code,
      stage: heartbeat.stage,
    }),
  });
}

export function decideHeartbeatAcceptance(command, previous) {
  const normalized = normalizeAuthorityCommand(command, command?.streamId);
  if (previous === null) {
    return accepted(normalized, null);
  }
  assertAuthoritySnapshot(previous, normalized.streamId);

  const incomingAt = Date.parse(normalized.heartbeat.observedAt);
  const previousAt = Date.parse(previous.observedAt);
  if (incomingAt < previousAt) return result("regressed", previous);
  if (incomingAt > previousAt) return accepted(normalized, previous);
  return result(
    sameHeartbeat(normalized.heartbeat, previous) ? "duplicate" : "conflict",
    previous,
  );
}

export function assertAuthorityResult(value, expectedStreamId) {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, RESULT_KEYS) ||
    value.version !== HEARTBEAT_AUTHORITY_VERSION ||
    value.orderingStatus !== HEARTBEAT_ORDERING_STATUS ||
    !RESULT_DISPOSITIONS.has(value.disposition)
  ) {
    throw authorityError("HEARTBEAT_AUTHORITY_RESULT_INVALID");
  }
  assertAuthoritySnapshot(value.heartbeat, expectedStreamId);
  return value;
}

export function assertAuthoritySnapshot(value, expectedStreamId) {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, SNAPSHOT_KEYS) ||
    value.version !== HEARTBEAT_AUTHORITY_VERSION ||
    value.orderingStatus !== HEARTBEAT_ORDERING_STATUS ||
    value.streamId !== expectedStreamId ||
    value.source !== SYNTHETIC_HEARTBEAT_SOURCE ||
    value.streamId !== heartbeatStreamId(value.environment) ||
    !Number.isSafeInteger(value.sequence) ||
    value.sequence < 1 ||
    !isCanonicalInstant(value.receivedAt) ||
    !isCanonicalInstant(value.observedAt) ||
    !new Set(["healthy", "failed"]).has(value.status) ||
    !SHA_40.test(value.releaseSha ?? "") ||
    (value.status === "healthy" && value.code !== null) ||
    (value.status === "failed" && !SAFE_CODE.test(value.code ?? "")) ||
    (value.stage !== null && !STAGES.has(value.stage)) ||
    (value.lastSuccessAt !== null &&
      !isCanonicalInstant(value.lastSuccessAt)) ||
    (value.status === "healthy" && value.lastSuccessAt !== value.observedAt) ||
    (value.lastSuccessAt !== null &&
      Date.parse(value.lastSuccessAt) > Date.parse(value.observedAt))
  ) {
    throw authorityError("HEARTBEAT_AUTHORITY_STATE_INVALID");
  }
  return value;
}

function accepted(command, previous) {
  const heartbeat = command.heartbeat;
  const sequence = (previous?.sequence ?? 0) + 1;
  if (!Number.isSafeInteger(sequence)) {
    throw authorityError("HEARTBEAT_AUTHORITY_SEQUENCE_EXHAUSTED");
  }
  const snapshot = Object.freeze({
    version: HEARTBEAT_AUTHORITY_VERSION,
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    streamId: command.streamId,
    sequence,
    source: heartbeat.source,
    environment: heartbeat.environment,
    receivedAt: command.receivedAt,
    observedAt: heartbeat.observedAt,
    status: heartbeat.status,
    releaseSha: heartbeat.releaseSha,
    code: heartbeat.code,
    stage: heartbeat.stage,
    lastSuccessAt:
      heartbeat.status === "healthy"
        ? heartbeat.observedAt
        : (previous?.lastSuccessAt ?? null),
  });
  return result("accepted", snapshot);
}

function result(disposition, heartbeat) {
  return Object.freeze({
    version: HEARTBEAT_AUTHORITY_VERSION,
    orderingStatus: HEARTBEAT_ORDERING_STATUS,
    disposition,
    heartbeat,
  });
}

function sameHeartbeat(incoming, previous) {
  return (
    previous.source === incoming.source &&
    previous.environment === incoming.environment &&
    previous.observedAt === incoming.observedAt &&
    previous.status === incoming.status &&
    previous.releaseSha === incoming.releaseSha &&
    previous.code === incoming.code &&
    previous.stage === incoming.stage
  );
}

function hasExactKeys(value, expected) {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function isCanonicalInstant(value) {
  if (typeof value !== "string" || !value.endsWith("Z")) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function authorityError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}
