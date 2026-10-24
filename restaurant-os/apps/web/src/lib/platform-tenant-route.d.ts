export const PLATFORM_TENANT_TABS: readonly [
  "summary",
  "plan",
  "billing",
  "onboarding",
  "integrations",
  "data-health",
  "ifood-orders",
  "impact",
  "people",
  "account",
];

export type PlatformTenantTab = (typeof PLATFORM_TENANT_TABS)[number];
export type PlatformTenantRoute = { tenantId: string; tab: PlatformTenantTab };

export function parsePlatformTenantRoute(
  pathname: string,
): PlatformTenantRoute | null;
export function platformTenantTabPath(
  tenantId: string,
  tab?: PlatformTenantTab,
): string;
export const PLATFORM_GLOBAL_PATHS: Readonly<
  Record<
    "operation" | "clients" | "activity" | "new" | "outbox" | "queue",
    string
  >
>;
export type PlatformRoute =
  | ({ kind: "tenant" } & PlatformTenantRoute)
  | { kind: keyof typeof PLATFORM_GLOBAL_PATHS | "not-found" };
export function parsePlatformRoute(pathname: string): PlatformRoute;
export type PlatformClientFilters = {
  q: string;
  condition: "all" | "review" | "blocked" | "unconfirmed";
  sort: "az" | "za";
};
export function parsePlatformClientFilters(
  search?: string,
): PlatformClientFilters;
export function platformClientsPath(filters: PlatformClientFilters): string;
