import { publicRequest } from "./api.ts";
import { campaignReceiptBody, campaignTouch } from "./state/marketing-attribution.ts";

/** Separate from the frozen order/payment command; failures are intentionally soft. */
export async function recordMarketingReceipt(
  slug: string,
  visit: { search: string; at: number },
  receipt: string | null,
  supported: boolean,
  signal: AbortSignal,
): Promise<void> {
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { /* Storage can be disabled. */ }
  const touch = campaignTouch(slug, visit.search, storage, visit.at);
  const body = campaignReceiptBody(touch, receipt);
  if (!supported || !body || signal.aborted) return;
  try {
    await publicRequest<void>(`/s/${encodeURIComponent(slug)}/marketing-attribution`, {
      method: "POST", body: JSON.stringify(body), cache: "no-store",
    }, { retry: true, timeoutMs: 5_000, signal });
  } catch { /* A missing association must never turn a confirmed order into an error. */ }
}
