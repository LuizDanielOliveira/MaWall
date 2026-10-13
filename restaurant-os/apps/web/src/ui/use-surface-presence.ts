import { useLayoutEffect, useState } from "react";
import { rosMotion } from "../design-system/v2/motion-config";

export const SURFACE_EXIT_MS = rosMotion.duration.fast * 1000;

/**
 * The owner closes logically immediately: focus, scroll lock and requests never
 * wait for animation. Only an inert, aria-hidden visual remains for one exit.
 * Reopening cancels the old deadline; hidden tabs/reduced motion finish at once.
 */
export function useSurfacePresence(open: boolean) {
  const [retained, setRetained] = useState(open);
  useLayoutEffect(() => {
    if (open) {
      setRetained(true);
      return;
    }
    if (!retained) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (document.hidden || preference?.matches) {
      setRetained(false);
      return;
    }
    const finish = () => setRetained(false);
    const onVisibility = () => { if (document.hidden) finish(); };
    const onPreference = () => { if (preference?.matches) finish(); };
    const timeout = window.setTimeout(finish, SURFACE_EXIT_MS);
    document.addEventListener("visibilitychange", onVisibility);
    preference?.addEventListener("change", onPreference);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVisibility);
      preference?.removeEventListener("change", onPreference);
    };
  }, [open, retained]);
  return {
    present: open || retained,
    props: {
      "data-motion-state": open ? "open" as const : "closing" as const,
      "aria-hidden": !open || undefined,
      inert: !open || undefined,
    },
  };
}
