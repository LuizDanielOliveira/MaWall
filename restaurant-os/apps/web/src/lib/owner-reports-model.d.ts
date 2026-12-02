import type { ChannelsReport, PaymentsReport, ProductionReport } from "./api";

export type OwnerReportPeriod = "today" | "7d" | "30d";
export const OWNER_REPORT_PERIODS: readonly OwnerReportPeriod[];

export function normalizePeriod(value: unknown): OwnerReportPeriod;
export function shiftDay(day: string, delta: number): string | null;
export function periodRange(today: string, period: OwnerReportPeriod): { from: string; to: string } | null;
export function localHour(iso: string | null | undefined, timeZone?: string): number | null;
export function localDayParts(
  iso: string | null | undefined,
  timeZone: string | undefined,
  locale: string,
): { weekdayShort: string; weekdayLong: string; date: string } | null;

export type OwnerPaceBar = {
  /** Inicio do balde (ISO/UTC); `null` numa hora futura que o dia comparado nao tem. */
  start: string | null;
  /** Hora local (0-23) no periodo "Hoje"; `null` por dia. */
  hour: number | null;
  /** `null` = a hora ainda nao chegou. */
  cents: number | null;
  orders: number | null;
  /** O balde equivalente do periodo anterior; `null` quando nao existe. */
  prevCents: number | null;
  prevStart: string | null;
  /** O balde em andamento (hoje ou a hora de agora). */
  live: boolean;
  future: boolean;
  /** Altura da barra, 0 a 100, na escala comum. */
  height: number;
  /** Altura da marca do anterior, 0 a 100; `null` sem anterior. */
  mark: number | null;
};

export type OwnerPaceBars = {
  kind: "hour" | "day";
  bars: OwnerPaceBar[];
  max: number;
  empty: boolean;
};

export type OwnerPaceInput = {
  bucket: "hour" | "day";
  timeZone: string;
  current: { buckets: readonly { start: string; revenueCents: number; orders: number }[] };
  previous: { buckets: readonly { start: string; revenueCents: number; orders: number }[] };
};

export function paceBars(pace: OwnerPaceInput | null | undefined): OwnerPaceBars;
export function axisTicks(count: number, kind: "hour" | "day"): { index: number; align: "start" | "center" | "end" }[];

export function periodTicketCents(report: Pick<ChannelsReport, "totals"> | null | undefined): number | null;
export function marginPercent(
  report: { channels?: readonly { revenueCents?: number; costCents?: number; marginCents?: number }[] } | null | undefined,
): number | null;
export function prepMinutes(production: Pick<ProductionReport, "summary"> | null | undefined): number | null;
export function lateTickets(production: Pick<ProductionReport, "summary"> | null | undefined): number | null;

export type OwnerBestSeller = {
  productId: string;
  name: string;
  quantity: number;
  revenueCents: number;
  imageUrl: string | null;
};
export function bestSellers(
  report: { products: readonly { productId: string; name: string; quantitySold: number; revenueCents: number }[] } | null | undefined,
  products: readonly { id: string; imageUrl?: string | null }[] | null | undefined,
  limit?: number,
): OwnerBestSeller[];

export type OwnerPaymentGroup =
  | "pix"
  | "credit"
  | "debit"
  | "cardOnline"
  | "cash"
  | "channel"
  | "voucher"
  | "courtesy"
  | "other";
export function paymentGroup(method: string | null | undefined): OwnerPaymentGroup;
export type OwnerPaymentRow = {
  key: OwnerPaymentGroup;
  cents: number;
  count: number;
  share: number;
  bar: number;
  empty: boolean;
};
export function paymentRows(report: Pick<PaymentsReport, "methods"> | null | undefined): OwnerPaymentRow[];

export type OwnerBlockView = "ready" | "error" | "updating" | "loading";
export function blockView(
  state: { hasData: boolean; placeholder?: boolean; matches?: boolean; isError?: boolean } | null | undefined,
): OwnerBlockView;
export function paceMatches(pace: { period?: string } | null | undefined, period: OwnerReportPeriod): boolean;
export function rangeMatches(
  report: { period?: { from?: string; to?: string } } | null | undefined,
  range: { from: string; to: string } | null | undefined,
): boolean;
