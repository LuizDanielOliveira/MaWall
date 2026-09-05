/**
 * One server-synchronized clock per delivery screen. React subscribes only at
 * time-dependent leaves, so a fleet tick cannot render the map or its parent.
 * Runtime injection keeps timer/visibility behavior testable without a DOM.
 */
export function createDeliveryClock(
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
