import { apiFetch } from "../../lib/api";

export type MarketingObjective = "product" | "quiet_hours" | "launch" | "combo" | "return" | "promotion";
export type MarketingChannel = "instagram_feed" | "instagram_story" | "whatsapp_status" | "whatsapp_message";
export type MarketingTone = "friendly" | "direct" | "playful";
export type MarketingProduct = {
  id: string; categoryId: string | null; name: string; description: string | null;
  imageUrl: string | null; priceCents: number; priceFromCents: number;
  priceLabel: string; available: boolean; hasModifiers: boolean;
  type: "SIMPLE" | "COMBO" | "SERVICE";
};
export type MarketingCoupon = {
  id: string; code: string; type: "PERCENT" | "FIXED" | "FREE_SHIPPING";
  headline: string | null; terms: string; startsAt: string | null; endsAt: string | null;
  remainingUses: number | null;
};
export type MarketingContext = {
  store: { name: string; slug: string | null; publicUrl: string | null; logoUrl: string | null;
    orderingEnabled: boolean; currency: string; locale: string; timeZone: string };
  categories: { id: string; name: string }[];
  products: MarketingProduct[]; coupons: MarketingCoupon[];
  ai: { available: boolean }; limitations: string[];
};
export type MarketingInput = {
  title: string; objective: MarketingObjective; productId: string;
  channel: MarketingChannel; tone: MarketingTone; couponId: string | null;
  startsAt: string | null; endsAt: string | null; quantityLimit: number | null; brief: string;
};
export type MarketingCampaign = MarketingInput & {
  id: string; version: number; status: "DRAFT" | "READY" | "ARCHIVED";
  readyForUse: boolean;
  product: MarketingProduct; coupon: MarketingCoupon | null; shareUrl: string | null;
  kit: { headline: string; caption: string; shortText: string; callToAction: string;
    artBrief: string; source: "deterministic" | "ai" };
  warnings: string[]; createdAt: string; updatedAt: string;
};
export type MarketingPage = { items: MarketingCampaign[]; nextCursor: string | null };
export type MarketingRefinement = { campaign: MarketingCampaign;
  ai: { status: "refined" | "unavailable"; reasonCode?: string; message: string } };
export type MarketingRequest = { signal: AbortSignal; idempotencyKey?: string };
export type MarketingResults = {
  attribution: "OBSERVATIONAL"; ordersCreated: number; ordersAccepted: number;
  ordersCancelled: number; ordersRejected: number; ordersExpired: number;
  associatedOrderValueCents: number; acceptedOrderValueCents: number;
  paidRevenueCents: null; incrementalRevenueCents: null; visits: null; conversionPercent: null;
  window: { startsAt: string; endsAt: string }; note: string;
};

const pathOf = (id: string) => `/marketing/campaigns/${encodeURIComponent(id)}`;
export const marketingApi = {
  context: (token: string, signal: AbortSignal) =>
    apiFetch<MarketingContext>("/marketing/context", { token, signal }),
  list: (token: string, signal: AbortSignal, cursor?: string) =>
    apiFetch<MarketingPage>("/marketing/campaigns", { token, signal, query: cursor ? { cursor } : undefined }),
  get: (token: string, id: string, signal: AbortSignal) =>
    apiFetch<MarketingCampaign>(pathOf(id), { token, signal }),
  save: (token: string, campaign: MarketingCampaign | null, input: MarketingInput, options: MarketingRequest) =>
    apiFetch<MarketingCampaign>(campaign ? pathOf(campaign.id) : "/marketing/campaigns", {
      token, method: campaign ? "PATCH" : "POST", ...options,
      body: campaign ? { ...input, version: campaign.version } : input,
    }),
  transition: (token: string, campaign: MarketingCampaign, action: "ready" | "archive", options: MarketingRequest) =>
    apiFetch<MarketingCampaign>(`${pathOf(campaign.id)}/${action}`, {
      token, method: "POST", body: { version: campaign.version }, ...options,
    }),
  refine: (token: string, campaign: MarketingCampaign, options: MarketingRequest) =>
    apiFetch<MarketingRefinement>(`${pathOf(campaign.id)}/refine`, {
      token, method: "POST", body: { version: campaign.version }, ...options,
    }),
  results: (token: string, id: string, signal: AbortSignal) =>
    apiFetch<MarketingResults>(`${pathOf(id)}/results`, { token, signal }),
};
