import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./toast.css";

/**
 * Toast global (D2 do plano-apex-total): feedback transitório único para o app
 * inteiro, no lugar dos toasts ad hoc por tela. Portal direto no <body> — fora
 * das regiões que os dialogs marcam como inert — com dedupe por mensagem e
 * live region correta por severidade (status/alert).
 */

export type ToastSeverity = "success" | "info" | "warning" | "danger";

type ToastItem = {
  id: number;
  message: string;
  severity: ToastSeverity;
  leaving: boolean;
};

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

const MAX_VISIBLE = 4;
const LEAVE_MS = 160;
const DEFAULT_DURATION: Record<ToastSeverity, number> = {
  success: 3200,
  info: 3200,
  warning: 5000,
  danger: 6000,
};

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) {
    throw new Error("useToast precisa de <ToastProvider> no topo da árvore.");
  }
  return api;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const remove = useCallback((id: number) => {
    const pending = timers.current.get(id);
    if (pending !== undefined) {
      window.clearTimeout(pending);
      timers.current.delete(id);
    }
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      setItems((current) =>
        current.map((item) =>
          item.id === id ? { ...item, leaving: true } : item,
        ),
      );
      const pending = timers.current.get(id);
      if (pending !== undefined) window.clearTimeout(pending);
      timers.current.set(
        id,
        window.setTimeout(() => remove(id), LEAVE_MS),
      );
    },
    [remove],
  );

  const show = useCallback(
    (
      message: string,
      severity: ToastSeverity = "info",
      options?: { duration?: number },
    ) => {
      const duration = options?.duration ?? DEFAULT_DURATION[severity];
      setItems((current) => {
        // Dedupe: mensagem idêntica visível só reinicia o relógio.
        const existing = current.find(
          (item) =>
            !item.leaving &&
            item.message === message &&
            item.severity === severity,
        );
        if (existing) {
          const pending = timers.current.get(existing.id);
          if (pending !== undefined) window.clearTimeout(pending);
          timers.current.set(
            existing.id,
            window.setTimeout(() => dismiss(existing.id), duration),
          );
          return current;
        }

        const id = nextId.current;
        nextId.current += 1;
        timers.current.set(
          id,
          window.setTimeout(() => dismiss(id), duration),
        );
        const next = [...current, { id, message, severity, leaving: false }];
        return next.length > MAX_VISIBLE ? next.slice(-MAX_VISIBLE) : next;
      });
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (message) => show(message, "success"),
      info: (message) => show(message, "info"),
      warning: (message) => show(message, "warning"),
      danger: (message) => show(message, "danger"),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {typeof document !== "undefined" &&
        createPortal(
          <div
            className="ros-toast-viewport"
            data-ui-version="2"
            data-ui-scope="portal"
          >
            {items.map((item) => (
              <div
                key={item.id}
                className={`ros-toast ros-toast--${item.severity}${
                  item.leaving ? " ros-toast--leaving" : ""
                }`}
                role={
                  item.severity === "danger" || item.severity === "warning"
                    ? "alert"
                    : "status"
                }
              >
                <span className="ros-toast-message">{item.message}</span>
                <button
                  type="button"
                  className="ros-toast-close"
                  aria-label="Fechar aviso"
                  onClick={() => dismiss(item.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
