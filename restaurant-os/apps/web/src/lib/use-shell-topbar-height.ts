import { useLayoutEffect, type RefObject } from "react";

/** Publish the real header height only below its consuming page root. */
export function useShellTopbarHeight(
  rootRef: RefObject<HTMLElement | null>,
  enabled = true,
) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    const topbar = root
      ?.closest<HTMLElement>(".app-shell")
      ?.querySelector<HTMLElement>(".app-topbar");
    if (!enabled || !root || !topbar || typeof ResizeObserver === "undefined")
      return;

    let active = true;
    const publish = () => {
      if (!active || rootRef.current !== root) return;
      // Same border-box measurement and rounding as the shell publisher.
      const value = `${Math.ceil(topbar.getBoundingClientRect().height)}px`;
      if (root.style.getPropertyValue("--ros-shell-topbar-h") !== value)
        root.style.setProperty("--ros-shell-topbar-h", value);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(topbar);
    return () => {
      active = false;
      observer.disconnect();
      // Activity owns this root and keeps its last geometry while hidden.
      // Reconnection publishes the current measure before subsequent layout
      // effects; permanent unmount removes the entire owned DOM element.
    };
  }, [rootRef, enabled]);
}
