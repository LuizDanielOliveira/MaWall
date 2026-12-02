/**
 * Ganchos pequenos da casca: conexao do aparelho e o relogio que anda.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { markReach, readReach, subscribeReach } from "../boot/net";

function subscribeOnline(listener: () => void): () => void {
  const unsubscribeReach = subscribeReach(listener);
  // O aparelho voltou: a proxima chamada decide de novo se o servidor responde.
  const back = () => {
    markReach(true);
    listener();
  };
  window.addEventListener("online", back);
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    unsubscribeReach();
    window.removeEventListener("online", back);
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

const readOnline = () =>
  (typeof navigator === "undefined" ? true : navigator.onLine !== false) && readReach();

/** O aparelho diz que tem rede (o erro de rede da leitura completa a resposta). */
export function useNavigatorOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, readOnline, () => true);
}

/**
 * "Agora" que anda de tempos em tempos (para "fechou ha 12 min" e prazos),
 * so com o app na frente. Uma re-renderizacao por intervalo, nada mais.
 */
export function useTick(intervalMs = 30_000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return undefined;
    let timer: number | null = null;
    const start = () => {
      if (timer !== null) return;
      setNow(Date.now());
      timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs, enabled]);
  return now;
}
