import { useLayoutEffect, useRef } from "react";
import { keyboardInsetFrom } from "../lib/keyboard-inset.js";

/** Safari's keyboard can shrink only the visual viewport, leaving 100dvh intact. */
export function useAuthViewport() {
  const frameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = frameRef.current?.closest<HTMLElement>(".login-shell");
    const viewport = window.visualViewport;
    if (!root || !viewport) return;
    const mobile = window.matchMedia("(max-width: 820px)");
    const touch = window.matchMedia("(pointer: coarse)");
    let frame = 0;
    let appliedHeight = "";
    const measure = () => {
      frame = 0;
      const keyboard =
        (mobile.matches || touch.matches) &&
        viewport.height > 0 &&
        Math.abs(viewport.scale - 1) < 0.01 &&
        keyboardInsetFrom({
          innerHeight: window.innerHeight,
          visualHeight: viewport.height,
          offsetTop: viewport.offsetTop,
        }) > 0;
      const height = keyboard ? `${Math.round(viewport.height)}px` : "";
      if (height === appliedHeight) return;
      appliedHeight = height;
      if (keyboard) {
        root.style.setProperty("--auth-viewport-height", height);
        root.dataset.authKeyboard = "true";
        const active = document.activeElement;
        if (active instanceof HTMLInputElement && root.contains(active))
          active.scrollIntoView({
            block: "nearest",
            inline: "nearest",
            behavior: "instant",
          });
      } else {
        root.style.removeProperty("--auth-viewport-height");
        delete root.dataset.authKeyboard;
      }
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      root.style.removeProperty("--auth-viewport-height");
      delete root.dataset.authKeyboard;
    };
  }, []);
  return frameRef;
}
