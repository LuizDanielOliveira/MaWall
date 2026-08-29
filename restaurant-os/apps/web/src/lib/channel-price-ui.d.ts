import type { ChannelPriceRow } from "./api";

export type ChannelPriceErrorKey =
  | "CHANNEL_PRICE_NOT_SET"
  | "CHANNEL_PRICE_ALREADY_CLEARED"
  | "INTEGRATION_CONNECTION_TERMINAL"
  | "unknown";

export type ChannelPriceFilter = "all" | "house" | "channel";

export const CHANNEL_PRICE_ERROR_CODES: readonly string[];

export function channelPriceErrorKey(error: unknown): ChannelPriceErrorKey;

export function canDecideChannelPrice(status: string): boolean;

export function canClearChannelPrice(
  row: Pick<ChannelPriceRow, "channelPriceCents"> | null | undefined,
): boolean;

export function isChannelPriceDirty(
  row: Pick<ChannelPriceRow, "channelPriceCents"> | null | undefined,
  draftCents: number | null | undefined,
): boolean;

export function channelPriceNeedsAttention(
  row: Pick<ChannelPriceRow, "priceSource"> | null | undefined,
): boolean;

export function isChannelPriceRowSellable(
  row: Pick<ChannelPriceRow, "isActive" | "isAvailable"> | null | undefined,
): boolean;

export function channelPriceRows(
  products: readonly ChannelPriceRow[] | undefined,
  options?: { search?: string; filter?: ChannelPriceFilter },
): ChannelPriceRow[];

export function countUsingHousePrice(
  products: readonly Pick<ChannelPriceRow, "priceSource">[] | undefined,
): number;
