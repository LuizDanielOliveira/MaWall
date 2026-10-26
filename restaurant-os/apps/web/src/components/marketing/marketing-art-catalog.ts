import type { MarketingObjective } from "./marketing-api";

export const MARKETING_ART_FAMILIES = ["editorial", "photo-led", "graphic", "typographic"] as const;
export type MarketingArtFamily = (typeof MARKETING_ART_FAMILIES)[number];
export const MARKETING_ART_PALETTES = [
  { id: "signature" }, { id: "spotlight" }, { id: "poster" },
  { id: "citrus" }, { id: "slate" }, { id: "berry" },
] as const;
export type MarketingPalette = (typeof MARKETING_ART_PALETTES)[number]["id"];
export type MarketingStyle = "signature" | "spotlight" | "poster" | "gazette" | "postcard" | "arch" |
  "diptych" | "roundel" | "ticket" | "placard" | "magazine" | "diagonal" | "checker" |
  "type-stack" | "offset" | "window" | "manifesto" | "menu-board" | "ribbons" | "mosaic" |
  "waves" | "hero-poster" | "price-signal" | "seal" | "cinema" | "instant" | "swiss-grid" |
  "layered-paper" | "contrast-duo" | "orbit" | "ledger" | "aperture" | "panorama" |
  "corner-fold" | "steps" | "gallery";
export type MarketingArtOptions = {
  palette?: MarketingPalette;
  showQr?: boolean;
  /** Object-position percentages, independently clamped to 0..100; omitted axes use 50. */
  photoFocus?: { x: number; y: number };
};
export type MarketingArtStyle = {
  id: MarketingStyle; family: MarketingArtFamily; photo: "preferred" | "optional";
  recommendedFor: readonly MarketingObjective[]; defaultPalette: MarketingPalette;
  frame: "open" | "bordered" | "cutout" | "full-bleed";
  titleSpace: "generous" | "balanced" | "compact";
};

/** These are compositions, not colour variants. All retain a deliberate text-only treatment. */
export const MARKETING_ART_STYLES: readonly MarketingArtStyle[] = [
  { id: "signature", family: "editorial", photo: "optional", recommendedFor: ["product", "launch"], defaultPalette: "signature", frame: "open", titleSpace: "generous" },
  { id: "spotlight", family: "photo-led", photo: "preferred", recommendedFor: ["product", "combo"], defaultPalette: "spotlight", frame: "full-bleed", titleSpace: "balanced" },
  { id: "poster", family: "typographic", photo: "optional", recommendedFor: ["promotion", "quiet_hours"], defaultPalette: "poster", frame: "open", titleSpace: "generous" },
  { id: "gazette", family: "editorial", photo: "optional", recommendedFor: ["launch", "return"], defaultPalette: "signature", frame: "open", titleSpace: "generous" },
  { id: "postcard", family: "editorial", photo: "preferred", recommendedFor: ["return", "product"], defaultPalette: "slate", frame: "bordered", titleSpace: "balanced" },
  { id: "arch", family: "photo-led", photo: "preferred", recommendedFor: ["product", "launch"], defaultPalette: "berry", frame: "cutout", titleSpace: "balanced" },
  { id: "diptych", family: "photo-led", photo: "preferred", recommendedFor: ["combo", "product"], defaultPalette: "signature", frame: "open", titleSpace: "compact" },
  { id: "roundel", family: "photo-led", photo: "preferred", recommendedFor: ["product", "combo"], defaultPalette: "citrus", frame: "cutout", titleSpace: "balanced" },
  { id: "ticket", family: "graphic", photo: "optional", recommendedFor: ["promotion", "quiet_hours"], defaultPalette: "signature", frame: "cutout", titleSpace: "balanced" },
  { id: "placard", family: "photo-led", photo: "preferred", recommendedFor: ["launch", "product"], defaultPalette: "spotlight", frame: "full-bleed", titleSpace: "balanced" },
  { id: "magazine", family: "editorial", photo: "preferred", recommendedFor: ["launch", "product"], defaultPalette: "poster", frame: "open", titleSpace: "balanced" },
  { id: "diagonal", family: "graphic", photo: "optional", recommendedFor: ["launch", "quiet_hours"], defaultPalette: "citrus", frame: "cutout", titleSpace: "compact" },
  { id: "checker", family: "graphic", photo: "optional", recommendedFor: ["combo", "quiet_hours"], defaultPalette: "poster", frame: "open", titleSpace: "balanced" },
  { id: "type-stack", family: "typographic", photo: "optional", recommendedFor: ["promotion", "launch"], defaultPalette: "spotlight", frame: "open", titleSpace: "generous" },
  { id: "offset", family: "graphic", photo: "preferred", recommendedFor: ["return", "product"], defaultPalette: "berry", frame: "bordered", titleSpace: "balanced" },
  { id: "window", family: "photo-led", photo: "preferred", recommendedFor: ["product", "combo"], defaultPalette: "slate", frame: "bordered", titleSpace: "balanced" },
  { id: "manifesto", family: "typographic", photo: "optional", recommendedFor: ["return", "quiet_hours"], defaultPalette: "citrus", frame: "open", titleSpace: "generous" },
  { id: "menu-board", family: "editorial", photo: "optional", recommendedFor: ["combo", "promotion"], defaultPalette: "spotlight", frame: "bordered", titleSpace: "balanced" },
  { id: "ribbons", family: "graphic", photo: "optional", recommendedFor: ["quiet_hours", "promotion"], defaultPalette: "poster", frame: "open", titleSpace: "generous" },
  { id: "mosaic", family: "photo-led", photo: "preferred", recommendedFor: ["combo", "product"], defaultPalette: "slate", frame: "bordered", titleSpace: "balanced" },
  { id: "waves", family: "graphic", photo: "optional", recommendedFor: ["launch", "return"], defaultPalette: "berry", frame: "cutout", titleSpace: "balanced" },
  { id: "hero-poster", family: "photo-led", photo: "preferred", recommendedFor: ["product", "launch"], defaultPalette: "spotlight", frame: "full-bleed", titleSpace: "generous" },
  { id: "price-signal", family: "typographic", photo: "optional", recommendedFor: ["promotion", "combo"], defaultPalette: "citrus", frame: "open", titleSpace: "balanced" },
  { id: "seal", family: "graphic", photo: "optional", recommendedFor: ["promotion", "quiet_hours"], defaultPalette: "signature", frame: "cutout", titleSpace: "balanced" },
  { id: "cinema", family: "photo-led", photo: "preferred", recommendedFor: ["launch", "combo"], defaultPalette: "spotlight", frame: "full-bleed", titleSpace: "generous" },
  { id: "instant", family: "editorial", photo: "preferred", recommendedFor: ["return", "product"], defaultPalette: "signature", frame: "bordered", titleSpace: "balanced" },
  { id: "swiss-grid", family: "editorial", photo: "optional", recommendedFor: ["launch", "combo"], defaultPalette: "poster", frame: "open", titleSpace: "generous" },
  { id: "layered-paper", family: "graphic", photo: "optional", recommendedFor: ["return", "launch"], defaultPalette: "berry", frame: "bordered", titleSpace: "balanced" },
  { id: "contrast-duo", family: "typographic", photo: "optional", recommendedFor: ["quiet_hours", "promotion"], defaultPalette: "slate", frame: "open", titleSpace: "generous" },
  { id: "orbit", family: "photo-led", photo: "preferred", recommendedFor: ["product", "return"], defaultPalette: "citrus", frame: "cutout", titleSpace: "balanced" },
  { id: "ledger", family: "editorial", photo: "optional", recommendedFor: ["combo", "promotion"], defaultPalette: "signature", frame: "open", titleSpace: "generous" },
  { id: "aperture", family: "photo-led", photo: "preferred", recommendedFor: ["launch", "product"], defaultPalette: "slate", frame: "cutout", titleSpace: "balanced" },
  { id: "panorama", family: "photo-led", photo: "preferred", recommendedFor: ["combo", "product"], defaultPalette: "poster", frame: "full-bleed", titleSpace: "generous" },
  { id: "corner-fold", family: "graphic", photo: "optional", recommendedFor: ["return", "launch"], defaultPalette: "citrus", frame: "bordered", titleSpace: "balanced" },
  { id: "steps", family: "graphic", photo: "optional", recommendedFor: ["quiet_hours", "combo"], defaultPalette: "berry", frame: "open", titleSpace: "balanced" },
  { id: "gallery", family: "editorial", photo: "preferred", recommendedFor: ["product", "return"], defaultPalette: "signature", frame: "bordered", titleSpace: "generous" },
];
