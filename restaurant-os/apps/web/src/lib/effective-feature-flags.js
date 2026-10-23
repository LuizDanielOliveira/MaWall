import { sectionCapabilityAllows } from "./section-access.js";

// Maximum foreground fallback interval if a tenant revision event is missed.
export const EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS = 30_000;

export const EFFECTIVE_FEATURE_FLAG_KEYS = Object.freeze([
  "AI_LLM_ENABLED",
  "AI_CONVERSATIONS_V2_ENABLED",
  "AI_CONTEXTUAL_DRAWER_ENABLED",
  "INTEGRATION_HUB_V2_ENABLED",
  "HELP_CENTER_ENABLED",
  // Entregas V3 8.3: o tenant libera o ASSIST da Sinapse Chegada.
  "SINAPSE_ARRIVAL_ASSIST_ENABLED",
]);

export const CLOSED_EFFECTIVE_FEATURE_FLAGS = Object.freeze(
  Object.fromEntries(EFFECTIVE_FEATURE_FLAG_KEYS.map((key) => [key, false])),
);

export const CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE = Object.freeze({
  flags: CLOSED_EFFECTIVE_FEATURE_FLAGS,
  // "Fechado" aqui e um default de seguranca, nao uma decisao do servidor:
  // ninguem pode tratar estas capacidades como autoridade conhecida.
  releaseCapabilitiesKnown: false,
  releaseCapabilities: Object.freeze({
    PUBLIC_STOREFRONT: false,
    PUBLIC_PICKUP: false,
    PUBLIC_DELIVERY: false,
    PUBLIC_PIX_ONLINE: false,
    PUBLIC_CARD_ONLINE: false,
    TERMINAL_PAYMENTS: false,
    TERMINAL_ORDERS: false,
    PUBLIC_VOUCHER_ON_DELIVERY: false,
    AI_MODE: "off",
    IFOOD_ENABLED: false,
    IFOOD_ORDERS_ENABLED: false,
    IFOOD_MANAGEMENT_ENABLED: false,
    INTEGRATION_WRITES_ENABLED: false,
    IMPERSONATION_ENABLED: false,
    SELF_SERVICE_ONBOARDING: false,
    DELIVERY_ENABLED: false,
    PUBLIC_COUPON: false,
    PUBLIC_ADDRESS_MAP: false,
    COURIER_LINK: false,
    PUBLIC_CUSTOMER_LOGIN: false,
    PUBLIC_CUSTOMER_PASSWORD_LOGIN: false,
    PUBLIC_TABLE: false,
  }),
});

/**
 * Treats only the boolean literal `true` as enabled. Missing, malformed and
 * truthy values stay closed so a response-shape regression cannot expose UI.
 */
export function normalizeEffectiveFeatureFlagsResponse(value) {
  const source =
    value !== null &&
    typeof value === "object" &&
    value.flags !== null &&
    typeof value.flags === "object"
      ? value.flags
      : {};

  const flags = Object.freeze(
    Object.fromEntries(
      EFFECTIVE_FEATURE_FLAG_KEYS.map((key) => [key, source[key] === true]),
    ),
  );

  const hasReleaseSource =
    value !== null &&
    typeof value === "object" &&
    value.releaseCapabilities !== null &&
    typeof value.releaseCapabilities === "object";
  const releaseSource = hasReleaseSource ? value.releaseCapabilities : {};
  // Uma resposta de API antiga NAO envia o mapa: os valores fechados abaixo
  // sao apenas defaults, nunca "o servidor disse que esta off". O bit `known`
  // preserva essa diferenca e sobrevive a uma re-normalizacao (idempotente).
  const releaseCapabilitiesKnown =
    hasReleaseSource && value.releaseCapabilitiesKnown !== false;
  const booleanReleaseKeys = [
    "PUBLIC_STOREFRONT",
    "PUBLIC_PICKUP",
    "PUBLIC_DELIVERY",
    "PUBLIC_PIX_ONLINE",
    "PUBLIC_CARD_ONLINE",
    "TERMINAL_PAYMENTS",
    // A Smart pela API de Orders (15/10/2026): chave propria, separada do
    // legado acima. Fechada sem resposta, como todas.
    "TERMINAL_ORDERS",
    "PUBLIC_VOUCHER_ON_DELIVERY",
    "IFOOD_ENABLED",
    "IFOOD_ORDERS_ENABLED",
    "IFOOD_MANAGEMENT_ENABLED",
    "INTEGRATION_WRITES_ENABLED",
    "IMPERSONATION_ENABLED",
    "SELF_SERVICE_ONBOARDING",
    "DELIVERY_ENABLED",
    "PUBLIC_COUPON",
    "PUBLIC_ADDRESS_MAP",
    "COURIER_LINK",
    // Loja App v5 (29/09/2026): a conta do cliente e a mesa pelo QR.
    "PUBLIC_CUSTOMER_LOGIN",
    "PUBLIC_CUSTOMER_PASSWORD_LOGIN",
    "PUBLIC_TABLE",
  ];
  const releaseCapabilities = Object.freeze({
    ...Object.fromEntries(
      booleanReleaseKeys.map((key) => [key, releaseSource[key] === true]),
    ),
    AI_MODE: ["shadow", "read-only", "confirm", "autonomous"].includes(
      releaseSource.AI_MODE,
    )
      ? releaseSource.AI_MODE
      : "off",
  });

  return Object.freeze({
    flags,
    releaseCapabilitiesKnown,
    releaseCapabilities,
  });
}

export function effectiveFeatureFlagsQueryKey({
  tenantId,
  userId,
  branchId = null,
}) {
  return Object.freeze([
    "feature-flags",
    "effective",
    tenantId,
    branchId ?? "tenant",
    userId,
  ]);
}

/**
 * A ULTIMA RESPOSTA DO SERVIDOR SOBREVIVE A UMA RECONSULTA QUE FALHOU.
 *
 * O TanStack Query mantem `data` quando um refetch falha depois de um sucesso
 * (`status: "error"`, `data` definido). Ate 05/09/2026 este resolvedor lia so
 * o `status` e fechava TODAS as flags e capacidades no erro — o que era raro
 * enquanto a consulta so rodava uma vez por sessao. O #206 passou a reconsultar
 * a cada 30 s, em foco e em reconexao: qualquer 502 de deploy, 429 ou queda de
 * rede passou a apagar Ajuda, IA e Hub e a expulsar quem estava numa secao
 * gateada por capability, por ate 30 s, com o servidor sem ter dito nada.
 *
 * "Fechado" continua sendo o default sem resposta alguma (primeira consulta
 * falhou, sessao anonima, pendente). Com uma resposta anterior, ela E a ultima
 * decisao conhecida do servidor — e o servidor segue recusando a rota de uma
 * capability desligada; a UI nao e a autoridade. A proxima reconsulta que der
 * certo (ou o evento `feature_flag.changed`) substitui o valor.
 */
export function resolveEffectiveFeatureFlagsState({
  authenticated,
  queryStatus,
  response,
}) {
  const hasServerResponse = response !== null && typeof response === "object";
  const status = !authenticated
    ? "anonymous"
    : queryStatus === "pending"
      ? "pending"
      : queryStatus === "success" || hasServerResponse
        ? "ready"
        : "error";

  const normalized =
    status === "ready"
      ? normalizeEffectiveFeatureFlagsResponse(response)
      : CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE;

  return Object.freeze({
    status,
    flags: normalized.flags,
    releaseCapabilitiesKnown: normalized.releaseCapabilitiesKnown,
    releaseCapabilities: normalized.releaseCapabilities,
  });
}

/**
 * UI-01, tabela de estados: capability/feature desligada = `unavailable`,
 * "nao montar consulta". O guard fail-closed do servidor responde 404 para
 * modulo fora do perfil de release; consultar mesmo assim pintaria FALHA para
 * uma decisao deliberada de produto.
 *
 * - `mount`: consultar normalmente. Inclui o fallback honesto: resposta sem
 *   `releaseCapabilities` (API antiga), estado de erro do proprio mapa de
 *   flags e chave desconhecida — nunca esconda uma falha real como se fosse
 *   capability off.
 * - `hold`: o mapa ainda esta chegando; segure a consulta sem declarar nada.
 * - `unavailable`: o servidor DISSE que a capability esta off; a consulta nao
 *   monta e a fonte reporta indisponibilidade, jamais falha.
 */
export function releaseCapabilityQueryPolicy(state, key, allowed = [true]) {
  if (state === null || typeof state !== "object") return "mount";
  if (state.status === "pending") return "hold";
  if (state.status !== "ready" || state.releaseCapabilitiesKnown !== true) {
    return "mount";
  }
  const capabilities = state.releaseCapabilities;
  if (
    capabilities === null ||
    typeof capabilities !== "object" ||
    !Object.hasOwn(capabilities, key)
  ) {
    return "mount";
  }
  return allowed.includes(capabilities[key]) ? "mount" : "unavailable";
}

/** Orders-only activation does not grant catalog, financial or logistics UI. */
export function channelOrdersQueryPolicy(state) {
  return releaseCapabilityQueryPolicy(
    state,
    state?.releaseCapabilities?.IFOOD_ORDERS_ENABLED === true
      ? "IFOOD_ORDERS_ENABLED"
      : "INTEGRATION_WRITES_ENABLED",
  );
}

/**
 * Navigation and deep links share this predicate. A capability-disabled route
 * is therefore redirected before its lazy component or data query can mount.
 */
export function releaseCapabilitiesAllowDashboardSection(
  section,
  releaseCapabilities,
) {
  return sectionCapabilityAllows(section, { releaseCapabilities });
}
