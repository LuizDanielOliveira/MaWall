import { createContext, useContext } from "react";

/**
 * Contexto/API do toast global. Separado do componente (Toast.tsx) para o
 * react-refresh: arquivos .tsx exportam apenas componentes.
 */

export type ToastSeverity = "success" | "info" | "warning" | "danger";

/** Acao inline do aviso ("Desfazer", "Abrir mesa"). Ao clicar, o aviso fecha. */
export type ToastAction = {
  label: string;
  onClick: () => void;
};

export type ToastOptions = {
  duration?: number;
  /** Linha de destaque acima da mensagem; a mensagem vira o detalhe. */
  title?: string;
  action?: ToastAction;
};

export type ToastApi = {
  show: (
    message: string,
    severity?: ToastSeverity,
    options?: ToastOptions,
  ) => void;
  success: (message: string, options?: ToastOptions) => void;
  info: (message: string, options?: ToastOptions) => void;
  warning: (message: string, options?: ToastOptions) => void;
  danger: (message: string, options?: ToastOptions) => void;
};

export const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) {
    throw new Error("useToast precisa de <ToastProvider> no topo da arvore.");
  }
  return api;
}
