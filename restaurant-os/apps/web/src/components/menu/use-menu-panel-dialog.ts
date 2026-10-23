import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { acquireMenuPanelShellLock } from "../../lib/menu-panel-shell-lock";

const COMPACT_PANEL = "(max-width: 1599px)";

/** The same panel stays mounted when resizing; only its modal lifecycle changes. */
export function useMenuPanelDialog(
  onClose: () => void,
  enabled: boolean,
  closeOnEscape = true,
  mount?: (node: HTMLElement | null) => void | (() => void),
) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const launcher = useRef<HTMLElement | null>(null);
  const wasEnabled = useRef(false);
  const wasModal = useRef(false);
  if (enabled && !wasEnabled.current) {
    launcher.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    wasModal.current = false;
  }
  wasEnabled.current = enabled;
  const [compact, setCompact] = useState(
    () => window.matchMedia?.(COMPACT_PANEL).matches ?? false,
  );
  useEffect(() => {
    const query = window.matchMedia?.(COMPACT_PANEL);
    if (!query) return;
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const active = enabled && compact;
  if (active) wasModal.current = true;
  const inlineFocus = !active && enabled && dialogRef.current?.contains(document.activeElement)
    ? document.activeElement as HTMLElement : null;
  useLayoutEffect(() => {
    const shell = dialogRef.current?.closest<HTMLElement>(".ros-operations-shell");
    if (active && shell) return acquireMenuPanelShellLock(shell);
  }, [active]);
  // Forms have explicit Cancel controls. Escape must not silently discard drafts.
  useDialogLifecycle(dialogRef, () => { if (closeOnEscape) onClose(); }, active);
  useEffect(() => {
    // Deactivating the trap on resize must not pull the caret out of a live draft.
    if (inlineFocus?.isConnected) inlineFocus.focus({ preventScroll: true });
  }, [inlineFocus]);
  useEffect(() => {
    if (!enabled) return;
    // A resize can temporarily make the editor inline. Its next modal cycle
    // must still return to the original launcher when the editor is removed.
    const target = launcher.current;
    return () => {
      if (wasModal.current && target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [enabled]);
  const ref = useCallback((node: HTMLElement | null) => {
    dialogRef.current = node;
    return mount?.(node);
  }, [mount]);
  return {
    ref,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!active && enabled && closeOnEscape && event.key === "Escape" && event.currentTarget.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    },
    role: active ? "dialog" as const : undefined,
    "aria-modal": active ? true as const : undefined,
    tabIndex: active ? -1 : undefined,
  };
}
