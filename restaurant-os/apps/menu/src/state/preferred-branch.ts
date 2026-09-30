import type { MemoryStore } from './customer.ts';
export type PreferredBranch = { slug: string; label: string };
const memory = new Map<string, { branch: PreferredBranch; expiresAt: number }>();
const ttl = 30 * 24 * 60 * 60 * 1000;
function key(scope: string) { return `shop:branch-preference:v1:${scope}`; }
function storage(): MemoryStore | undefined { try { return localStorage; } catch { return undefined; } }
function valid(value: unknown): value is PreferredBranch {
  if (!value || typeof value !== 'object') return false;
  const branch = value as Partial<PreferredBranch>;
  return typeof branch.slug === 'string' && /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(branch.slug)
    && typeof branch.label === 'string' && branch.label.trim().length > 0 && branch.label.length <= 80;
}
/** A preference never changes the branch identified by the public URL. */
export function readPreferredBranch(scope: string, store: MemoryStore | undefined = storage(), now = Date.now()): PreferredBranch | null {
  try {
    const raw = store?.getItem(key(scope));
    if (raw) {
      const saved: unknown = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        const envelope = saved as { branch?: unknown; expiresAt?: unknown };
        if (valid(envelope.branch) && typeof envelope.expiresAt === 'number' && envelope.expiresAt > now && envelope.expiresAt <= now + ttl) return envelope.branch;
      }
      store?.removeItem(key(scope));
    }
  } catch { /* preference must not block ordering */ }
  const cached = memory.get(scope);
  if (cached && cached.expiresAt > now) return cached.branch;
  memory.delete(scope);
  return null;
}
export function writePreferredBranch(scope: string, branch: PreferredBranch, remembered: boolean, store: MemoryStore | undefined = storage(), now = Date.now()): boolean {
  if (!valid(branch)) return false;
  const saved = { branch: { slug: branch.slug, label: branch.label.trim() }, expiresAt: now + ttl };
  memory.set(scope, saved);
  try {
    if (remembered) store?.setItem(key(scope), JSON.stringify(saved));
    else store?.removeItem(key(scope));
  } catch { /* this tab retains the preference when storage is unavailable */ }
  return true;
}
export function forgetPreferredBranch(scope: string, store: MemoryStore | undefined = storage()): void {
  memory.delete(scope);
  try { store?.removeItem(key(scope)); } catch { /* storage unavailable */ }
}
