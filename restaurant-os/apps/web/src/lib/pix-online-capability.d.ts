import type { EffectiveFeatureFlagsResponse } from "./effective-feature-flags.js";

export function canOfferPixOnline(
  state: Pick<
    EffectiveFeatureFlagsResponse,
    "releaseCapabilitiesKnown" | "releaseCapabilities"
  >,
): boolean;

export function isPixOnlineUnavailableError(error: unknown): boolean;
