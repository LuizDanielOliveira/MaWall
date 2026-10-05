/** Demand scenes advance only for new real events or explicit movement input.
 * Duplicate counters and visibility changes never restart decorative motion. */
export function createFiniteFrameDemand(initialSequence = 0, burstMs = 3000) {
  let lastSequence = initialSequence, deadline = 0, visible = true, reduced = false;
  let gesture = false, previousFrame: number | undefined, time = 0, generation = 0;
  return {
    setPolicy(nextVisible: boolean, nextReduced: boolean) {
      if (visible === nextVisible && reduced === nextReduced) return;
      visible = nextVisible; reduced = nextReduced; previousFrame = undefined;
      if (!visible || reduced) { deadline = 0; generation++; }
      if (!visible) gesture = false;
    },
    news(sequence: number, now: number) {
      if (!Number.isFinite(sequence) || sequence <= lastSequence) return false;
      lastSequence = sequence;
      if (visible && !reduced) {
        if (!deadline) previousFrame = undefined;
        deadline = now + burstMs;
      }
      return visible;
    },
    setGesture(active: boolean) {
      if (gesture !== active) previousFrame = undefined;
      gesture = active && visible;
    },
    frame(now: number) {
      const animating = visible && !reduced && now < deadline;
      if (deadline && !animating) { deadline = 0; generation++; }
      const moving = visible && gesture;
      const elapsed = previousFrame === undefined ? 0 : Math.min(0.05, Math.max(0, (now - previousFrame) / 1000));
      const delta = animating ? elapsed : 0;
      time += delta;
      previousFrame = animating || moving ? now : undefined;
      return { time, delta, gestureDelta: moving ? elapsed : 0, generation, animating, continue: animating || moving };
    },
  };
}
