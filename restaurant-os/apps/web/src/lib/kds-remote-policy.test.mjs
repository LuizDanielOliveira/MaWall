import assert from "node:assert/strict";
import test from "node:test";
import { resolveKdsMutationPolicy } from "../kds/kds-remote-policy.ts";

test("KDS separates authoritative commands, the offline queue and blocked failures", () => {
  for (const remoteState of ["ready", "ready-empty"]) {
    assert.equal(
      resolveKdsMutationPolicy({
        remoteState,
        offlineScopeAvailable: true,
        demo: false,
      }),
      "authoritative",
    );
  }

  assert.equal(
    resolveKdsMutationPolicy({
      remoteState: "offline-stale",
      offlineScopeAvailable: true,
      demo: false,
    }),
    "offline-queue",
  );
  assert.equal(
    resolveKdsMutationPolicy({
      remoteState: "offline-stale",
      offlineScopeAvailable: false,
      demo: false,
    }),
    "blocked",
  );

  for (const remoteState of [
    "initial-loading",
    "stale-refetch",
    "failed",
    "unavailable",
  ]) {
    assert.equal(
      resolveKdsMutationPolicy({
        remoteState,
        offlineScopeAvailable: true,
        demo: false,
      }),
      "blocked",
      remoteState,
    );
  }
});
