import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { playOperationalChange } from "./operational-motion";

/** Shared keyboard/ARIA contract; callers retain their surface's markup and style. */
export function useTabList<T extends string>({
  items, active, onChange, orientation = "horizontal",
}: {
  items: readonly T[];
  active: T;
  onChange: (value: T) => void;
  orientation?: "horizontal" | "vertical" | "auto";
}) {
  const id = useId();
  const list = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  const previous = useRef(active);
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const [measuredOrientation, setMeasuredOrientation] = useState<"horizontal" | "vertical">("horizontal");
  const selected = items.includes(active) ? active : items[0];
  const direction = orientation === "auto" ? measuredOrientation : orientation;
  useLayoutEffect(() => {
    if (previous.current === active) return;
    previous.current = active;
    return playOperationalChange(panel.current);
  }, [active]);
  useLayoutEffect(() => {
    if (orientation !== "auto" || !list.current) return;
    const element = list.current;
    const measure = () => setMeasuredOrientation(
      window.getComputedStyle(element).flexDirection.startsWith("column") ? "vertical" : "horizontal",
    );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [orientation]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, value: T) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const previous = direction === "vertical" ? "ArrowUp" : "ArrowLeft";
    const next = direction === "vertical" ? "ArrowDown" : "ArrowRight";
    if (![previous, next, "Home", "End"].includes(event.key)) return;
    const index = items.indexOf(value);
    if (index < 0 || !items.length) return;
    event.preventDefault();
    const rtl = direction === "horizontal" && window.getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = event.key === next ? !rtl : rtl;
    const target = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (index + (forward ? 1 : -1) + items.length) % items.length;
    onChange(items[target]);
    buttons.current.get(items[target])?.focus();
  }
  return {
    listProps: {
      role: "tablist" as const,
      "aria-orientation": direction,
      ref: (element: HTMLElement | null) => { list.current = element; },
    },
    tabProps: (value: T) => ({
      role: "tab" as const,
      id: `${id}-tab-${encodeURIComponent(value)}`,
      "aria-controls": `${id}-panel`,
      "aria-selected": value === selected,
      tabIndex: value === selected ? 0 : -1,
      ref: (element: HTMLButtonElement | null) => {
        if (element) buttons.current.set(value, element);
        else buttons.current.delete(value);
      },
      onClick: () => onChange(value),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => onKeyDown(event, value),
    }),
    panelProps: {
      ref: (element: HTMLElement | null) => { panel.current = element; },
      role: "tabpanel" as const,
      id: `${id}-panel`,
      "aria-labelledby": selected ? `${id}-tab-${encodeURIComponent(selected)}` : undefined,
      tabIndex: 0,
    },
  };
}
