import type { QueryKey, UseQueryResult } from "@tanstack/react-query";
import { usePlatformReadDenied } from "../components/platform/platform-panel-read";
import { ApiError, type PlatformTenant } from "../lib/api";
import type { PlatformReadSignals } from "../lib/platform-read-presentation";

export function platformDate(
  value: number | string | null | undefined,
  language: string,
) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(language, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

export type PlatformQueryRead = PlatformReadSignals & {
  isFetching: boolean;
  error: Error | null;
  refetch: () => unknown;
};
export function isPlatformAuthorityError(error: unknown) {
  return (
    error instanceof ApiError && (error.status === 401 || error.status === 403)
  );
}
export function usePlatformReadPermitted(
  query: Pick<
    UseQueryResult<unknown, Error>,
    "error" | "isSuccess" | "isFetching"
  >,
  queryKey: QueryKey,
) {
  return !usePlatformReadDenied(query, queryKey);
}
export function tenantNeedsReview(tenant: PlatformTenant) {
  return (
    tenant.lifecycleStatus !== "ACTIVE" ||
    tenant.account?.canOperate === false ||
    tenant.subscription?.effective === false ||
    ["GRACE", "LIMITED", "SUSPENSION_SCHEDULED"].includes(
      tenant.subscription?.state ?? "",
    )
  );
}

export function platformSubscriptionStatusKey(status: string) {
  const states: Record<string, string> = {
    TRIAL: "trial",
    ACTIVE: "active",
    PAST_DUE: "pastDue",
    LIMITED: "limited",
    SUSPENSION_SCHEDULED: "suspensionScheduled",
    SUSPENDED: "suspended",
    CANCELLED: "cancelled",
  };
  return states[status]
    ? `platformPage.tenant.subscriptionStatus.${states[status]}`
    : "platformPage.redesign.unknown";
}
