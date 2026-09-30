/** D28: QR secret in a four-hour tab capsule, never in the durable order journal. */
const TTL = 4 * 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{32,256}$/;
type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function tableStorageKey(slug: string): string { return `shop:table:v1:${slug}`; }
export function readTableToken(slug: string, storage: TabStorage, now = Date.now()): string | null {
  const key = tableStorageKey(slug);
  try {
    const value = JSON.parse(storage.getItem(key) ?? "null") as unknown;
    if (value && typeof value === "object") {
      const data = value as Record<string, unknown>;
      if (data.storeSlug === slug && typeof data.token === "string" && TOKEN.test(data.token) &&
          typeof data.expiresAt === "number" && data.expiresAt > now && data.expiresAt <= now + TTL)
        return data.token;
    }
    storage.removeItem(key);
  } catch { try { storage.removeItem(key); } catch { /* private mode */ } }
  return null;
}
export function captureTableToken(slug: string, location: Pick<Location, "hash" | "pathname" | "search">,
  history: Pick<History, "replaceState" | "state">, storage: TabStorage, now = Date.now()): string | null {
  if (!location.hash.startsWith("#mesa=")) return readTableToken(slug, storage, now);
  const token = location.hash.slice(6);
  // Remove even malformed QR fragments before any analytics or back link can see them.
  history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  if (!TOKEN.test(token)) { try { storage.removeItem(tableStorageKey(slug)); } catch { /* private mode */ } return null; }
  try { storage.setItem(tableStorageKey(slug), JSON.stringify({ storeSlug: slug, token, expiresAt: now + TTL })); } catch { /* Still valid in memory in this tab. */ }
  return token;
}
