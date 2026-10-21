import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const allCapabilities = [
  "orders",
  "store",
  "catalog",
  "reviews",
  "finance",
  "activity",
  "health",
  "settings",
];

test("management manifest restricts both server and legacy capabilities without mutating their contract", () => {
  const { resolveIntegrationProviderManifest: resolve } = loadComponent(
    "components/integrations/integration-hub-manifest.ts",
  );
  const catalog = [{ provider: "ifood", capabilities: allCapabilities }];
  for (const source of [catalog, []]) {
    assert.deepEqual(
      [...resolve("ifood", source, true).capabilities],
      ["store", "catalog", "reviews", "settings"],
    );
    assert.ok(resolve("ifood", source).capabilities.has("finance"));
  }
  assert.deepEqual([...resolve("nuvem-fiscal", [], true).capabilities], []);
  assert.equal(catalog[0].capabilities, allCapabilities);
});

test("management workspace mounts reviews and catalog without fetching Orders, finance, webhooks or broad health", async () => {
  const calls = [];
  const api = new Proxy(
    {},
    {
      get(_target, name) {
        return async () => {
          calls.push(name);
          if (name === "integrationProviders")
            return [{ provider: "ifood", capabilities: allCapabilities }];
          if (name === "integrationConnections")
            return [
              {
                publicId: "store-1",
                provider: "ifood",
                displayName: "Test store",
                status: "ACTIVE",
                config: {},
                sourceRef: null,
              },
            ];
          if (
            [
              "fetchMerchantStatus",
              "fetchMerchantProfile",
              "listMerchantInterruptions",
              "fetchMerchantOpeningHours",
            ].includes(name)
          )
            return { unavailable: true, reason: "test-fixture" };
          throw new Error(`Unexpected request: ${String(name)}`);
        };
      },
    },
  );
  const children = [
    "CatalogImportPanel",
    "CatalogPublicationPanel",
    "ChannelPricePanel",
    "ChannelFinancePanel",
    "ChannelReviewsPanel",
    "ChannelWidgetSlot",
    "IntegrationAuthorityPanel",
    "IntegrationReadinessPanel",
    "WebhookDeliveryPortal",
    "IntegrationTabNav",
    "CursorPager",
  ];
  const stubs = Object.fromEntries(
    children.map((name) => [
      `./${name}`,
      { [name]: () => React.createElement("div", { "data-panel": name }) },
    ]),
  );
  const { IntegrationManagementCenter } = loadComponent(
    "components/integrations/IntegrationManagementCenter.tsx",
    {
      ...stubs,
      "../../lib/api": { api },
      "../../lib/config": { config: {} },
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../ui/formatters": {
        formatCurrency: String,
        formatDateTime: String,
        formatNumber: String,
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const view = await mount(
    IntegrationManagementCenter,
    {
      token: "test-session",
      canManage: true,
      canPublishMenu: true,
      ifoodManagementOnly: true,
      initialIntegrationPublicId: "store-1",
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() =>
      view.element.querySelector('[data-panel="ChannelReviewsPanel"]'),
    );
    assert.ok(
      view.element.querySelector('[data-panel="CatalogPublicationPanel"]'),
    );
    for (const name of [
      "ChannelFinancePanel",
      "ChannelWidgetSlot",
      "WebhookDeliveryPortal",
    ])
      assert.equal(
        Boolean(view.element.querySelector(`[data-panel="${name}"]`)),
        false,
        name,
      );
    assert.ok(calls.includes("fetchMerchantProfile"));
    assert.ok(
      calls.every((name) =>
        [
          "integrationProviders",
          "integrationConnections",
          "fetchMerchantStatus",
          "fetchMerchantProfile",
          "listMerchantInterruptions",
          "fetchMerchantOpeningHours",
        ].includes(name),
      ),
      calls.join(","),
    );
    assert.equal(
      Boolean(view.element.querySelector(".integration-kpis")),
      false,
    );
  } finally {
    await view.unmount();
    client.clear();
  }
});
