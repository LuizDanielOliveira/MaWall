export type StudioMotionControls = {
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
};
type MotionFrame = { next: number; changed: boolean };
type MotionSubscriber = { update: (now: number) => MotionFrame; pause: () => boolean };
type MotionContext = { canvas: HTMLCanvasElement; controls: StudioMotionControls | null; invalidate: () => void };
type MotionClock = { subscribe: (subscriber: MotionSubscriber) => () => void };
const clocks = new WeakMap<HTMLCanvasElement, MotionClock>();

/** One timer, visibility observer and draw request for the entire staff layer.
 * Subscribers return their next useful frame, or Infinity while out of view.
 * A dormant room has no polling loop and resumes from actual browser events. */
export function subscribeStudioMotion(context: MotionContext, subscriber: MotionSubscriber): () => void {
  let clock = clocks.get(context.canvas);
  if (!clock) {
    const { canvas, controls, invalidate } = context;
    const doc = canvas.ownerDocument, view = doc.defaultView!;
    const media = view.matchMedia?.('(prefers-reduced-motion: reduce)');
    const subscribers = new Set<MotionSubscriber>();
    let timer: number | undefined, nextWake = Infinity, disposed = false;
    const Observer = view.IntersectionObserver;
    let intersecting = !Observer;
    const visible = () => intersecting && doc.visibilityState !== 'hidden' && !media?.matches;
    const clear = () => { if (timer !== undefined) view.clearTimeout(timer); timer = undefined; nextWake = Infinity; };
    const schedule = (when: number) => {
      if (disposed || !Number.isFinite(when) || when >= nextWake) return;
      clear(); nextWake = when;
      timer = view.setTimeout(tick, Math.max(0, when - view.performance.now()));
    };
    function tick() {
      clear();
      if (disposed) return;
      const now = view.performance.now();
      let next = Infinity, changed = false;
      if (visible()) {
        for (const entry of subscribers) {
          const frame = entry.update(now);
          changed = frame.changed || changed;
          next = Math.min(next, frame.next);
        }
      } else {
        for (const entry of subscribers) changed = entry.pause() || changed;
      }
      // Hidden documents need no final GPU frame, but keep the next visible pose clean.
      if (changed && doc.visibilityState !== 'hidden') invalidate();
      if (visible()) schedule(Math.max(now + 1, next));
    }
    const refresh = () => { if (visible()) schedule(view.performance.now()); else tick(); };
    // Coalesce a burst of control events with an existing near-term gesture frame.
    const cameraChanged = () => { if (visible()) schedule(view.performance.now() + 1000 / 12); };
    const observer = Observer ? new Observer(entries => {
      intersecting = entries.some(entry => entry.target === canvas && entry.isIntersecting);
      refresh();
    }) : undefined;
    observer?.observe(canvas);
    doc.addEventListener('visibilitychange', refresh);
    media?.addEventListener('change', refresh);
    controls?.addEventListener('change', cameraChanged);
    clock = {
      subscribe(entry) {
        subscribers.add(entry); refresh();
        let active = true;
        return () => {
          if (!active) return;
          active = false; subscribers.delete(entry);
          if (entry.pause() && doc.visibilityState !== 'hidden') invalidate();
          if (!subscribers.size) {
            disposed = true; clear(); observer?.disconnect();
            doc.removeEventListener('visibilitychange', refresh);
            media?.removeEventListener('change', refresh);
            controls?.removeEventListener('change', cameraChanged);
            clocks.delete(canvas);
          }
        };
      },
    };
    clocks.set(canvas, clock);
  }
  return clock.subscribe(subscriber);
}
