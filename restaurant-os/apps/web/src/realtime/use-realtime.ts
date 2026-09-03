import { createContext, useContext } from "react";
import type { RealtimeContextValue } from "./RealtimeProvider";

/*
 * Fora de `RealtimeProvider.tsx` pelo mesmo motivo de `use-auth.ts`: arquivo
 * de componente exporta so componente (`react-refresh/only-export-components`).
 */
export const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function useRealtime() {
  const context = useContext(RealtimeContext);

  if (!context) {
    throw new Error("useRealtime precisa estar dentro de RealtimeProvider");
  }

  return context;
}
