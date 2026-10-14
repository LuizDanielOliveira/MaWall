import { DialogSurface } from "../ui/dialog-presence";
import { useDialogClosing } from "../ui/dialog-presence-context";
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Nonmodal tools stay attached to their launcher and dismiss consistently. */
export function KdsPopover({
  label,
  className = "",
  onClose,
  children,
}: {
  label: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const closing = useDialogClosing();
  const ref = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useLayoutEffect(() => {
    if (closing) return;
    const node = ref.current;
    if (!node) return;
    const document = node.ownerDocument;
    const NodeClass = document.defaultView?.Node;
    const anchor = node.parentElement;
    const trigger = anchor?.querySelector<HTMLButtonElement>(":scope > button");
    let returnFocus = true;
    (
      node.querySelector<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
      ) ?? node
    ).focus();
    const outside = (event: PointerEvent) => {
      if (
        NodeClass &&
        event.target instanceof NodeClass &&
        !anchor?.contains(event.target)
      ) {
        returnFocus = false;
        close.current();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    const focusOutside = (event: FocusEvent) => {
      if (
        NodeClass &&
        event.target instanceof NodeClass &&
        !anchor?.contains(event.target)
      ) {
        returnFocus = false;
        close.current();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", focusOutside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", focusOutside);
      if (
        returnFocus &&
        trigger?.isConnected &&
        (node.contains(document.activeElement) ||
          document.activeElement === document.body)
      ) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [closing]);
  return (
    <DialogSurface as="div"
      ref={ref}
      className={`kds-popover${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-operation-reveal
    >
      {children}
    </DialogSurface>
  );
}
