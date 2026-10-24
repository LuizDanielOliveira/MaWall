import { useLayoutEffect, useRef } from "react";
import {
  WORKSPACE_NAVIGATION_REQUEST,
  type WorkspaceNavigationRequest,
} from "./workspace-navigation";
import {
  retainWorkspaceHistory,
  WORKSPACE_HISTORY_WRITE,
} from "./workspace-history";

/** Keep entry positions available before an editor opens. */
export function useWorkspaceHistoryTracking() {
  useLayoutEffect(() => retainWorkspaceHistory(window).release, []);
}

/** Sidebar, browser history and reload use the same workspace discard decision. */
export function useWorkspaceNavigationGuard(
  shouldGuard: () => boolean,
  request: (proceed: () => void) => void,
) {
  const latest = useRef({ shouldGuard, request });
  latest.current = { shouldGuard, request };
  useLayoutEffect(() => {
    const tracking = retainWorkspaceHistory(window);
    let current = {
      url: window.location.href,
      index: tracking.entry(window.history.state),
    };
    let restoring: {
      index: number;
      destination: number;
      revision: number;
    } | null = null;
    let authorized: number | null = null;
    let revision = 0;
    const written = () => {
      current = {
        url: window.location.href,
        index: tracking.entry(window.history.state),
      };
      restoring = null;
      authorized = null;
      revision++;
    };
    const navigate = (event: Event) => {
      if (!latest.current.shouldGuard() || event.defaultPrevented) return;
      event.preventDefault();
      latest.current.request(
        (event as WorkspaceNavigationRequest).detail.proceed,
      );
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (!latest.current.shouldGuard()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const history = (event: PopStateEvent) => {
      const destination = {
        url: window.location.href,
        index: tracking.entry(window.history.state),
      };
      if (restoring && destination.index === restoring.index) {
        event.stopImmediatePropagation();
        const pending = restoring;
        restoring = null;
        latest.current.request(() => {
          if (pending.revision !== revision) return;
          const from = tracking.entry(window.history.state);
          if (from === null) return;
          authorized = pending.destination;
          window.history.go(pending.destination - from);
        });
        return;
      }
      if (destination.index !== null && destination.index === authorized) {
        authorized = null;
        current = destination;
        return;
      }
      if (
        !latest.current.shouldGuard() ||
        destination.url === current.url ||
        destination.index === null ||
        current.index === null ||
        destination.index === current.index
      ) {
        current = destination;
        restoring = null;
        revision++;
        return;
      }
      event.stopImmediatePropagation();
      restoring = {
        index: current.index,
        destination: destination.index,
        revision: ++revision,
      };
      window.history.go(current.index - destination.index);
    };
    window.addEventListener(WORKSPACE_NAVIGATION_REQUEST, navigate);
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", history, true);
    window.addEventListener(WORKSPACE_HISTORY_WRITE, written);
    return () => {
      window.removeEventListener(WORKSPACE_NAVIGATION_REQUEST, navigate);
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", history, true);
      window.removeEventListener(WORKSPACE_HISTORY_WRITE, written);
      tracking.release();
    };
  }, []);
}
