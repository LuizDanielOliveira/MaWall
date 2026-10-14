import { useSyncExternalStore, type RefObject } from "react";

const locks = new WeakMap<HTMLElement, number>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const menuPanelShellBlocked = (shell: HTMLElement | null) =>
  Boolean(shell && locks.get(shell));

/** React owns inert. Acquisitions supply a separate, composable reason for it. */
export function acquireMenuPanelShellLock(shell: HTMLElement) {
  locks.set(shell, (locks.get(shell) ?? 0) + 1);
  notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (locks.get(shell) ?? 1) - 1;
    if (remaining > 0) locks.set(shell, remaining);
    else locks.delete(shell);
    notify();
  };
}

export function useMenuPanelShellBlocked(shell: RefObject<HTMLElement | null>) {
  return useSyncExternalStore(subscribe, () => menuPanelShellBlocked(shell.current), () => false);
}
