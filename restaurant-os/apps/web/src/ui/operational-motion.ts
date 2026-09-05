const running = new WeakMap<HTMLElement, () => void>();

/** Finite feedback only. A hidden/offscreen surface never queues a replay. */
export function playOperationalChange(element: HTMLElement | null): () => void {
  const noop = () => undefined;
  if (!element) return noop;
  running.get(element)?.();
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  if (!view || doc.hidden || typeof element.animate !== "function") return noop;
  const preference = view.matchMedia?.("(prefers-reduced-motion: reduce)");
  if (preference?.matches) return noop;
  const rect = element.getBoundingClientRect();
  if (
    rect.width === 0 ||
    rect.height === 0 ||
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= view.innerHeight ||
    rect.left >= view.innerWidth
  )
    return noop;

  let animation: Animation;
  try {
    animation = element.animate(
      [
        { opacity: 0.55, transform: "translateY(4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 240, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "none" },
    );
  } catch {
    return noop;
  }

  const release = () => {
    doc.removeEventListener("visibilitychange", onVisibility);
    preference?.removeEventListener("change", onPreference);
    if (running.get(element) === stop) running.delete(element);
    animation.onfinish = null;
    animation.oncancel = null;
  };
  const stop = () => {
    release();
    animation.cancel();
  };
  const onVisibility = () => {
    if (doc.hidden) stop();
  };
  const onPreference = () => {
    if (preference?.matches) stop();
  };
  running.set(element, stop);
  animation.onfinish = release;
  animation.oncancel = release;
  doc.addEventListener("visibilitychange", onVisibility);
  preference?.addEventListener("change", onPreference);
  return stop;
}
