import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";

/**
 * Um grupo de opcoes (radio): uma parada de Tab (a marcada, ou a primeira) e
 * as setas andam e escolhem dentro dele.
 */
export function RadioGroup({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const radios = [...(ref.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
    const on = radios.findIndex((radio) => radio.getAttribute("aria-checked") === "true");
    radios.forEach((radio, index) => {
      radio.tabIndex = index === (on < 0 ? 0 : on) ? 0 : -1;
    });
  });
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (!step) return;
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = radios.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = radios[(at + step + radios.length) % radios.length];
    next.focus();
    next.click();
  };
  return (
    <div ref={ref} className={className} role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {children}
    </div>
  );
}
