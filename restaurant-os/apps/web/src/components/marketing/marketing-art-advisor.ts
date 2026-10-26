import type { MarketingObjective } from "./marketing-api";
import type { MarketingFormat } from "./marketing-export";
import { MARKETING_ART_STYLES, type MarketingArtStyle, type MarketingStyle } from "./marketing-art-catalog";

export type MarketingArtAdviceInput = {
  objective: MarketingObjective; hasPhoto: boolean; headline: string; conditions: string; format: MarketingFormat;
};
export type MarketingArtAdviceReason = "objective" | "photo" | "typography" | "long-title" | "flexible" | "wide" | "price" | "editorial" | "graphic";
export type MarketingArtAdviceNote = "no-photo" | "long-conditions" | "long-title";

// Editorial choices derived from the actual layouts, not performance predictions.
// Each slot answers a different creative brief: the dish, the price, the message.
type Direction = "dish" | "price" | "message";
const PRICE_LED: readonly MarketingStyle[] = ["price-signal", "seal", "checker", "type-stack"];
const WIDE_SPLIT: readonly MarketingStyle[] = ["panorama", "diptych", "postcard", "arch", "instant", "aperture", "steps"];
const FORMAT_CHOICES: Record<MarketingFormat, Record<Direction, readonly MarketingStyle[]>> = {
  story: {
    dish: ["spotlight", "arch", "hero-poster", "placard", "orbit", "window"],
    price: ["price-signal", "type-stack", "seal", "checker"],
    message: ["gazette", "signature", "manifesto", "postcard", "ribbons", "layered-paper"],
  },
  portrait: {
    dish: ["gallery", "mosaic", "arch", "hero-poster", "instant", "orbit"],
    price: ["price-signal", "type-stack", "seal", "checker"],
    message: ["signature", "gazette", "ribbons", "manifesto", "swiss-grid", "waves", "corner-fold"],
  },
  feed: {
    dish: ["arch", "roundel", "gallery", "mosaic", "postcard", "aperture"],
    price: ["type-stack", "price-signal", "checker", "seal"],
    message: ["ledger", "signature", "ribbons", "contrast-duo", "steps", "magazine"],
  },
  banner: {
    dish: ["postcard", "gallery", "arch", "diptych", "mosaic", "instant"],
    price: ["price-signal", "type-stack", "seal", "checker"],
    message: ["manifesto", "gazette", "swiss-grid", "ribbons", "contrast-duo", "layered-paper"],
  },
};
const NO_PHOTO_GRAPHICS: readonly MarketingStyle[] = ["ribbons", "waves", "checker", "corner-fold", "steps", "seal"];

function suitsDirection(style: MarketingArtStyle, direction: Direction, hasPhoto: boolean) {
  if (direction === "dish") return hasPhoto ? style.photo === "preferred" : style.family === "graphic";
  if (direction === "price") return PRICE_LED.includes(style.id);
  return !PRICE_LED.includes(style.id) && style.family !== "photo-led" &&
    (style.family === "editorial" || style.family === "typographic" || style.titleSpace === "generous");
}

/** Local editorial heuristics, not AI or a prediction of sales, fit or engagement. */
export function marketingArtAdvice(input: MarketingArtAdviceInput, limit = 3): {
  suggestions: { style: MarketingStyle; reason: MarketingArtAdviceReason }[];
  notes: MarketingArtAdviceNote[];
  recommendedFormat: MarketingFormat | null;
} {
  const longTitle = Array.from(input.headline.trim()).length > 56;
  const longConditions = Array.from(input.conditions.trim()).length > 220;
  const count = Number.isFinite(limit) ? Math.max(1, Math.min(6, Math.floor(limit))) : 3;
  const directions: Direction[] = input.objective === "promotion" || input.objective === "quiet_hours"
    ? ["price", "dish", "message"] : input.objective === "launch" || input.objective === "return"
      ? ["message", "dish", "price"] : ["dish", "price", "message"];
  const candidates = MARKETING_ART_STYLES.filter(style =>
    (input.hasPhoto || style.photo === "optional") && (!longTitle || style.titleSpace !== "compact")
  ).map((style, index) => {
    const objective = style.recommendedFor.includes(input.objective);
    const titleSpace = style.titleSpace ?? "balanced";
    let score = objective ? 12 : 0;
    score += input.hasPhoto ? style.photo === "preferred" ? 6 : 1 : style.photo === "optional" ? 10 : -4;
    if (longTitle) score += titleSpace === "generous" ? 10 : titleSpace === "compact" ? -12 : 0;
    const reason: MarketingArtAdviceReason = !input.hasPhoto && style.photo === "optional" ? "typography"
      : longTitle && titleSpace === "generous" ? "long-title"
        : PRICE_LED.includes(style.id) ? "price"
          : input.format === "banner" && WIDE_SPLIT.includes(style.id) ? "wide"
            : style.family === "editorial" ? "editorial"
              : style.family === "graphic" ? "graphic"
                : input.hasPhoto && style.photo === "preferred" ? "photo" : objective ? "objective" : "flexible";
    return { style, index, score, reason };
  });
  const suggestions: { style: MarketingStyle; reason: MarketingArtAdviceReason }[] = [];
  const families = new Map<string, number>();
  const frames = new Map<string, number>();
  while (candidates.length && suggestions.length < count) {
    const direction = directions[suggestions.length % directions.length];
    const directed = candidates.filter(candidate => suitsDirection(candidate.style, direction, input.hasPhoto));
    // Choose within separate creative directions, then prefer different visual
    // families and frames. A row of three almost identical photos is not curation.
    const pool = directed.length ? directed : candidates;
    const ordered = direction === "dish" && !input.hasPhoto ? NO_PHOTO_GRAPHICS : FORMAT_CHOICES[input.format][direction];
    const score = (candidate: typeof candidates[number]) => {
      const rank = ordered.indexOf(candidate.style.id);
      return candidate.score + (rank < 0 ? 0 : 12 - rank)
        - (families.get(candidate.style.family) ?? 0) * 14 - (frames.get(candidate.style.frame) ?? 0) * 4;
    };
    pool.sort((left, right) => score(right) - score(left) || left.index - right.index);
    const candidate = pool[0];
    candidates.splice(candidates.indexOf(candidate), 1);
    suggestions.push({ style: candidate.style.id, reason: candidate.reason });
    families.set(candidate.style.family, (families.get(candidate.style.family) ?? 0) + 1);
    frames.set(candidate.style.frame, (frames.get(candidate.style.frame) ?? 0) + 1);
  }
  const notes: MarketingArtAdviceNote[] = [];
  if (!input.hasPhoto) notes.push("no-photo");
  if (longTitle) notes.push("long-title");
  if (longConditions) notes.push("long-conditions");
  return { suggestions, notes, recommendedFormat: longConditions && input.format !== "story" ? "story" : null };
}
