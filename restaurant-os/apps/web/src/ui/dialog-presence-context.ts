import {
  createContext,
  useContext,
  useLayoutEffect,
  type RefObject,
} from "react";

export const DialogClosingContext = createContext(false);

export function useDialogClosing() {
  return useContext(DialogClosingContext);
}

/** Close interaction immediately while the same portal finishes its visual exit. */
export function useDialogExitSurface<T extends HTMLElement>(
  ref: RefObject<T | null>,
  exiting = false,
) {
  const contextClosing = useDialogClosing();
  const closing = contextClosing || exiting;
  // A lazy dialog may finish loading after its owner already closed. Capture
  // the outside focus before an autoFocus child is committed into that portal.
  const focusBeforeCommit =
    closing && typeof document !== "undefined" && !ref.current
      ? (document.activeElement as HTMLElement | null)
      : null;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !closing) return;
    const parent = dialog.parentElement;
    const surface =
      parent && /backdrop|overlay|scrim/.test(parent.className)
        ? parent
        : dialog;
    const previousHidden = surface.getAttribute("aria-hidden");
    const previousInert = surface.hasAttribute("inert");
    surface.setAttribute("data-dialog-exit", "");
    surface.setAttribute("inert", "");
    surface.setAttribute("aria-hidden", "true");
    if (
      focusBeforeCommit?.isConnected &&
      surface.contains(document.activeElement)
    ) {
      focusBeforeCommit.focus({ preventScroll: true });
    }
    // Native capture also protects programmatic click/submit and older engines
    // whose inert support is incomplete. No stale form action can run on exit.
    const block = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const events = [
      "click",
      "mousedown",
      "pointerdown",
      "keydown",
      "keyup",
      "submit",
      "input",
      "change",
    ];
    for (const event of events) surface.addEventListener(event, block, true);
    return () => {
      surface.removeAttribute("data-dialog-exit");
      if (!previousInert) surface.removeAttribute("inert");
      // React may already have committed a reopened controlled surface.
      if (surface.getAttribute("aria-hidden") === "true") {
        if (previousHidden == null) surface.removeAttribute("aria-hidden");
        else surface.setAttribute("aria-hidden", previousHidden);
      }
      for (const event of events)
        surface.removeEventListener(event, block, true);
    };
  }, [closing, ref, focusBeforeCommit]);
  return closing;
}
