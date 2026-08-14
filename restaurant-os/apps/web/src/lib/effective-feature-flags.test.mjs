import assert from "node:assert/strict";
import test from "node:test";
import {
  CLOSED_EFFECTIVE_FEATURE_FLAGS,
  CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE,
  EFFECTIVE_FEATURE_FLAG_KEYS,
  effectiveFeatureFlagsQueryKey,
  normalizeEffectiveFeatureFlagsResponse,
  releaseCapabilitiesAllowDashboardSection,
  releaseCapabilityQueryPolicy,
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

test("distinguishes a server-sent capability map from the closed safety default", () => {
  // API nova: o mapa veio — mesmo todo off, ele e autoridade conhecida.
  assert.equal(
    normalizeEffectiveFeatureFlagsResponse({ releaseCapabilities: {} })
      .releaseCapabilitiesKnown,
    true,
  );
  // API antiga ou corpo malformado: os valores fechados sao so default.
  for (const value of [
    undefined,
    null,
    {},
    { flags: {} },
    { releaseCapabilities: null },
    { releaseCapabilities: "off" },
  ]) {
    assert.equal(
      normalizeEffectiveFeatureFlagsResponse(value).releaseCapabilitiesKnown,
      false,
      JSON.stringify(value ?? "undefined"),
    );
  }
  assert.equal(
    CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE.releaseCapabilitiesKnown,
    false,
  );
  // O provider normaliza duas vezes (queryFn + resolve): o bit sobrevive.
  const legacy = normalizeEffectiveFeatureFlagsResponse({ flags: {} });
  assert.equal(
    normalizeEffectiveFeatureFlagsResponse(legacy).releaseCapabilitiesKnown,
    false,
  );
  const modern = normalizeEffectiveFeatureFlagsResponse({
    releaseCapabilities: { DELIVERY_ENABLED: true },
  });
  const renormalized = normalizeEffectiveFeatureFlagsResponse(modern);
  assert.equal(renormalized.releaseCapabilitiesKnown, true);
  assert.equal(renormalized.releaseCapabilities.DELIVERY_ENABLED, true);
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
    assert.equal(state.releaseCapabilitiesKnown, status === "ready");
  }

  // Ready SEM o campo (API antiga) nunca vira autoridade conhecida.
  const legacyReady = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: { flags: {} },
  });
  assert.equal(legacyReady.status, "ready");
  assert.equal(legacyReady.releaseCapabilitiesKnown, false);
});

test("capability query policy only unmounts when the server said off", () => {
  const off = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: { releaseCapabilities: { DELIVERY_ENABLED: false } },
  });
  const on = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: {
      releaseCapabilities: {
        DELIVERY_ENABLED: true,
        INTEGRATION_WRITES_ENABLED: true,
        AI_MODE: "read-only",
      },
    },
  });

  // Capability off = unavailable, "nao montar consulta".
  assert.equal(
    releaseCapabilityQueryPolicy(off, "DELIVERY_ENABLED"),
    "unavailable",
  );
  assert.equal(
    releaseCapabilityQueryPolicy(off, "INTEGRATION_WRITES_ENABLED"),
    "unavailable",
  );
  assert.equal(
    releaseCapabilityQueryPolicy(off, "AI_MODE", ["read-only", "autonomous"]),
    "unavailable",
  );

  // Capability on = comportamento atual intacto.
  assert.equal(releaseCapabilityQueryPolicy(on, "DELIVERY_ENABLED"), "mount");
  assert.equal(
    releaseCapabilityQueryPolicy(on, "INTEGRATION_WRITES_ENABLED"),
    "mount",
  );
  assert.equal(
    releaseCapabilityQueryPolicy(on, "AI_MODE", ["read-only", "autonomous"]),
    "mount",
  );

  // shadow roda por fora da UI: o guard de /assistant e /brain exige
  // read-only/autonomous, entao a consulta tambem nao monta.
  const shadow = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: { releaseCapabilities: { AI_MODE: "shadow" } },
  });
  assert.equal(
    releaseCapabilityQueryPolicy(shadow, "AI_MODE", ["read-only", "autonomous"]),
    "unavailable",
  );

  // Fallback honesto: resposta sem releaseCapabilities, erro do proprio mapa
  // de flags e chave desconhecida montam a consulta — falha real fica visivel.
  const legacy = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: { flags: {} },
  });
  assert.equal(
    releaseCapabilityQueryPolicy(legacy, "DELIVERY_ENABLED"),
    "mount",
  );
  const errored = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "error",
  });
  assert.equal(
    releaseCapabilityQueryPolicy(errored, "DELIVERY_ENABLED"),
    "mount",
  );
  assert.equal(releaseCapabilityQueryPolicy(on, "TYPO_CAPABILITY"), "mount");

  // Mapa ainda chegando: segura sem declarar off nem falha.
  const pending = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "pending",
  });
  assert.equal(
    releaseCapabilityQueryPolicy(pending, "DELIVERY_ENABLED"),
    "hold",
  );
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
