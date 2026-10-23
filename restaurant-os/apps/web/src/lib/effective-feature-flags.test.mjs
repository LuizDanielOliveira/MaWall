import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  CLOSED_EFFECTIVE_FEATURE_FLAGS,
  CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE,
  EFFECTIVE_FEATURE_FLAG_KEYS,
  EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS,
  effectiveFeatureFlagsQueryKey,
  normalizeEffectiveFeatureFlagsResponse,
  releaseCapabilitiesAllowDashboardSection,
  releaseCapabilityQueryPolicy,
  resolveEffectiveFeatureFlagsState,
} from "./effective-feature-flags.js";

test("normalizes only literal true for every known effective flag", () => {
  const normalized = normalizeEffectiveFeatureFlagsResponse({
    flags: {
      AI_LLM_ENABLED: true,
      AI_CONVERSATIONS_V2_ENABLED: "true",
      AI_CONTEXTUAL_DRAWER_ENABLED: 1,
      INTEGRATION_HUB_V2_ENABLED: false,
      HELP_CENTER_ENABLED: null,
      SINAPSE_ARRIVAL_ASSIST_ENABLED: "yes",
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
    AI_LLM_ENABLED: true,
    AI_CONVERSATIONS_V2_ENABLED: false,
    AI_CONTEXTUAL_DRAWER_ENABLED: false,
    INTEGRATION_HUB_V2_ENABLED: false,
    HELP_CENTER_ENABLED: false,
    SINAPSE_ARRIVAL_ASSIST_ENABLED: false,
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

test("management release remains independent and accepts only boolean true", () => {
  for (const value of [undefined, false, "true", 1, true]) {
    const response = normalizeEffectiveFeatureFlagsResponse({
      releaseCapabilities: { IFOOD_MANAGEMENT_ENABLED: value },
    });
    assert.equal(
      response.releaseCapabilities.IFOOD_MANAGEMENT_ENABLED,
      value === true,
    );
    assert.equal(response.releaseCapabilities.IFOOD_ORDERS_ENABLED, false);
    assert.equal(
      response.releaseCapabilities.INTEGRATION_WRITES_ENABLED,
      false,
    );
  }
});

test("password customer accounts survive normalization independently from SMS and fail closed", () => {
  const key = "PUBLIC_CUSTOMER_PASSWORD_LOGIN";
  assert.equal(
    CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE.releaseCapabilities[key],
    false,
  );
  for (const value of [undefined, null, false, "true", 1, true]) {
    const state = resolveEffectiveFeatureFlagsState({
      authenticated: true,
      queryStatus: "success",
      response: {
        releaseCapabilities: { [key]: value, PUBLIC_CUSTOMER_LOGIN: false },
      },
    });
    assert.equal(state.releaseCapabilities[key], value === true);
    assert.equal(state.releaseCapabilities.PUBLIC_CUSTOMER_LOGIN, false);
    assert.equal(
      releaseCapabilityQueryPolicy(state, key),
      value === true ? "mount" : "unavailable",
    );
    assert.equal(
      normalizeEffectiveFeatureFlagsResponse(state).releaseCapabilities[key],
      value === true,
    );
  }
});

test("the Smart Orders capability opens only on literal true and never drags the legacy terminal along", () => {
  const key = "TERMINAL_ORDERS";
  assert.equal(
    CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE.releaseCapabilities[key],
    false,
  );
  assert.equal(
    CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE.releaseCapabilities
      .TERMINAL_PAYMENTS,
    false,
  );
  for (const value of [undefined, null, false, "true", 1, true]) {
    const releaseCapabilities = value === undefined ? {} : { [key]: value };
    const normalized = normalizeEffectiveFeatureFlagsResponse({
      releaseCapabilities,
    });
    assert.equal(Object.hasOwn(normalized.releaseCapabilities, key), true);
    assert.equal(normalized.releaseCapabilities[key], value === true);
    assert.equal(normalized.releaseCapabilities.TERMINAL_PAYMENTS, false);
  }
  // O caminho inverso: o legado ligado nao abre a Smart nova.
  const legacyOnly = normalizeEffectiveFeatureFlagsResponse({
    releaseCapabilities: { TERMINAL_PAYMENTS: true },
  });
  assert.equal(legacyOnly.releaseCapabilities.TERMINAL_PAYMENTS, true);
  assert.equal(legacyOnly.releaseCapabilities[key], false);
  for (const value of [
    undefined,
    null,
    true,
    [],
    {},
    { releaseCapabilities: null },
  ]) {
    assert.equal(
      normalizeEffectiveFeatureFlagsResponse(value).releaseCapabilities[key],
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

test("exposes flags and capabilities only with a server answer and closes every other state", () => {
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
    // Primeira consulta falhou: nao ha resposta do servidor, fecha tudo.
    {
      input: { authenticated: true, queryStatus: "error" },
      status: "error",
      helpEnabled: false,
      deliveryEnabled: false,
    },
    // Reconsulta falhou DEPOIS de uma resposta: a ultima decisao conhecida do
    // servidor continua valendo (ver o teste dedicado abaixo).
    {
      input: { authenticated: true, queryStatus: "error", response },
      status: "ready",
      helpEnabled: true,
      deliveryEnabled: true,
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

/**
 * A REGRESSAO DO #206 (05/09/2026). A consulta de flags passou a reconsultar a
 * cada 30 s, em foco e em reconexao. O TanStack Query mantem `data` quando um
 * refetch falha depois de um sucesso (`status: "error"`, `data` definido) — e o
 * resolvedor lia so o status: um 502 de deploy, um 429 ou uma queda de rede
 * fechava Ajuda, IA e Hub e expulsava quem estava numa secao gateada por
 * capability, por ate 30 s, com o servidor sem ter dito nada. A prova abaixo
 * usa o TanStack de verdade para fixar as duas metades: o cliente MANTEM a
 * resposta anterior no erro de reconsulta, e o resolvedor a HONRA.
 */
test("a failed background refetch keeps the last server answer instead of closing every capability", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let failNext = false;
  let calls = 0;
  const observer = new QueryObserver(client, {
    queryKey: effectiveFeatureFlagsQueryKey({
      tenantId: "tenant-a",
      branchId: "branch-b",
      userId: "user-c",
    }),
    queryFn: async () => {
      calls += 1;
      if (failNext) throw new Error("HTTP 502");
      return normalizeEffectiveFeatureFlagsResponse({
        flags: { HELP_CENTER_ENABLED: true },
        releaseCapabilities: { DELIVERY_ENABLED: true, AI_MODE: "read-only" },
      });
    },
    staleTime: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await until(() => observer.getCurrentResult().status === "success");
    const fresh = observer.getCurrentResult();
    assert.equal(
      resolveEffectiveFeatureFlagsState({
        authenticated: true,
        queryStatus: fresh.status,
        response: fresh.data,
      }).flags.HELP_CENTER_ENABLED,
      true,
    );

    failNext = true;
    await observer.refetch();
    const afterFailure = observer.getCurrentResult();
    assert.equal(calls, 2);
    assert.equal(afterFailure.status, "error", "o refetch falhou de verdade");
    assert.ok(afterFailure.error instanceof Error);
    assert.ok(afterFailure.data, "o TanStack mantem a ultima resposta no erro");

    const state = resolveEffectiveFeatureFlagsState({
      authenticated: true,
      queryStatus: afterFailure.status,
      response: afterFailure.data,
    });
    assert.equal(state.status, "ready");
    assert.equal(state.flags.HELP_CENTER_ENABLED, true);
    assert.equal(state.releaseCapabilitiesKnown, true);
    assert.equal(state.releaseCapabilities.DELIVERY_ENABLED, true);
    assert.equal(state.releaseCapabilities.AI_MODE, "read-only");
    // A secao gateada continua acessivel e a consulta dela continua montada.
    assert.equal(
      releaseCapabilitiesAllowDashboardSection(
        "delivery",
        state.releaseCapabilities,
      ),
      true,
    );
    assert.equal(
      releaseCapabilityQueryPolicy(state, "DELIVERY_ENABLED"),
      "mount",
    );

    // A proxima reconsulta que der certo substitui o valor: o servidor manda.
    failNext = false;
    await observer.refetch();
    const recovered = observer.getCurrentResult();
    assert.equal(recovered.status, "success");
    assert.equal(calls, 3);
  } finally {
    unsubscribe();
    client.clear();
  }

  // Sem resposta alguma (a PRIMEIRA consulta falhou), continua fechado: o
  // default de seguranca nao muda, e a autoridade continua desconhecida.
  const neverAnswered = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "error",
    response: undefined,
  });
  assert.equal(neverAnswered.status, "error");
  assert.deepEqual(neverAnswered.flags, CLOSED_EFFECTIVE_FEATURE_FLAGS);
  assert.equal(neverAnswered.releaseCapabilitiesKnown, false);
  // Lixo no lugar da resposta tambem nao vira "ready".
  for (const junk of [null, "ok", 1, true]) {
    assert.equal(
      resolveEffectiveFeatureFlagsState({
        authenticated: true,
        queryStatus: "error",
        response: junk,
      }).status,
      "error",
      JSON.stringify(junk),
    );
  }
});

async function until(condition) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("condition never happened");
}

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
    releaseCapabilityQueryPolicy(shadow, "AI_MODE", [
      "read-only",
      "autonomous",
    ]),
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
    true, // Readiness explains the disabled runtime; writes have resource gates.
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
