/** Recovery is an explicit user action. Never reload an active order or form
 * because a background preload failed. The normal SW lifecycle keeps the
 * current release available; this path also repairs tabs with the legacy SW. */
export const RECOVERY_PATH = "/api/app-recovery";
export type BundleRecoveryResult = "navigating" | "offline" | "unavailable" | "cancelled";

const MODULE_LOAD_FAILURE = [
  "dynamically imported module",
  "importing a module script failed",
  "failed to load module script",
  "expected a javascript module script",
  "error loading dynamically imported module",
  "failed to fetch dynamically imported module",
  "unable to preload css for",
];

export function isStaleBundleError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return MODULE_LOAD_FAILURE.some((needle) => message.toLowerCase().includes(needle));
}

/** A local route only: recovery must never become an open redirect or loop. */
export function recoveryDestination(value: string | null, origin: string): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\") || Array.from(value).some((char) => char.charCodeAt(0) < 32)) return "/";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || /^\/(?:api|realtime|socket\.io)(?:\/|$)/.test(url.pathname)) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

/** The bridge is served from the network even by legacy workers (their API
 * denylist already excludes it). Restore the route BEFORE mounting the router.
 * Cookies, storage, offline queues and push registrations are untouched. */
export function installStaleBundleRecovery(): void {
  if (typeof window === "undefined" || window.location.pathname !== RECOVERY_PATH) return;
  const url = new URL(window.location.href);
  const destination = recoveryDestination(url.searchParams.get("returnTo"), url.origin);
  window.history.replaceState(window.history.state, "", destination);
}

function isOffline(): boolean {
  return window.navigator.onLine === false;
}

/** No session-long retry budget: failed network checks remain retryable and a
 * later release can be recovered in the same tab. One click starts one request
 * sequence; nothing retries or reloads automatically. */
export async function recoverFromStaleBundle(signal?: AbortSignal): Promise<BundleRecoveryResult> {
  if (typeof window === "undefined") return "unavailable";
  if (signal?.aborted) return "cancelled";
  if (isOffline()) return "offline";
  const initialHref = window.location.href;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const options: RequestInit = { cache: "no-store", credentials: "omit", signal: controller.signal };
    const response = await fetch(RECOVERY_PATH, options);
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return "unavailable";
    const html = await response.text();
    // A misrouted API/SPA response must not create another broken navigation.
    const entry = html.match(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["']/i)?.[1];
    if (!entry || !/^\/assets\/[A-Za-z0-9_.-]+\.js$/.test(entry)) return "unavailable";
    const asset = await fetch(entry, { ...options, method: "HEAD" });
    if (!asset.ok || !/(?:javascript|ecmascript)/i.test(asset.headers.get("content-type") ?? "")) return "unavailable";
    // A slow check must not navigate after the user left this error screen.
    if (signal?.aborted || window.location.href !== initialHref) return "cancelled";
    const { pathname, search, hash, origin } = window.location;
    const destination = recoveryDestination(`${pathname}${search}${hash}`, origin);
    window.location.replace(`${RECOVERY_PATH}?returnTo=${encodeURIComponent(destination)}`);
    return "navigating";
  } catch {
    if (signal?.aborted) return "cancelled";
    return isOffline() ? "offline" : "unavailable";
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
