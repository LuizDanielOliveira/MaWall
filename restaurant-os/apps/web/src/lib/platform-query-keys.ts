import type { QueryClient } from "@tanstack/react-query";

export const platformQueryKeys = {
  tenants: () => ["platform-tenants"] as const,
  overview: () => ["platform-overview"] as const,
  tenant: (id: string) => ["platform-tenant", id] as const,
  lifecycle: (id: string) => ["platform-tenant", id, "lifecycle"] as const,
  commercial: (id: string) => ["platform-tenant", id, "commercial"] as const,
  subscription: (id: string) =>
    ["platform-tenant", id, "commercial", "subscription"] as const,
  usage: (id: string) =>
    ["platform-tenant", id, "commercial", "usage"] as const,
  billing: (id: string) =>
    ["platform-tenant", id, "commercial", "billing"] as const,
  onboarding: (id: string) => ["platform-tenant", id, "onboarding"] as const,
  integrations: (id: string) =>
    ["platform-tenant", id, "integrations", "data-health"] as const,
  ifoodGrants: (id: string) =>
    ["platform-tenant", id, "ifood-production-grants"] as const,
  plans: () => ["platform", "commercial", "plans"] as const,
};

export async function invalidatePlatformPortfolioQueries(
  client: QueryClient,
): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: platformQueryKeys.tenants() }),
    client.invalidateQueries({ queryKey: platformQueryKeys.overview() }),
  ]);
}

export async function invalidatePlatformTenantQueries(
  client: QueryClient,
  input: {
    tenantId: string;
    effect: "commercial" | "lifecycle" | "ifood" | "people";
    throwOnError?: boolean;
  },
): Promise<void> {
  const { tenantId, effect } = input;
  const options = { throwOnError: input.throwOnError ?? false };
  if (effect === "ifood") {
    await Promise.all([
      client.invalidateQueries(
        {
          queryKey: platformQueryKeys.ifoodGrants(tenantId),
        },
        options,
      ),
      client.invalidateQueries(
        {
          queryKey: platformQueryKeys.integrations(tenantId),
        },
        options,
      ),
    ]);
    return;
  }
  await Promise.all([
    client.invalidateQueries(
      { queryKey: platformQueryKeys.tenants() },
      options,
    ),
    client.invalidateQueries(
      {
        queryKey:
          effect === "commercial"
            ? platformQueryKeys.commercial(tenantId)
            : platformQueryKeys.tenant(tenantId),
      },
      options,
    ),
    ...(effect === "commercial"
      ? []
      : [
          client.invalidateQueries(
            { queryKey: platformQueryKeys.overview() },
            options,
          ),
        ]),
  ]);
}
