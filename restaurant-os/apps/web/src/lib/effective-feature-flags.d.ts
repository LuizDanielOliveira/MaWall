export const EFFECTIVE_FEATURE_FLAG_KEYS: readonly [
  "AI_OPENAI_ENABLED",
  "AI_CONVERSATIONS_V2_ENABLED",
  "AI_CONTEXTUAL_DRAWER_ENABLED",
  "INTEGRATION_HUB_V2_ENABLED",
  "HELP_CENTER_ENABLED",
];

export type EffectiveFeatureFlagKey =
  (typeof EFFECTIVE_FEATURE_FLAG_KEYS)[number];

export type EffectiveFeatureFlags = Readonly<
  Record<EffectiveFeatureFlagKey, boolean>
>;

export type EffectiveFeatureFlagsResponse = Readonly<{
  flags: EffectiveFeatureFlags;
  releaseCapabilities: ReleaseCapabilities;
}>;

export type ReleaseCapabilities = Readonly<{
  PUBLIC_STOREFRONT: boolean;
  PUBLIC_PICKUP: boolean;
  PUBLIC_DELIVERY: boolean;
  PUBLIC_PIX_ONLINE: boolean;
  AI_MODE: "off" | "shadow" | "read-only" | "autonomous";
  IFOOD_ENABLED: boolean;
  INTEGRATION_WRITES_ENABLED: boolean;
  IMPERSONATION_ENABLED: boolean;
  SELF_SERVICE_ONBOARDING: boolean;
  DELIVERY_ENABLED: boolean;
  PUBLIC_COUPON: boolean;
  PUBLIC_ADDRESS_MAP: boolean;
}>;

export const CLOSED_EFFECTIVE_FEATURE_FLAGS: EffectiveFeatureFlags;
export const CLOSED_EFFECTIVE_FEATURE_FLAGS_RESPONSE: EffectiveFeatureFlagsResponse;

export function normalizeEffectiveFeatureFlagsResponse(
  value: unknown,
): EffectiveFeatureFlagsResponse;

export type EffectiveFeatureFlagsIdentity = Readonly<{
  tenantId: string;
  userId: string;
  branchId?: string | null;
}>;

export function effectiveFeatureFlagsQueryKey(
  identity: EffectiveFeatureFlagsIdentity,
): readonly ["feature-flags", "effective", string, string, string];

export type EffectiveFeatureFlagsStatus =
  "anonymous" | "pending" | "ready" | "error";

export type EffectiveFeatureFlagsState = Readonly<{
  status: EffectiveFeatureFlagsStatus;
  flags: EffectiveFeatureFlags;
  releaseCapabilities: ReleaseCapabilities;
}>;

export function resolveEffectiveFeatureFlagsState(input: {
  authenticated: boolean;
  queryStatus: "pending" | "error" | "success";
  response?: unknown;
}): EffectiveFeatureFlagsState;

export function releaseCapabilitiesAllowDashboardSection(
  section: string,
  releaseCapabilities: ReleaseCapabilities,
): boolean;
