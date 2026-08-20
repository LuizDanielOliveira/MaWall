import {
  HEARTBEAT_AUTHORITY_VERSION,
  SYNTHETIC_HEARTBEAT_SOURCE,
  assertAuthorityResult,
  assertAuthoritySnapshot,
  heartbeatStreamId,
} from "./heartbeat-authority-contract.mjs";

export async function acceptSyntheticHeartbeat(config, payload, receivedAt) {
  const streamId = heartbeatStreamId(config.environment);
  const command = {
    version: HEARTBEAT_AUTHORITY_VERSION,
    streamId,
    receivedAt: canonicalInstant(receivedAt),
    heartbeat: {
      source: SYNTHETIC_HEARTBEAT_SOURCE,
      environment: config.environment,
      observedAt: canonicalInstant(payload.observedAt),
      status: payload.status,
      releaseSha: payload.releaseSha,
      code: payload.code ?? null,
      stage: payload.stage ?? null,
    },
  };
  const stub = config.heartbeatAuthority.getByName(streamId);
  const result = await stub.acceptHeartbeat(command);
  return assertAuthorityResult(result, streamId);
}

export async function readSyntheticHeartbeat(config) {
  const streamId = heartbeatStreamId(config.environment);
  const stub = config.heartbeatAuthority.getByName(streamId);
  const snapshot = await stub.getCurrent(streamId);
  return snapshot === null ? null : assertAuthoritySnapshot(snapshot, streamId);
}

function canonicalInstant(value) {
  const isDate = value instanceof Date;
  const parsed = isDate ? value.getTime() : Date.parse(value ?? "");
  if (!Number.isFinite(parsed)) {
    const error = new Error("HEARTBEAT_AUTHORITY_INSTANT_INVALID");
    error.code = "HEARTBEAT_AUTHORITY_INSTANT_INVALID";
    throw error;
  }
  const canonical = new Date(parsed).toISOString();
  if (!isDate && canonical !== value) {
    const error = new Error("HEARTBEAT_AUTHORITY_INSTANT_INVALID");
    error.code = "HEARTBEAT_AUTHORITY_INSTANT_INVALID";
    throw error;
  }
  return canonical;
}
