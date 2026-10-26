export const MARKETING_OBJECTIVES = [
  'product',
  'quiet_hours',
  'launch',
  'combo',
  'return',
  'promotion',
] as const;
export const MARKETING_CHANNELS = [
  'instagram_feed',
  'instagram_story',
  'whatsapp_status',
  'whatsapp_message',
] as const;
export const MARKETING_TONES = ['friendly', 'direct', 'playful'] as const;
export type MarketingObjective = (typeof MARKETING_OBJECTIVES)[number];
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];
export type MarketingTone = (typeof MARKETING_TONES)[number];

export type MarketingProduct = {
  id: string;
  categoryId: string | null;
  type: 'SIMPLE' | 'COMBO' | 'SERVICE';
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  priceFromCents: number;
  priceLabel: string;
  available: boolean;
  hasModifiers: boolean;
};

export type MarketingStore = {
  name: string;
  slug: string | null;
  publicUrl: string | null;
  logoUrl: string | null;
  orderingEnabled: boolean;
  currency: string;
  locale: string;
  timeZone: string;
};

export type MarketingCoupon = {
  id: string;
  code: string;
  type: 'PERCENT' | 'FIXED' | 'FREE_SHIPPING';
  headline: string | null;
  terms: string;
  startsAt: string | null;
  endsAt: string | null;
  remainingUses: number | null;
};

export type MarketingContext = {
  store: MarketingStore;
  categories: { id: string; name: string }[];
  products: MarketingProduct[];
  coupons: MarketingCoupon[];
  ai: { available: boolean; reasonCode?: string };
  limitations: string[];
};

export type MarketingKit = {
  headline: string;
  caption: string;
  shortText: string;
  callToAction: string;
  artBrief: string;
  source: 'deterministic' | 'ai';
};

export type MarketingPlan = {
  title: string;
  objective: MarketingObjective;
  productId: string;
  couponId: string | null;
  channel: MarketingChannel;
  tone: MarketingTone;
  startsAt: Date | null;
  endsAt: Date | null;
  quantityLimit: number | null;
  brief: string;
};

export type MarketingCampaignView = Omit<
  MarketingPlan,
  'startsAt' | 'endsAt'
> & {
  id: string;
  version: number;
  approvedAt: string | null;
  status: 'DRAFT' | 'READY' | 'ARCHIVED';
  startsAt: string | null;
  endsAt: string | null;
  product: MarketingProduct;
  coupon: MarketingCoupon | null;
  readyForUse: boolean;
  shareUrl: string | null;
  kit: MarketingKit;
  warnings: string[];
  createdAt: string;
  updatedAt: string;
};
