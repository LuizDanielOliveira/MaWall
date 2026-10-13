import { createContext, useEffect, useMemo, useRef } from "react";
import type { AuthUser } from "../lib/api";
import {
  authorizationFingerprint,
  onAuthenticationTransition,
  onAuthorizationInvalidated,
  readAuthenticationTransition,
} from "../lib/authorization-session";
import { DASHBOARD_NAVIGATION_EVENT } from "../lib/viewport-gate";
import type { MenuPanelState } from "../components/menu/menu.types";
import type { CategoryDraftFields, ProductDraftFields } from "../components/menu/menu-draft-fields";

type Snapshot = {
  panel: MenuPanelState;
  product?: ProductDraftFields;
  category?: CategoryDraftFields;
};

/** A single in-memory draft, owned above the viewport gate. No storage or requests. */
function createMenuResizeDraft(allowed: () => boolean) {
  let snapshot: Snapshot | null = null;
  const read = () => {
    if (!allowed()) snapshot = null;
    return snapshot;
  };
  return {
    read,
    clear: () => { snapshot = null; },
    panel(panel: MenuPanelState) {
      snapshot = allowed() && panel.mode !== "detail" ? { panel } : null;
    },
    product(panel: MenuPanelState, fields: ProductDraftFields) {
      if (read()?.panel === panel) snapshot = { panel, product: fields };
    },
    category(panel: MenuPanelState, fields: CategoryDraftFields) {
      if (read()?.panel === panel) snapshot = { panel, category: fields };
    },
  };
}

export const MenuResizeDraftContext = createContext<ReturnType<typeof createMenuResizeDraft> | null>(null);

/** Hook must run before App's early returns; only the dashboard receives its context. */
export function useMenuResizeDraft(input: {
  user: AuthUser | null;
  token: string | null;
  initializing: boolean;
  sessionVersion: number;
  authorizationIdentity: number;
  authorized: boolean;
}) {
  const fingerprint = input.user ? authorizationFingerprint(input.user) : null;
  const scope = JSON.stringify([fingerprint, input.sessionVersion, input.authorizationIdentity]);
  const latest = useRef(input);
  latest.current = input;
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const store = useMemo(() => createMenuResizeDraft(() => {
    const auth = latest.current;
    const [phase, confirmed] = readAuthenticationTransition();
    return latestScope.current === scope && Boolean(auth.token && auth.user) &&
      !auth.initializing && auth.authorized && phase === 0 &&
      (confirmed === undefined || confirmed === fingerprint) &&
      typeof window !== "undefined" && window.location.pathname === "/app/menu";
  }), [scope, fingerprint]);

  // Clear synchronously when authority/route changes, even when the shell is unmounted.
  // Desktop navigation intentionally does not rerender App, so it needs a listener.
  useEffect(() => {
    const validate = () => { store.read(); };
    window.addEventListener(DASHBOARD_NAVIGATION_EVENT, validate);
    window.addEventListener("popstate", validate);
    const offAuth = onAuthenticationTransition(validate);
    const offInvalidation = onAuthorizationInvalidated(store.clear);
    return () => {
      store.clear();
      window.removeEventListener(DASHBOARD_NAVIGATION_EVENT, validate);
      window.removeEventListener("popstate", validate);
      offAuth();
      offInvalidation();
    };
  }, [store]);
  // Revocation also clears while already behind the phone gate.
  if (!input.authorized || !input.token || input.initializing) store.clear();
  return store;
}
