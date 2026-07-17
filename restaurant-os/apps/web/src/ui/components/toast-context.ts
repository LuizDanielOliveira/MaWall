import { createContext, useContext } from "react";

/**
 * Contexto/API do toast global. Separado do componente (Toast.tsx) para o
 * react-refresh: arquivos .tsx exportam apenas componentes.
 */

export type ToastSeverity = "success" | "info" | "warning" | "danger";

export type ToastApi = {
  show: (
    message: string,
    severity?: ToastSeverity,
    options?: { duration?: number },
  ) => void;
  success: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
  danger: (message: string) => void;
};

export const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) {
    throw new Error("useToast precisa de <ToastProvider> no topo da arvore.");
  }
  return api;
}
