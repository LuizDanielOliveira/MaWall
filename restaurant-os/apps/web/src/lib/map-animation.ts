type MapAnimationOptions = {
  /** Render the current wall-clock position and report whether movement remains. */
  render: () => boolean;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (id: number) => void;
  setTimer: (callback: () => void, delayMs: number) => number;
  clearTimer: (id: number) => void;
  reducedMotion: boolean;
  /** Return a positive delay when moving vehicles are outside the viewport. */
  getDelayMs?: () => number;
};

/**
 * Schedule map work only while vehicles are moving. Call wake after data or
 * visibility changes; suspension keeps the loop reusable, disposal does not.
 * Reduced motion still refreshes live positions, without smooth animation.
 */
export function createMapAnimationLoop(options: MapAnimationOptions) {
  let suspended = true;
  let disposed = false;
  let pending: { id: number; kind: "frame" | "timer" } | null = null;

  const cancelPending = () => {
    if (!pending) return;
    if (pending.kind === "frame") options.cancelFrame(pending.id);
    else options.clearTimer(pending.id);
    pending = null;
  };

  const render = () => {
    pending = null;
    if (disposed || suspended) return;
    const moving = options.render();
    if (!moving || disposed || suspended) return;
    const delayMs = options.reducedMotion
      ? 1_000
      : (options.getDelayMs?.() ?? 0);
    pending =
      Number.isFinite(delayMs) && delayMs > 0
        ? { kind: "timer", id: options.setTimer(render, delayMs) }
        : { kind: "frame", id: options.requestFrame(render) };
  };

  return {
    wake() {
      if (disposed) return;
      suspended = false;
      cancelPending();
      render();
    },
    suspend() {
      suspended = true;
      cancelPending();
    },
    dispose() {
      disposed = true;
      suspended = true;
      cancelPending();
    },
  };
}
