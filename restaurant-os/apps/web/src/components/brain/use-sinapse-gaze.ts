import { useEffect, type RefObject } from "react";

/** Follow the mouse only while the current mascot is visible and motion is on. */
export function useSinapseGaze(
  rootRef: RefObject<HTMLElement | null>,
  still: boolean,
  activeTurnId: string | undefined,
): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || still) return;
    const doc = root.ownerDocument;
    const view = doc.defaultView;
    if (!view) return;
    const reduced = view.matchMedia?.("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let target: HTMLElement | null = null;
    let pointer = { x: 0, y: 0 };

    const reset = () => {
      if (frame) view.cancelAnimationFrame(frame);
      frame = 0;
      target?.style.removeProperty("--bchat-look-x");
      target?.style.removeProperty("--bchat-look-y");
      target?.removeAttribute("data-gaze");
      target = null;
    };
    const paused = () =>
      doc.hidden ||
      reduced?.matches ||
      doc.documentElement.dataset.rosPower === "lite";

    const apply = () => {
      frame = 0;
      if (paused()) {
        reset();
        return;
      }
      const orb = root.querySelector<HTMLElement>(
        ".bchat-orb.is-hero, .bchat-orb.is-row",
      );
      if (orb !== target) reset();
      if (!orb) return;
      const rect = orb.getBoundingClientRect();
      const bounds = (
        orb.closest<HTMLElement>(".bchat-scroll") ?? root
      ).getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        rect.bottom <= Math.max(0, bounds.top) ||
        rect.top >= Math.min(view.innerHeight, bounds.bottom) ||
        rect.right <= Math.max(0, bounds.left) ||
        rect.left >= Math.min(view.innerWidth, bounds.right)
      ) {
        reset();
        return;
      }
      target = orb;
      const reach = Math.max(
        1,
        Math.min(view.innerWidth, view.innerHeight) * 0.4,
      );
      const clamp = (value: number) => Math.max(-1, Math.min(1, value));
      orb.style.setProperty(
        "--bchat-look-x",
        clamp((pointer.x - rect.left - rect.width / 2) / reach).toFixed(3),
      );
      orb.style.setProperty(
        "--bchat-look-y",
        clamp((pointer.y - rect.top - rect.height / 2) / reach).toFixed(3),
      );
      orb.dataset.gaze = "pointer";
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      if (paused()) {
        reset();
        return;
      }
      pointer = { x: event.clientX, y: event.clientY };
      if (!frame) frame = view.requestAnimationFrame(apply);
    };
    // Power and accessibility preferences can change without a React render.
    const power = new MutationObserver(reset);
    power.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["data-ros-power"],
    });
    root.addEventListener("pointermove", onMove, { passive: true });
    root.addEventListener("pointerleave", reset);
    root.addEventListener("pointercancel", reset);
    root.addEventListener("scroll", reset, true);
    view.addEventListener("blur", reset);
    view.addEventListener("resize", reset);
    doc.addEventListener("visibilitychange", reset);
    reduced?.addEventListener("change", reset);
    return () => {
      reset();
      power.disconnect();
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", reset);
      root.removeEventListener("pointercancel", reset);
      root.removeEventListener("scroll", reset, true);
      view.removeEventListener("blur", reset);
      view.removeEventListener("resize", reset);
      doc.removeEventListener("visibilitychange", reset);
      reduced?.removeEventListener("change", reset);
    };
  }, [rootRef, still, activeTurnId]);
}
