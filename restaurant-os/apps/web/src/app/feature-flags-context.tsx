import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, type ReactNode } from "react";
import { useAuth } from "../auth/use-auth";
import { api } from "../lib/api";
import { EffectiveFeatureFlagsContext } from "./use-effective-feature-flags";
import {
  effectiveFeatureFlagsQueryKey,
  EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS,
  normalizeEffectiveFeatureFlagsResponse,
  resolveEffectiveFeatureFlagsState,
  type EffectiveFeatureFlagKey,
  type EffectiveFeatureFlags,
  type EffectiveFeatureFlagsStatus,
  type ReleaseCapabilities,
} from "../lib/effective-feature-flags";

export type { EffectiveFeatureFlagsStatus };

export type EffectiveFeatureFlagsContextValue = Readonly<{
  status: EffectiveFeatureFlagsStatus;
  flags: EffectiveFeatureFlags;
  /**
   * True apenas quando o servidor respondeu `releaseCapabilities` de verdade.
   * Consumidores que gateiam consultas por capability usam este bit para NAO
   * tratar o default fechado (API antiga / estado nao-ready) como "off".
   */
  releaseCapabilitiesKnown: boolean;
  releaseCapabilities: ReleaseCapabilities;
  isEnabled: (key: EffectiveFeatureFlagKey) => boolean;
}>;

const ANONYMOUS_QUERY_KEY = [
  "feature-flags",
  "effective",
  "anonymous",
] as const;

export function EffectiveFeatureFlagsProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { token, user } = useAuth();
  const authenticated = token !== null && user !== null;
  const queryKey = user
    ? effectiveFeatureFlagsQueryKey({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.id,
      })
    : ANONYMOUS_QUERY_KEY;
  const query = useQuery({
    queryKey,
    queryFn: async () =>
      normalizeEffectiveFeatureFlagsResponse(
        await api.effectiveFeatureFlags(token as string),
      ),
    enabled: authenticated,
    retry: 1,
    staleTime: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS,
    refetchInterval: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });

  const { status, flags, releaseCapabilitiesKnown, releaseCapabilities } =
    useMemo(
      () =>
        resolveEffectiveFeatureFlagsState({
          authenticated,
          queryStatus: query.status,
          response: query.data,
        }),
      [authenticated, query.data, query.status],
    );
  const isEnabled = useCallback(
    (key: EffectiveFeatureFlagKey) => status === "ready" && flags[key] === true,
    [flags, status],
  );
  const value = useMemo<EffectiveFeatureFlagsContextValue>(
    () => ({
      status,
      flags,
      releaseCapabilitiesKnown,
      releaseCapabilities,
      isEnabled,
    }),
    [flags, isEnabled, releaseCapabilities, releaseCapabilitiesKnown, status],
  );

  return (
    <EffectiveFeatureFlagsContext.Provider value={value}>
      {children}
    </EffectiveFeatureFlagsContext.Provider>
  );
}
