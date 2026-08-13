const AUTHORIZATION_INVALIDATED_EVENT =
  "restaurant-os:authorization-invalidated";

export function emitAuthorizationInvalidated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(AUTHORIZATION_INVALIDATED_EVENT));
}

export function onAuthorizationInvalidated(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(AUTHORIZATION_INVALIDATED_EVENT, listener);
  return () =>
    window.removeEventListener(AUTHORIZATION_INVALIDATED_EVENT, listener);
}
