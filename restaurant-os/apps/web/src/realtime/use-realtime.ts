import { createContext, useContext } from "react";
import type {
  RealtimeConnectionValue,
  RealtimeContextValue,
} from "./RealtimeProvider";

/*
 * Fora de `RealtimeProvider.tsx` pelo mesmo motivo de `use-auth.ts`: arquivo
 * de componente exporta so componente (`react-refresh/only-export-components`).
 */
export const RealtimeContext = createContext<RealtimeContextValue | null>(null);
export const RealtimeConnectionContext =
  createContext<RealtimeConnectionValue | null>(null);

/** Connectivity updates immediately; unrelated event diagnostics do not rerender consumers. */
export function useRealtimeConnection() {
  const context = useContext(RealtimeConnectionContext);
  if (!context) {
    throw new Error(
      "useRealtimeConnection precisa estar dentro de RealtimeProvider",
    );
  }
  return context;
}

export function useRealtime() {
  const context = useContext(RealtimeContext);

  if (!context) {
    throw new Error("useRealtime precisa estar dentro de RealtimeProvider");
  }

  return context;
}
