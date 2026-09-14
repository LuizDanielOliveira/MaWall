const running = new WeakMap<HTMLElement, () => void>();

/** Finite feedback only. A hidden/offscreen surface never queues a replay. */
export function playOperationalChange(
  element: HTMLElement | null,
  options: { preserveTransform?: boolean; onRelease?: () => void } = {},
): () => void {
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
        { opacity: 0.55, ...(!options.preserveTransform && { transform: "translateY(4px)" }) },
        { opacity: 1, ...(!options.preserveTransform && { transform: "none" }) },
      ],
      { duration: 240, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "none" },
    );
  } catch {
    return noop;
  }

  // Movimento Brasa: enquanto a mudanca anima, o elemento carrega
  // `data-operational-change` para o CSS desenhar o anel de brasa (um
  // pseudo-elemento; a WAAPI nao alcanca pseudo em todo navegador do alvo).
  // Sai junto com a animacao, terminada ou cancelada.
  element.dataset.operationalChange = "";
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    doc.removeEventListener("visibilitychange", onVisibility);
    preference?.removeEventListener("change", onPreference);
    if (running.get(element) === stop) running.delete(element);
    delete element.dataset.operationalChange;
    animation.onfinish = null;
    animation.oncancel = null;
    options.onRelease?.();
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
