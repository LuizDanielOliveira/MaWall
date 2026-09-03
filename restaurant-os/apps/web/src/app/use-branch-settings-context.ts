import { createContext, useContext } from "react";
import type { BranchSettingsContextValue } from "./settings-context";

/*
 * Fora de `settings-context.tsx` pelo mesmo motivo de `use-auth.ts`: arquivo
 * de componente exporta so componente (`react-refresh/only-export-components`).
 */
export const BranchSettingsContext = createContext<BranchSettingsContextValue>({
  regionalization: null,
  settings: null,
  isLoading: false,
  isRegionalizationLoading: false,
});

/** Regionalizacao minima e configuracoes protegidas da filial ativa. */
export function useBranchSettingsContext(): BranchSettingsContextValue {
  return useContext(BranchSettingsContext);
}
