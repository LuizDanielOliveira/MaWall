import type { MarketingCampaign, MarketingContext, MarketingInput, MarketingObjective } from "./marketing-api";

export const MARKETING_OBJECTIVES: readonly MarketingObjective[] = ["product", "promotion", "quiet_hours", "launch", "combo", "return"];
export type MarketingForm = Omit<MarketingInput, "startsAt" | "endsAt" | "quantityLimit"> & {
  startsAt: string; endsAt: string; quantityLimit: string;
};
export function emptyMarketingForm(objective: MarketingObjective = "product"): MarketingForm {
  return { title: "", objective, productId: "", channel: "instagram_story", tone: "friendly",
    couponId: null, startsAt: "", endsAt: "", quantityLimit: "", brief: "" };
}

/** Interpret operator dates in the branch timezone, including devices elsewhere. */
export function marketingLocalDate(instant: string | null, timeZone: string): string {
  if (!instant) return "";
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const part = (name: string) => parts.find((value) => value.type === name)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/** Ambiguous or nonexistent daylight-saving times require an explicit correction. */
export function marketingInstant(value: string, timeZone: string): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error("dates");
  const wallTime = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString().slice(0, 16) !== value)
    throw new Error("dates");
  const matches = new Set<string>();
  for (let hour = -36; hour <= 36; hour += 6) {
    const sample = wallTime + hour * 3_600_000;
    const wallSample = Date.parse(`${marketingLocalDate(new Date(sample).toISOString(), timeZone)}:00Z`);
    const candidate = new Date(wallTime - (wallSample - sample)).toISOString();
    if (marketingLocalDate(candidate, timeZone) === value) matches.add(candidate);
  }
  if (matches.size !== 1) throw new Error("dates");
  return [...matches][0];
}

export function campaignForm(campaign: MarketingCampaign, timeZone: string): MarketingForm {
  return { title: campaign.title, objective: campaign.objective, productId: campaign.productId,
    channel: campaign.channel, tone: campaign.tone, couponId: campaign.couponId ?? campaign.coupon?.id ?? null,
    startsAt: marketingLocalDate(campaign.startsAt, timeZone), endsAt: marketingLocalDate(campaign.endsAt, timeZone),
    quantityLimit: campaign.quantityLimit === null ? "" : String(campaign.quantityLimit), brief: campaign.brief ?? "" };
}

export function marketingInput(form: MarketingForm, context: MarketingContext): MarketingInput {
  const product = context.products.find((item) => item.id === form.productId);
  if (!product?.available || (form.objective === "combo" && product.type !== "COMBO")) throw new Error("product");
  const startsAt = marketingInstant(form.startsAt, context.store.timeZone);
  const endsAt = marketingInstant(form.endsAt, context.store.timeZone);
  if (startsAt && endsAt && startsAt >= endsAt) throw new Error("dates");
  if (form.quantityLimit && (!/^[1-9]\d{0,4}$/.test(form.quantityLimit) || Number(form.quantityLimit) > 10_000)) throw new Error("quantity");
  if (form.couponId && !context.coupons.some((coupon) => coupon.id === form.couponId)) throw new Error("coupon");
  return { title: form.title.trim(), objective: form.objective, productId: form.productId,
    channel: form.channel, tone: form.tone, couponId: form.objective === "promotion" ? form.couponId : null,
    startsAt, endsAt, quantityLimit: form.quantityLimit ? Number(form.quantityLimit) : null, brief: form.brief.trim() };
}

/** Campaign URLs and photos are data, never markup or arbitrary protocols. */
export function marketingHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/** Only development builds may link to the local menu; image loading remains HTTPS-only. */
export function marketingPublicLink(value: string | null | undefined, development = false): string | null {
  const https = marketingHttpsUrl(value);
  if (https || !development || !value) return https;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && !url.username && !url.password &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

export function campaignExpired(campaign: MarketingCampaign, now = Date.now()): boolean {
  return Boolean(campaign.endsAt && Date.parse(campaign.endsAt) <= now);
}
