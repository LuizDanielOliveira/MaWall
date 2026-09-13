import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/**
 * Contém o Tab dentro de um overlay (takeover do KDS, fullscreen do salão).
 * Sem isso o foco escapa para a UI coberta: o anel fica invisível atrás do
 * overlay e Enter ativa controles ocultos.
 */
export function trapTabKey(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;
  const root = event.currentTarget;
  // React bubbles portal events through their component ancestors. A nested
  // modal rendered beside this overlay in <body> owns its own Tab cycle.
  if (!root.contains(event.target as Node)) return;
  const focusables = root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;

  if (event.shiftKey) {
    if (active === first || !root.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !root.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}
