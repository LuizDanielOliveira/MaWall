/**
 * UM relogio por tela, sincronizado com o servidor. React assina apenas nas
 * FOLHAS que dependem do tempo, entao um tique nao re-renderiza o mapa de
 * Entregas nem a fila de Mesas — so os rotulos que contam minutos.
 *
 * Nasceu em `components/delivery/delivery-clock.js` (05/09/2026) e mudou para
 * `lib/` em 17/09/2026, quando a fila do salao passou a precisar do mesmo
 * tique: o modulo nunca soube nada sobre entregas.
 *
 * A injecao de runtime mantem timer e visibilidade testaveis sem DOM.
 */
export function createLiveClock(
  runtime = {
    now: () => Date.now(),
    setInterval: (callback, delay) => window.setInterval(callback, delay),
    clearInterval: (timer) => window.clearInterval(timer),
    isHidden: () => document.hidden,
    subscribeVisibility: (callback) => {
      document.addEventListener("visibilitychange", callback);
      return () => document.removeEventListener("visibilitychange", callback);
    },
  },
) {
  const listeners = new Set();
  let offsetMs = 0;
  let snapshot = runtime.now();
  let timer = null;
  let removeVisibilityListener = null;

  const tick = () => {
    const next = runtime.now() + offsetMs;
    if (next === snapshot) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const stop = () => {
    if (timer !== null) runtime.clearInterval(timer);
    timer = null;
  };
  const syncVisibility = () => {
    stop();
    if (runtime.isHidden() || listeners.size === 0) return;
    tick();
    timer = runtime.setInterval(tick, 1_000);
  };

  return {
    getSnapshot: () => snapshot,
    setOffset(nextOffsetMs) {
      const next = Number.isFinite(nextOffsetMs) ? nextOffsetMs : 0;
      if (offsetMs === next) return;
      offsetMs = next;
      tick();
    },
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        removeVisibilityListener = runtime.subscribeVisibility(syncVisibility);
        syncVisibility();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stop();
        removeVisibilityListener?.();
        removeVisibilityListener = null;
      };
    },
  };
}

/**
 * Keep a leaf's timestamp stable while the values it displays stay the same.
 * The original subscription owns the timer and visibility lifecycle; this
 * projection only lets useSyncExternalStore skip an unchanged leaf snapshot.
 */
export function projectLiveClock(clock, keyOf) {
  let snapshot = clock.getSnapshot();
  let key = keyOf(snapshot);
  return {
    subscribe: clock.subscribe,
    getSnapshot() {
      const next = clock.getSnapshot();
      const nextKey = keyOf(next);
      if (!Object.is(key, nextKey)) {
        key = nextKey;
        snapshot = next;
      }
      return snapshot;
    },
  };
}
