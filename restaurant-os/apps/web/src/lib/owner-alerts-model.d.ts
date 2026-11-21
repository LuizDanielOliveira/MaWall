import type { OperationalAlert } from "./api";
import type { OwnerRegion } from "./owner-today-model";

export const OWNER_ALERTS_LIST: "todos";

export type OwnerAlertFilter = "open" | "critical" | "resolved";
export const OWNER_ALERT_FILTERS: readonly OwnerAlertFilter[];

type AlertLike = Pick<OperationalAlert, "id" | "severity" | "createdAt"> &
  Partial<Pick<OperationalAlert, "status" | "metadata" | "resolvedAt">>;

export function isActiveAlert(alert: Partial<Pick<OperationalAlert, "status">> | null | undefined): boolean;
export function alertBrandOf(alert: Partial<Pick<OperationalAlert, "metadata">> | null | undefined): string | null;
export function alertInLens(
  alert: Partial<Pick<OperationalAlert, "metadata">> | null | undefined,
  lensBrandId: string | null | undefined,
): boolean;
export function sortAlerts<T extends AlertLike>(alerts: readonly T[] | null | undefined): T[];
export function openAlertsInLens<T extends AlertLike>(
  alerts: readonly T[] | null | undefined,
  lensBrandId: string | null,
): T[];
export function countOpenAlerts(alerts: readonly AlertLike[] | null | undefined, lensBrandId: string | null): number;
export function resolvedTodayInLens<T extends AlertLike>(
  alerts: readonly T[] | null | undefined,
  options: { lensBrandId: string | null; now: number | Date; timeZone: string },
): T[];

export type OwnerAlertBuckets<T> = {
  open: T[];
  critical: T[];
  resolved: T[];
  counts: Record<OwnerAlertFilter, number>;
};
export function alertBuckets<T extends AlertLike>(input: {
  active: readonly T[] | null | undefined;
  resolved: readonly T[] | null | undefined;
  lensBrandId: string | null;
  now: number | Date;
  timeZone: string;
}): OwnerAlertBuckets<T>;

export type OwnerAlertAge = { key: "unknown" | "now" | "minutes" | "hours" | "days"; count: number };
export function alertAge(createdAt: string | null | undefined, now: number | Date): OwnerAlertAge;
export function alertClock(
  instant: string | null | undefined,
  region: Pick<OwnerRegion, "locale" | "timeZone">,
): string | null;
export function alertScopeName(
  alert: Partial<Pick<OperationalAlert, "metadata">> | null | undefined,
  brands: readonly { id: string; name: string }[] | null | undefined,
): string | null;

export type OwnerAlertCare = { mine: boolean; name: string | null; at: string | null };
export function alertCare(
  alert: Partial<Pick<OperationalAlert, "status" | "acknowledgedBy" | "acknowledgedAt">> | null | undefined,
  userId: string,
  people?: readonly { id: string; name: string }[] | null,
): OwnerAlertCare | null;
export function acknowledgedLocally<T extends object>(alert: T, userId: string, at: number | Date): T & {
  status: "ACKNOWLEDGED";
  acknowledgedBy: string;
  acknowledgedAt: string;
};

export function alertCardText(message: string | null | undefined): string;
export function alertProduct<P extends { id: string; imageUrl?: string | null }>(
  alert: Partial<Pick<OperationalAlert, "entity" | "entityId">> | null | undefined,
  products: readonly P[] | null | undefined,
): P | null;

export type OwnerAlertFactKind = "text" | "minutes" | "stock" | "clock" | "money" | "count";
export type OwnerAlertFact = {
  key: string;
  kind: OwnerAlertFactKind;
  value: string | number;
  unit: string | null;
};
export function alertFacts(details: Record<string, unknown> | null | undefined): OwnerAlertFact[];

export type OwnerAckFailure = "network" | "forbidden" | "conflict" | "closed" | "generic";
export function acknowledgeFailure(status: number): OwnerAckFailure;

export const PARTNER_STORE_CLOSED: "PARTNER_STORE_CLOSED";
export function isPartnerStoreAlert(alert: Partial<Pick<OperationalAlert, "type">> | null | undefined): boolean;

export type OwnerPartnerStore = {
  state: "CLOSED" | "PAUSED" | null;
  channel: "ifood" | "food99" | null;
  brandId: string | null;
  brand: { id: string; name: string; logoUrl: string | null } | null;
  mainStore: boolean;
  reason: string | null;
  pausedUntil: string | null;
};
export function partnerStoreFacts(
  alert: Partial<Pick<OperationalAlert, "type" | "metadata">> | null | undefined,
  brands: readonly { id: string; name: string; logoUrl?: string | null }[] | null | undefined,
): OwnerPartnerStore | null;
export function partnerStoreLead(
  alert: Partial<Pick<OperationalAlert, "type" | "metadata">> | null | undefined,
): "CLOSED" | "PAUSED" | null;
export function partnerPauseUntil(
  iso: string | null | undefined,
  region: Pick<OwnerRegion, "locale" | "timeZone">,
  now: number | Date,
): { sameDay: boolean; time: string; date: string } | null;
export function partnerStoreAction(input: {
  alert: Partial<Pick<OperationalAlert, "type" | "metadata">> | null | undefined;
  canStores: boolean;
  selectable: boolean;
  lensBrandId: string | null;
  lensOptionIds: readonly (string | null)[];
}): { show: boolean; selectBrandId: string | null };

export function alertAdvice(
  context: { message?: string; conditionActive?: boolean } | null | undefined,
): { text: string | null; causeGone: boolean };
