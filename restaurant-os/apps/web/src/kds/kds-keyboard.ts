/** Leave native controls and overlays in charge of their keyboard events. */
export function acceptsKdsShortcut(event: KeyboardEvent, board: HTMLElement | null): boolean {
  if (!board || event.defaultPrevented || event.repeat || event.isComposing) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const doc = board.ownerDocument;
  if (doc.documentElement.dataset.overlayOpen === "true") return false;
  const target = event.target as HTMLElement | null;
  if (!target) return false;
  if (target !== doc.body && target !== doc.documentElement && !board.contains(target)) return false;
  // Board popovers are not modal portals and do not lock the document. They
  // still own the keyboard until closed, including when focus stays on the
  // toolbar button that opened them.
  if (board.querySelector("[role='dialog'], [role='alertdialog']")) {
    return event.key === "Escape";
  }
  if (target.closest("input, select, textarea, [contenteditable]:not([contenteditable='false'])")) return false;
  const dialog = target.closest("[role='dialog'], [role='alertdialog']");
  // The integrated kiosk takeover is itself a dialog containing this board.
  if (dialog && !dialog.contains(board)) return false;
  // Space on a focused button must activate THAT button, never the selected
  // ticket behind it (pagination, sound, item bump, history or undo).
  if (event.key === " " && target.closest("button, a[href], summary, [role='button'], [role='checkbox'], [role='switch'], [role='menuitem']")) return false;
  return true;
}
