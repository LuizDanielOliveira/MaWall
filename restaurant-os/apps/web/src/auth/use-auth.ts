import { createContext, useContext } from "react";
import type { AuthContextValue } from "./auth-context";

/*
 * O contexto e o hook moram FORA de `auth-context.tsx` de proposito: um
 * arquivo que exporta componente (o provider) e funcao (o hook) quebra o Fast
 * Refresh do Vite, e `react-refresh/only-export-components` e ERRO no lint do
 * painel, sem orcamento, desde que os sete casos herdados foram zerados.
 */
export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }

  return context;
}
