import { useLayoutEffect, useSyncExternalStore } from "react";
import { useThree } from "@react-three/fiber";

type DprPolicy = number | [number, number];

function readNativeDpr() {
  return typeof window === "undefined" ? 1 : window.devicePixelRatio ?? 2;
}

function subscribeNativeDpr(changed: () => void) {
  if (typeof window === "undefined") return () => {};
  let media: MediaQueryList | undefined;
  const update = () => {
    media?.removeEventListener("change", update);
    media = window.matchMedia?.(`(resolution: ${readNativeDpr()}dppx)`);
    media?.addEventListener("change", update);
    changed();
  };
  update();
  window.addEventListener("resize", update);
  return () => {
    window.removeEventListener("resize", update);
    media?.removeEventListener("change", update);
  };
}

/** Adapt the current scene policy, never Fiber's first-ever viewport.initialDpr. */
export function StudioAdaptiveDpr({ dpr }: { dpr: DprPolicy }) {
  const nativeDpr = useSyncExternalStore(subscribeNativeDpr, readNativeDpr, () => 1);
  const current = useThree(state => state.performance.current);
  const effectiveDpr = useThree(state => state.viewport.dpr);
  const setDpr = useThree(state => state.setDpr);
  const base = Array.isArray(dpr)
    ? Math.min(Math.max(dpr[0], nativeDpr), dpr[1])
    : dpr;
  const target = current * base;

  useLayoutEffect(() => {
    // configure() may restore the base while a camera gesture is still
    // regressed. React to that public DPR change as well as current/policy.
    if (effectiveDpr !== target) setDpr(target);
  }, [effectiveDpr, setDpr, target]);

  // Activity cleanup must not write an old base back into a retained renderer.
  // The canvas owner pauses frames/events; reconnect reads the current policy,
  // native display density and Fiber performance snapshot before drawing.
  return null;
}
