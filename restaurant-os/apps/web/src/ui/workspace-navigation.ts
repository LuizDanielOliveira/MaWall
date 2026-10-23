const requestEvent = "restaurant-os:workspace-navigation-request";

export type WorkspaceNavigationRequest = CustomEvent<{ proceed: () => void }>;

/** Ask the mounted workspace before changing the URL or unmounting its draft. */
export function requestWorkspaceNavigation(proceed: () => void) {
  const event = new window.CustomEvent(requestEvent, {
    cancelable: true,
    detail: { proceed },
  });
  if (window.dispatchEvent(event)) proceed();
}

export const WORKSPACE_NAVIGATION_REQUEST = requestEvent;
