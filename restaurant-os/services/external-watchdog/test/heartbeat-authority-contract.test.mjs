import assert from "node:assert/strict";
import test from "node:test";

import {
  HEARTBEAT_AUTHORITY_VERSION,
  assertAuthorityResult,
  decideHeartbeatAcceptance,
  heartbeatStreamId,
} from "../src/heartbeat-authority-contract.mjs";
import { acceptSyntheticHeartbeat } from "../src/heartbeat-authority-client.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-08-20T12:00:00.000Z";

test("authority RPC results reject extra fields instead of widening the contract", () => {
  const first = decideHeartbeatAcceptance(command(START), null);
  assert.throws(
    () =>
      assertAuthorityResult(
        { ...first, unexpected: "must-not-cross-rpc" },
        heartbeatStreamId("production"),
      ),
    { code: "HEARTBEAT_AUTHORITY_RESULT_INVALID" },
  );
});

test("authority fails closed before the durable sequence exceeds safe integers", () => {
  const previous = {
    ...decideHeartbeatAcceptance(command(START), null).heartbeat,
    sequence: Number.MAX_SAFE_INTEGER,
  };
  assert.throws(
    () =>
      decideHeartbeatAcceptance(command("2026-08-20T12:00:01.000Z"), previous),
    { code: "HEARTBEAT_AUTHORITY_SEQUENCE_EXHAUSTED" },
  );
});

test("authority client rejects noncanonical calendar input before Durable Object lookup", async () => {
  let authorityLookups = 0;
  const config = {
    environment: "production",
    heartbeatAuthority: {
      getByName() {
        authorityLookups += 1;
        throw new Error("authority must not be reached");
      },
    },
  };

  await assert.rejects(
    () =>
      acceptSyntheticHeartbeat(
        config,
        {
          source: "synthetic-monitor",
          environment: "production",
          observedAt: "2026-02-30T12:00:00.000Z",
          status: "healthy",
          releaseSha: SHA,
        },
        new Date("2026-03-02T12:00:00.000Z"),
      ),
    { code: "HEARTBEAT_AUTHORITY_INSTANT_INVALID" },
  );
  assert.equal(authorityLookups, 0);
});

function command(observedAt) {
  const streamId = heartbeatStreamId("production");
  return {
    version: HEARTBEAT_AUTHORITY_VERSION,
    streamId,
    receivedAt: observedAt,
    heartbeat: {
      source: "synthetic-monitor",
      environment: "production",
      observedAt,
      status: "healthy",
      releaseSha: SHA,
      code: null,
      stage: null,
    },
  };
}
