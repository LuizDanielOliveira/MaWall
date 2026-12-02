import type {
  ChannelsReport,
  OperationalAlert,
  OrderOrigin,
  OrdersSummary,
} from "./api";

export type OwnerRegion = { locale: string; currency: string; timeZone: string };

export type OwnerChannelKey = "ifood" | "link" | "ninetynine" | "house" | "counter" | "dining";

export const OWNER_CHANNEL_ROWS: readonly { key: OwnerChannelKey; origin: OrderOrigin }[];
export const OWNER_CHANNEL_SPLIT_ROWS: readonly { key: OwnerChannelKey; origin: OrderOrigin }[];
export const OWNER_MAIN_STORE_ID: "none";

export function branchDateKey(instant: Date | number, timeZone: string): string;
export function branchClock(instant: Date | number, region: Pick<OwnerRegion, "locale" | "timeZone">): string;

export type OwnerMoneyParts = { currency: string; integer: string; fraction: string; text: string };
export function splitMoney(cents: number, region: Pick<OwnerRegion, "locale" | "currency">): OwnerMoneyParts;
export function formatMoney(cents: number, region: Pick<OwnerRegion, "locale" | "currency">): string;
export function formatCount(value: number, locale: string): string;

export function sharesOf(values: readonly number[]): number[];
export function barPercents(values: readonly number[]): number[];
export function pluralSuffix(count: number): "One" | "Many";

export type OwnerQueryView = {
  state: "ready" | "updating" | "error" | "loading";
  /** Ha dado para desenhar (proprio, ou o anterior esmaecido em `updating`). */
  show: boolean;
  /** O dado na tela e de OUTRA chave: esmaecer, sem "ao vivo" e sem hora. */
  stale: boolean;
  /** O ponto "ao vivo" pode acender. */
  live: boolean;
  /** "Tentar de novo" no lugar do dado. */
  retry: boolean;
};
export function queryView(
  query: { data?: unknown; isPlaceholderData?: boolean; isError?: boolean } | null | undefined,
): OwnerQueryView;

export type OwnerTodayCell ="orders" | "ticket" | "live";
export function todayLayout(can: { sales?: boolean; liveOrders?: boolean; alerts?: boolean } | null | undefined): {
  hero: boolean;
  need: boolean;
  cells: OwnerTodayCell[];
  hot: boolean;
  where: boolean;
};

export function averageTicketCents(report: Pick<ChannelsReport, "totals"> | null | undefined): number | null;
export function activeOrdersCount(summary: Partial<OrdersSummary> | null | undefined): number;

export function alertBrandId(alert: Pick<OperationalAlert, "metadata"> | null | undefined): string | null;

export type OwnerUrgentAlert = {
  alert: OperationalAlert;
  others: number;
  critical: boolean;
  wholeHouse: boolean;
  /** Verdadeiro quando o destaque ja tem alguem cuidando (todos os abertos tem). */
  cared: boolean;
};
export function pickUrgentAlert(
  alerts: readonly OperationalAlert[] | null | undefined,
  lensBrandId: string | null,
): OwnerUrgentAlert | null;

export function alertIcon(module: string | null | undefined): "clock" | "table" | "cash" | "box" | "plug" | "alert";
export function alertTone(severity: string | null | undefined): "crit" | "warn" | "info";

export type OwnerNeedCopy =
  | { state: "clear"; titleKey: string; subKey: string; params: Record<string, never> }
  | { state: "alert" | "critical"; title: string; subKey: string; params: { count: number } };
export function needCopy(pick: OwnerUrgentAlert | null): OwnerNeedCopy;

export type OwnerChannelRow = {
  key: OwnerChannelKey;
  origin: OrderOrigin;
  revenueCents: number;
  orders: number;
  share: number;
  bar: number;
  empty: boolean;
};
export function channelSplitAvailable(
  report: Pick<ChannelsReport, "channels"> | null | undefined,
  serverKnown?: boolean,
): boolean;
export function channelRows(
  report: Pick<ChannelsReport, "channels"> | null | undefined,
  options?: { split?: boolean },
): OwnerChannelRow[];

export type OwnerBrandRow = {
  id: string;
  /** `null` na loja principal: a tela usa o texto do catalogo. */
  name: string | null;
  logoUrl: string | null;
  main: boolean;
  totalCents: number;
  orders: number;
  share: number;
  bar: number;
  empty: boolean;
};
export function brandRows(
  report: Pick<ChannelsReport, "byBrand" | "withoutBrand"> | null | undefined,
  brands: readonly { id: string; name: string; logoUrl?: string | null; isActive?: boolean }[] | null | undefined,
): OwnerBrandRow[];
export function showBrandSplit(lensBrandId: string | null, rows: readonly unknown[] | null | undefined): boolean;

export type OwnerProductsReport = {
  products: readonly {
    productId: string;
    name: string;
    quantitySold: number;
    revenueCents: number;
  }[];
};
export type OwnerTopProduct = { productId: string; name: string; quantity: number; imageUrl: string | null };
export function topProducts(
  report: OwnerProductsReport | null | undefined,
  products: readonly { id: string; imageUrl?: string | null }[] | null | undefined,
  limit?: number,
): OwnerTopProduct[];

export function openTablesPending(
  channelsReport: { channels?: readonly { itemsSold?: number }[] } | null | undefined,
  productsReport: OwnerProductsReport | null | undefined,
): boolean;

export function monogram(name: string | null | undefined): string;
