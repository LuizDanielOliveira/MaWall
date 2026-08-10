import assert from "node:assert/strict";
import test from "node:test";
import {
  CLOSED_EFFECTIVE_FEATURE_FLAGS,
  EFFECTIVE_FEATURE_FLAG_KEYS,
  effectiveFeatureFlagsQueryKey,
  normalizeEffectiveFeatureFlagsResponse,
  resolveEffectiveFeatureFlagsState,
} from "./effective-feature-flags.js";

test("normalizes only literal true for every known effective flag", () => {
  const normalized = normalizeEffectiveFeatureFlagsResponse({
    flags: {
      AI_OPENAI_ENABLED: true,
      AI_CONVERSATIONS_V2_ENABLED: "true",
      AI_CONTEXTUAL_DRAWER_ENABLED: 1,
      INTEGRATION_HUB_V2_ENABLED: false,
      HELP_CENTER_ENABLED: null,
      UNKNOWN_FLAG: true,
    },
  });

  assert.deepEqual(normalized.flags, {
    AI_OPENAI_ENABLED: true,
    AI_CONVERSATIONS_V2_ENABLED: false,
    AI_CONTEXTUAL_DRAWER_ENABLED: false,
    INTEGRATION_HUB_V2_ENABLED: false,
    HELP_CENTER_ENABLED: false,
  });
  assert.deepEqual(Object.keys(normalized.flags), EFFECTIVE_FEATURE_FLAG_KEYS);
  assert.equal(Object.hasOwn(normalized.flags, "UNKNOWN_FLAG"), false);
});

test("fails closed for absent and malformed responses", () => {
  for (const value of [undefined, null, true, [], {}, { flags: null }]) {
    assert.deepEqual(
      normalizeEffectiveFeatureFlagsResponse(value).flags,
      CLOSED_EFFECTIVE_FEATURE_FLAGS,
    );
  }
});

test("scopes the query key by tenant, branch and user", () => {
  assert.deepEqual(
    effectiveFeatureFlagsQueryKey({
      tenantId: "tenant-a",
      branchId: "branch-b",
      userId: "user-c",
    }),
    ["feature-flags", "effective", "tenant-a", "branch-b", "user-c"],
  );
  assert.deepEqual(
    effectiveFeatureFlagsQueryKey({
      tenantId: "tenant-a",
      userId: "user-c",
    }),
    ["feature-flags", "effective", "tenant-a", "tenant", "user-c"],
  );
});

test("exposes flags only in ready state and closes every other state", () => {
  const response = { flags: { HELP_CENTER_ENABLED: true } };
  const cases = [
    {
      input: { authenticated: false, queryStatus: "pending", response },
      status: "anonymous",
      helpEnabled: false,
    },
    {
      input: { authenticated: true, queryStatus: "pending", response },
      status: "pending",
      helpEnabled: false,
    },
    {
      input: { authenticated: true, queryStatus: "error", response },
      status: "error",
      helpEnabled: false,
    },
    {
      input: { authenticated: true, queryStatus: "success", response },
      status: "ready",
      helpEnabled: true,
    },
  ];

  for (const { input, status, helpEnabled } of cases) {
    const state = resolveEffectiveFeatureFlagsState(input);
    assert.equal(state.status, status);
    assert.equal(state.flags.HELP_CENTER_ENABLED, helpEnabled);
  }
});
