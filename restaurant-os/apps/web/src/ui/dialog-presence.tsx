import {
  createElement,
  useCallback,
  useContext,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";
import { useSurfacePresence } from "./use-surface-presence";
import {
  DialogClosingContext,
  useDialogExitSurface,
} from "./dialog-presence-context";

/** Retain the existing React subtree for its exit, never a copy of its DOM. */
export function DialogPresence({ children }: { children: ReactNode }) {
  const inheritedClosing = useContext(DialogClosingContext);
  const open = Boolean(children);
  const presence = useSurfacePresence(open);
  const [retained, setRetained] = useState(children);
  const [cycle, setCycle] = useState({ open, generation: 0 });
  // A logical close discards a draft. A new opening must never reuse form state
  // belonging to a previous record, even when it interrupts the visual exit.
  if (open !== cycle.open)
    setCycle({ open, generation: cycle.generation + (open ? 1 : 0) });
  // Updating this component during render keeps the last committed props intact
  // when the owner clears a selection and its dialog in the same update.
  if (open && children !== retained) setRetained(children);
  if (!presence.present && retained != null) setRetained(null);
  return (
    <DialogClosingContext.Provider
      key={cycle.generation}
      value={inheritedClosing || !open}
    >
      {open ? children : presence.present ? retained : null}
    </DialogClosingContext.Provider>
  );
}

/** Preserve the exact DOM element and forwarded ref for inline legacy surfaces. */
export function DialogSurface({
  as,
  ref,
  ...props
}: HTMLAttributes<HTMLElement> & {
  as: "div" | "section" | "aside" | "form";
  ref?: Ref<HTMLElement>;
}) {
  const innerRef = useRef<HTMLElement | null>(null);
  useDialogExitSurface(innerRef);
  const attach = useCallback(
    (node: HTMLElement | null) => {
      innerRef.current = node;
      const cleanup = typeof ref === "function" ? ref(node) : undefined;
      if (ref && typeof ref !== "function") ref.current = node;
      return () => {
        innerRef.current = null;
        if (typeof cleanup === "function") cleanup();
        else if (typeof ref === "function") ref(null);
        else if (ref) ref.current = null;
      };
    },
    [ref],
  );
  return createElement(as, { ...props, ref: attach });
}
