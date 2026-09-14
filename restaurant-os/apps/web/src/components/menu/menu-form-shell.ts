const editingPanels = new WeakMap<Element, number>();

/** React 19 ref cleanup follows the actual panel, including route changes. */
export function menuFormShellRef(node: HTMLElement | null) {
  const shell = node?.closest(".ros-operations-shell");
  if (!shell) return;
  editingPanels.set(shell, (editingPanels.get(shell) ?? 0) + 1);
  shell.setAttribute("data-menu-form-open", "");
  return () => {
    const remaining = (editingPanels.get(shell) ?? 1) - 1;
    if (remaining > 0) {
      editingPanels.set(shell, remaining);
    } else {
      editingPanels.delete(shell);
      shell.removeAttribute("data-menu-form-open");
    }
  };
}
