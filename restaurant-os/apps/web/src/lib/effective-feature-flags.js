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

  return Object.freeze({ flags });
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

  return Object.freeze({
    status,
    flags:
      status === "ready"
        ? normalizeEffectiveFeatureFlagsResponse(response).flags
        : CLOSED_EFFECTIVE_FEATURE_FLAGS,
  });
}
