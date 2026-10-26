import { MARKETING_ART_STYLES, type MarketingStyle } from "./marketing-art-catalog";

const KEY = "ros:marketing:art-favorites:v1";
const known = new Set<string>(MARKETING_ART_STYLES.map(item => item.id));

/** Only generic catalog IDs are retained; no campaign, photo or business data. */
export function readMarketingArtFavorites(): MarketingStyle[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw || raw.length > 4096) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || value.length > MARKETING_ART_STYLES.length ||
      value.some(id => typeof id !== "string" || !known.has(id))) return [];
    return [...new Set(value)] as MarketingStyle[];
  } catch { return []; }
}

export function saveMarketingArtFavorites(ids: readonly MarketingStyle[]): boolean {
  const safe = [...new Set(ids.filter(id => known.has(id)))].slice(0, MARKETING_ART_STYLES.length);
  try { localStorage.setItem(KEY, JSON.stringify(safe)); return true; } catch { return false; }
}
