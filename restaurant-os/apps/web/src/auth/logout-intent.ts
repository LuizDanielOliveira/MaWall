/** Local intent only: this marker never claims that the server revoked a cookie. */
export const LOGOUT_INTENT_KEY = "restaurant-os:logout-intent:v1";
const EVENT = "restaurant-os:logout-intent";
export type LogoutIntent = {
  id: string;
  status: "pending" | "confirmed" | "unconfirmed";
  /** Shared localStorage succeeded; session-only fallback is not cross-tab durable. */
  durable: boolean;
};
let memory: LogoutIntent | null = null;
let localPublished = true;

function decode(raw: string | null): LogoutIntent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.id === "string" && value.id.length <= 100 &&
        ["pending", "confirmed", "unconfirmed"].includes(value.status)) {
      return { id: value.id, status: value.status, durable: true };
    }
  } catch { /* A corrupt marker must not silently restore an old cookie. */ }
  return { id: "invalid-marker", status: "unconfirmed", durable: true };
}

export function readLogoutIntent(): LogoutIntent | null {
  if (typeof window === "undefined") return null;
  // Read the shared marker synchronously as well: a login response can arrive
  // before another tab's queued `storage` event.
  if (localPublished || !memory) {
    try {
      const found = decode(window.localStorage.getItem(LOGOUT_INTENT_KEY));
      if (found) return (memory = found);
      if (memory && localPublished) {
        memory = null;
        try { window.sessionStorage.removeItem(LOGOUT_INTENT_KEY); } catch { /* Optional mirror. */ }
        return null;
      }
    } catch { /* Fall back to the session mirror and same-page memory. */ }
  }
  if (memory) return memory;
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    try {
      const found = decode(window[kind].getItem(LOGOUT_INTENT_KEY));
      if (found) {
        localPublished = kind === "localStorage";
        return (memory = { ...found, durable: localPublished });
      }
    } catch { /* The other storage or same-page memory may still work. */ }
  }
  return null;
}

function publish(intent: Omit<LogoutIntent, "durable">): LogoutIntent {
  let durable = false;
  localPublished = false;
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    try {
      window[kind].setItem(LOGOUT_INTENT_KEY, JSON.stringify(intent));
      if (kind === "localStorage") {
        localPublished = true;
        durable = true;
      }
    } catch { /* Keep the barrier in memory even if both stores are blocked. */ }
  }
  memory = { ...intent, durable };
  window.dispatchEvent(new window.Event(EVENT));
  return memory;
}

export function beginLogoutIntent(): LogoutIntent {
  return publish({ id: crypto.randomUUID(), status: "pending" });
}

export function settleLogoutIntent(id: string, confirmed: boolean): void {
  if (readLogoutIntent()?.id !== id) return;
  publish({ id, status: confirmed ? "confirmed" : "unconfirmed" });
}

/** Only a completed explicit login/MFA may remove the matching logout barrier. */
export function clearLogoutIntent(expectedId: string | null): boolean {
  if ((readLogoutIntent()?.id ?? null) !== expectedId) return false;
  memory = null;
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    try { window[kind].removeItem(LOGOUT_INTENT_KEY); } catch { /* Fail closed on a later reload. */ }
  }
  window.dispatchEvent(new window.Event(EVENT));
  return true;
}

export function onLogoutIntent(listener: (intent: LogoutIntent | null) => void): () => void {
  const current = () => listener(readLogoutIntent());
  const storage = (event: StorageEvent) => {
    if (event.key !== LOGOUT_INTENT_KEY && event.key !== null) return;
    // Refresh the tab's mirror before notifying it; removal after a deliberate
    // login elsewhere does not by itself authenticate this tab.
    try {
      memory = decode(window.localStorage.getItem(LOGOUT_INTENT_KEY));
      localPublished = true;
    } catch {
      memory = decode(event.newValue);
      localPublished = false;
    }
    try {
      if (memory) window.sessionStorage.setItem(LOGOUT_INTENT_KEY, JSON.stringify(memory));
      else window.sessionStorage.removeItem(LOGOUT_INTENT_KEY);
    } catch { /* The event still clears the currently displayed account. */ }
    current();
  };
  window.addEventListener(EVENT, current);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(EVENT, current);
    window.removeEventListener("storage", storage);
  };
}
