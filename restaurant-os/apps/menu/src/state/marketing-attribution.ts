export const CAMPAIGN_TOUCH_TTL_MS = 86_400_000;
const TOKEN = /^[a-f0-9]{48}$/;
export type CampaignTouch = { token: string; seenAt: number };
export type CampaignStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** No customer ID or receipt is stored: only the public campaign and its age. */
export function campaignTouch(
  slug: string,
  search: string,
  storage: CampaignStorage | null,
  now = Date.now(),
): CampaignTouch | null {
  if (!slug || slug.length > 120 || !Number.isFinite(now)) return null;
  const key = `mawall:campaign:${slug}`;
  const params = new URLSearchParams(search);
  let previous: CampaignTouch | null = null;
  try {
    const saved = /^([a-f0-9]{48}):(\d{1,16})$/.exec(storage?.getItem(key) ?? "");
    const seenAt = Number(saved?.[2]);
    if (saved && Number.isSafeInteger(seenAt) &&
        seenAt <= now && now - seenAt < CAMPAIGN_TOUCH_TTL_MS) {
      previous = { token: saved[1], seenAt };
    }
  } catch { /* Restricted storage never interferes with shopping. */ }
  if (params.has("mc")) {
    const tokens = params.getAll("mc");
    if (tokens.length !== 1 || !TOKEN.test(tokens[0])) {
      try { storage?.removeItem(key); } catch { /* Optional attribution. */ }
      return null;
    }
    const touch = previous?.token === tokens[0] ? previous : { token: tokens[0], seenAt: now };
    try { storage?.setItem(key, `${touch.token}:${touch.seenAt}`); } catch { /* Memory-only is sufficient. */ }
    return touch;
  }
  if (!previous) {
    try { storage?.removeItem(key); } catch { /* Optional attribution. */ }
  }
  return previous;
}

export function campaignReceiptBody(touch: CampaignTouch | null, receipt: string | null, now = Date.now()) {
  return touch && now >= touch.seenAt && now - touch.seenAt < CAMPAIGN_TOUCH_TTL_MS &&
    receipt && /^[A-Za-z0-9_-]{32,128}$/.test(receipt)
    ? { campaignToken: touch.token, trackingToken: receipt }
    : null;
}
