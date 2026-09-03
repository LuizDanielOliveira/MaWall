import { createContext, useContext } from "react";
import type { EffectiveFeatureFlagsContextValue } from "./feature-flags-context";

/*
 * Fora de `feature-flags-context.tsx` pelo mesmo motivo de `use-auth.ts`:
 * arquivo de componente exporta so componente
 * (`react-refresh/only-export-components`).
 */
export const EffectiveFeatureFlagsContext =
  createContext<EffectiveFeatureFlagsContextValue | null>(null);

export function useEffectiveFeatureFlags(): EffectiveFeatureFlagsContextValue {
  const context = useContext(EffectiveFeatureFlagsContext);
  if (!context) {
    throw new Error(
      "useEffectiveFeatureFlags must be used within EffectiveFeatureFlagsProvider",
    );
  }
  return context;
}
