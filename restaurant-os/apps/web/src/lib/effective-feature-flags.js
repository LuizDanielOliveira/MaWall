export const EFFECTIVE_FEATURE_FLAG_KEYS = Object.freeze([
  "AI_OPENAI_ENABLED",
  "AI_CONVERSATIONS_V2_ENABLED",
  "AI_CONTEXTUAL_DRAWER_ENABLED",
  "INTEGRATION_HUB_V2_ENABLED",
  "HELP_CENTER_ENABLED",
]);

export const CLOSED_EFFECTIVE_FEATURE_FLAGS = Object.freeze(
  Object.fromEntries(EFFECTIVE_FEATURE_FLAG_KEYS.map((key) => [key, false])),
);

export const CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE = Object.freeze({
  flags: CLOSED_EFFECTIVE_FEATURE_FLAGS,
  releaseCapabilities: Object.freeze({
    PUBLIC_STOREFRONT: false,
    PUBLIC_PICKUP: false,
    PUBLIC_DELIVERY: false,
    PUBLIC_PIX_ONLINE: false,
    AI_MODE: "off",
    IFOOD_ENABLED: false,
    INTEGRATION_WRITES_ENABLED: false,
    IMPERSONATION_ENABLED: false,
    SELF_SERVICE_ONBOARDING: false,
    DELIVERY_ENABLED: false,
    PUBLIC_COUPON: false,
    PUBLIC_ADDRESS_MAP: false,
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

  const releaseSource =
    value !== null &&
    typeof value === "object" &&
    value.releaseCapabilities !== null &&
    typeof value.releaseCapabilities === "object"
      ? value.releaseCapabilities
      : {};
  const booleanReleaseKeys = [
    "PUBLIC_STOREFRONT",
    "PUBLIC_PICKUP",
    "PUBLIC_DELIVERY",
    "PUBLIC_PIX_ONLINE",
    "IFOOD_ENABLED",
    "INTEGRATION_WRITES_ENABLED",
    "IMPERSONATION_ENABLED",
    "SELF_SERVICE_ONBOARDING",
    "DELIVERY_ENABLED",
    "PUBLIC_COUPON",
    "PUBLIC_ADDRESS_MAP",
  ];
  const releaseCapabilities = Object.freeze({
    ...Object.fromEntries(
      booleanReleaseKeys.map((key) => [key, releaseSource[key] === true]),
    ),
    AI_MODE: ["shadow", "read-only", "autonomous"].includes(
      releaseSource.AI_MODE,
    )
      ? releaseSource.AI_MODE
      : "off",
  });

  return Object.freeze({ flags, releaseCapabilities });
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

export function resolveEffectiveFeatureFlagsState({
  authenticated,
  queryStatus,
  response,
}) {
  const status = !authenticated
    ? "anonymous"
    : queryStatus === "pending"
      ? "pending"
      : queryStatus === "success"
        ? "ready"
        : "error";

  const normalized =
    status === "ready"
      ? normalizeEffectiveFeatureFlagsResponse(response)
      : CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE;

  return Object.freeze({
    status,
    flags: normalized.flags,
    releaseCapabilities: normalized.releaseCapabilities,
  });
}

/**
 * Navigation and deep links share this predicate. A capability-disabled route
 * is therefore redirected before its lazy component or data query can mount.
 */
export function releaseCapabilitiesAllowDashboardSection(
  section,
  releaseCapabilities,
) {
  switch (section) {
    case "ai":
      return (
        releaseCapabilities.AI_MODE === "read-only" ||
        releaseCapabilities.AI_MODE === "autonomous"
      );
    case "delivery":
      return releaseCapabilities.DELIVERY_ENABLED === true;
    case "integrations":
      return releaseCapabilities.INTEGRATION_WRITES_ENABLED === true;
    default:
      return true;
  }
}
