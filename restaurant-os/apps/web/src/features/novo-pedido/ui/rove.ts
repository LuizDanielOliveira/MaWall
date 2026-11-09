import type { KeyboardEvent } from "react";
import { clamp } from "../hooks/use-box";

/** Uma parada de Tab por grupo; as setas andam dentro dele. */
export function roveKeys(event: KeyboardEvent<HTMLElement>, cols: number) {
  const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols } as Record<string, number>)[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rv]")].filter(
    (item) => item.getClientRects().length > 0,
  );
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : clamp(index + step, 0, items.length - 1);
  items.forEach((item, position) => {
    item.tabIndex = position === next ? 0 : -1;
  });
  items[next].focus();
}

