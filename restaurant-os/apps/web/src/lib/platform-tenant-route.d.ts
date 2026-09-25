export const PLATFORM_TENANT_TABS: readonly [
  "summary",
  "plan",
  "billing",
  "onboarding",
  "integrations",
  "data-health",
  "ifood-orders",
  "impact",
];

export type PlatformTenantTab = (typeof PLATFORM_TENANT_TABS)[number];
export type PlatformTenantRoute = { tenantId: string; tab: PlatformTenantTab };

export function parsePlatformTenantRoute(pathname: string): PlatformTenantRoute | null;
export function platformTenantTabPath(tenantId: string, tab?: PlatformTenantTab): string;
