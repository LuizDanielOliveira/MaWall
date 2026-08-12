import assert from "node:assert/strict";
import test from "node:test";
import {
  CLOSED_EFFECTIVE_FEATURE_FLAGS,
  EFFECTIVE_FEATURE_FLAG_KEYS,
  effectiveFeatureFlagsQueryKey,
  normalizeEffectiveFeatureFlagsResponse,
  releaseCapabilitiesAllowDashboardSection,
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
    releaseCapabilities: {
      DELIVERY_ENABLED: true,
      INTEGRATION_WRITES_ENABLED: "true",
      AI_MODE: "read-only",
      UNKNOWN_CAPABILITY: true,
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
  assert.equal(normalized.releaseCapabilities.DELIVERY_ENABLED, true);
  assert.equal(
    normalized.releaseCapabilities.INTEGRATION_WRITES_ENABLED,
    false,
  );
  assert.equal(normalized.releaseCapabilities.AI_MODE, "read-only");
  assert.equal(
    Object.hasOwn(normalized.releaseCapabilities, "UNKNOWN_CAPABILITY"),
    false,
  );
});

test("fails closed for absent and malformed responses", () => {
  for (const value of [undefined, null, true, [], {}, { flags: null }]) {
    assert.deepEqual(
      normalizeEffectiveFeatureFlagsResponse(value).flags,
      CLOSED_EFFECTIVE_FEATURE_FLAGS,
    );
    assert.equal(
      normalizeEffectiveFeatureFlagsResponse(value).releaseCapabilities
        .DELIVERY_ENABLED,
      false,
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

test("exposes flags and capabilities only in ready state and closes every other state", () => {
  const response = {
    flags: { HELP_CENTER_ENABLED: true },
    releaseCapabilities: { DELIVERY_ENABLED: true },
  };
  const cases = [
    {
      input: { authenticated: false, queryStatus: "pending", response },
      status: "anonymous",
      helpEnabled: false,
      deliveryEnabled: false,
    },
    {
      input: { authenticated: true, queryStatus: "pending", response },
      status: "pending",
      helpEnabled: false,
      deliveryEnabled: false,
    },
    {
      input: { authenticated: true, queryStatus: "error", response },
      status: "error",
      helpEnabled: false,
      deliveryEnabled: false,
    },
    {
      input: { authenticated: true, queryStatus: "success", response },
      status: "ready",
      helpEnabled: true,
      deliveryEnabled: true,
    },
  ];

  for (const { input, status, helpEnabled, deliveryEnabled } of cases) {
    const state = resolveEffectiveFeatureFlagsState(input);
    assert.equal(state.status, status);
    assert.equal(state.flags.HELP_CENTER_ENABLED, helpEnabled);
    assert.equal(state.releaseCapabilities.DELIVERY_ENABLED, deliveryEnabled);
  }
});

test("blocks capability-disabled navigation and deep links before mounting their sections", () => {
  const closed = normalizeEffectiveFeatureFlagsResponse({}).releaseCapabilities;
  assert.equal(releaseCapabilitiesAllowDashboardSection("ai", closed), false);
  assert.equal(
    releaseCapabilitiesAllowDashboardSection("delivery", closed),
    false,
  );
  assert.equal(
    releaseCapabilitiesAllowDashboardSection("integrations", closed),
    false,
  );
  assert.equal(
    releaseCapabilitiesAllowDashboardSection("overview", closed),
    true,
  );

  const enabled = normalizeEffectiveFeatureFlagsResponse({
    releaseCapabilities: {
      AI_MODE: "read-only",
      DELIVERY_ENABLED: true,
      INTEGRATION_WRITES_ENABLED: true,
    },
  }).releaseCapabilities;
  assert.equal(releaseCapabilitiesAllowDashboardSection("ai", enabled), true);
  assert.equal(
    releaseCapabilitiesAllowDashboardSection("delivery", enabled),
    true,
  );
  assert.equal(
    releaseCapabilitiesAllowDashboardSection("integrations", enabled),
    true,
  );

  const shadow = normalizeEffectiveFeatureFlagsResponse({
    releaseCapabilities: { AI_MODE: "shadow" },
  }).releaseCapabilities;
  assert.equal(releaseCapabilitiesAllowDashboardSection("ai", shadow), false);
});
