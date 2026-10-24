import { createContext, useCallback, useContext, useEffect, useRef } from "react";
type GuardState = { dirty: boolean; busy: boolean };
type Navigation = {
  request: (action: () => void) => void;
  register: (read: () => GuardState) => () => void;
  hasOtherChanges: (read: () => GuardState) => boolean;
};
export const MenuNavigationContext = createContext<Navigation | null>(null);
export function useMenuNavigation() {
  const context = useContext(MenuNavigationContext);
  return context?.request ?? ((action: () => void) => action());
}
export function useMenuEditorGuard(dirty: boolean, busy = false) {
  const context = useContext(MenuNavigationContext);
  const state = useRef({ dirty, busy });
  state.current = { dirty, busy };
  const read = useCallback(() => state.current, []);
  const register = context?.register;
  useEffect(() => register?.(read), [register, read]);
  return () => context?.hasOtherChanges(read) ?? false;
}
