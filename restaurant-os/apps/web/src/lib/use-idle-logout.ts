import { useEffect, useRef } from "react";
import { useBranchSettingsContext } from "../app/use-branch-settings-context";
import { useAuth } from "../auth/use-auth";

/**
 * Auto-logout por inatividade. Le "Tempo de sessao" (sessionTimeoutMinutes) das
 * Configuracoes → Seguranca. 0 = desativado. Qualquer atividade (ponteiro,
 * teclado, toque, scroll) reinicia o cronometro. Ao expirar, faz logout.
 */
export function useIdleLogout() {
  const { settings } = useBranchSettingsContext();
  const { token, logout } = useAuth();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const minutes = settings?.sessionTimeoutMinutes ?? 0;

  useEffect(() => {
    if (!token || minutes <= 0) return;
    const ms = minutes * 60_000;

    const reset = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => logout(), ms);
    };

    const events: (keyof WindowEventMap)[] = [
      "pointerdown",
      "keydown",
      "scroll",
      "touchstart",
      "mousemove",
    ];
    for (const ev of events) window.addEventListener(ev, reset, { passive: true });
    reset();

    return () => {
      if (timer.current) clearTimeout(timer.current);
      for (const ev of events) window.removeEventListener(ev, reset);
    };
  }, [token, minutes, logout]);
}
