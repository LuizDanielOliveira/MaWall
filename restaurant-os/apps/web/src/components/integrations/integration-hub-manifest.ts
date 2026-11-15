import type { IntegrationProvider } from "../../lib/api";

export const INTEGRATION_TABS = [
  "overview",
  "orders",
  "store",
  "catalog",
  "reviews",
  "finance",
  "activity",
  "health",
  "settings",
] as const;

export type IntegrationTab = (typeof INTEGRATION_TABS)[number];

export type IntegrationCapability = Exclude<IntegrationTab, "overview">;

type ProviderManifestInput = IntegrationProvider & {
  displayName?: string;
  capabilities?: string[];
};

export type IntegrationProviderUiManifest = {
  provider: string;
  displayName: string | null;
  capabilities: ReadonlySet<IntegrationCapability>;
  tabs: readonly IntegrationTab[];
  source: "server" | "legacy" | "generic";
};

const CAPABILITY_SET = new Set<string>(INTEGRATION_TABS.slice(1));

const LEGACY_CAPABILITIES: Readonly<Record<string, IntegrationCapability[]>> = {
  ifood: [
    "orders",
    "store",
    "catalog",
    "reviews",
    "finance",
    "activity",
    "health",
    "settings",
  ],
  "fixture-br-pos": ["activity", "health", "settings"],
  "csv-br-pos": ["activity", "health", "settings"],
  "nuvem-fiscal": ["activity", "health", "settings"],
};

const GENERIC_CAPABILITIES: IntegrationCapability[] = [
  "activity",
  "health",
  "settings",
];

function normalizeCapabilities(values: readonly string[]) {
  const normalized = new Set<IntegrationCapability>();
  for (const value of values) {
    if (CAPABILITY_SET.has(value)) {
      normalized.add(value as IntegrationCapability);
    }
  }
  return normalized;
}

/**
 * Resolves the server-declared manifest first. Legacy declarations only keep
 * existing adapters usable while the additive backend contract rolls out.
 * Unknown adapters receive the generic, read-safe workspace and never iFood
 * controls by accident.
 */
export function resolveIntegrationProviderManifest(
  provider: string,
  catalog: readonly IntegrationProvider[],
  managementOnly = false,
): IntegrationProviderUiManifest {
  const server = catalog.find((item) => item.provider === provider) as
    ProviderManifestInput | undefined;
  const hasServerCapabilities = Array.isArray(server?.capabilities);
  const legacy = LEGACY_CAPABILITIES[provider];
  const capabilities = normalizeCapabilities(
    hasServerCapabilities
      ? (server?.capabilities ?? [])
      : (legacy ?? GENERIC_CAPABILITIES),
  );
  if (managementOnly) {
    const allowed = new Set<IntegrationCapability>(
      provider === "ifood"
        ? ["store", "catalog", "reviews", "settings"]
        : // 99Food: loja (autorizacao, cardapio, pedidos do cliente) e
          // configuracoes. Os pedidos dela correm na central de pedidos.
          provider === "ninetynine-food"
          ? ["store", "settings"]
          : [],
    );
    for (const capability of capabilities) {
      if (!allowed.has(capability)) capabilities.delete(capability);
    }
  }

  return {
    provider,
    displayName:
      typeof server?.displayName === "string" && server.displayName.trim()
        ? server.displayName.trim()
        : null,
    capabilities,
    tabs: INTEGRATION_TABS.filter(
      (tab) => tab === "overview" || capabilities.has(tab),
    ),
    source: hasServerCapabilities ? "server" : legacy ? "legacy" : "generic",
  };
}

export function isIntegrationTab(
  value: string | null | undefined,
): value is IntegrationTab {
  return Boolean(value && INTEGRATION_TABS.includes(value as IntegrationTab));
}

export function coerceIntegrationTab(
  requested: string | null | undefined,
  manifest: IntegrationProviderUiManifest,
): IntegrationTab {
  if (isIntegrationTab(requested) && manifest.tabs.includes(requested)) {
    return requested;
  }
  return "overview";
}
