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
const authModule = loadComponent("auth/use-auth.ts");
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

test("modo so-iFood: a 99Food fica com loja e configuracoes, nada mais", () => {
  const { resolveIntegrationProviderManifest: resolve } = loadComponent(
    "components/integrations/integration-hub-manifest.ts",
  );
  const catalog = [
    {
      provider: "ninetynine-food",
      capabilities: ["orders", "store", "activity", "health", "settings"],
    },
  ];
  assert.deepEqual(
    [...resolve("ninetynine-food", catalog, true).capabilities],
    ["store", "settings"],
  );
  assert.deepEqual(resolve("ninetynine-food", catalog, true).tabs, [
    "overview",
    "store",
    "settings",
  ]);
  assert.ok(resolve("ninetynine-food", catalog).capabilities.has("orders"));
});

async function assertManagementWorkspace(
  t,
  permissions,
  { canRead, canResolve },
) {
  const calls = [];
  const catalogRequests = [];
  const consoleErrors = [];
  const originalError = console.error;
  t.mock.method(console, "error", (...args) => {
    consoleErrors.push(args.map(String).join(" "));
    originalError(...args);
  });
  const api = new Proxy(
    {},
    {
      get(_target, name) {
        return async (...args) => {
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
          if (name === "catalogUncertainCommands") {
            catalogRequests.push(args);
            return {
              executionRevision: 1,
              page: 1,
              hasMore: false,
              items: [
                {
                  id: "publication-uncertain-1",
                  type: "PUBLISH_CATALOG_ITEM",
                  externalId: "product-1",
                  merchantRef: "merchant-1",
                  executionRevision: 1,
                  updatedAt: "2026-10-22T12:00:00.000Z",
                  createdAt: "2026-10-22T12:00:00.000Z",
                  lastError: "catalog batch confirmation unavailable",
                  providerRef: "batch-1",
                },
              ],
            };
          }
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
      "../../auth/use-auth": authModule,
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
    (child) =>
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(
          authModule.AuthContext.Provider,
          { value: { user: { permissions } } },
          child,
        ),
      ),
  );
  try {
    await waitFor(() =>
      view.element.querySelector('[data-panel="ChannelReviewsPanel"]'),
    );
    assert.ok(
      view.element.querySelector('[data-panel="CatalogPublicationPanel"]'),
    );
    if (canRead) {
      await waitFor(() =>
        view.element.querySelector(".catalog-command-resolution-list li"),
      );
      assert.deepEqual(catalogRequests, [["test-session", "store-1", 1]]);
      const panel = view.element.querySelector(".catalog-command-resolution");
      assert.ok(panel.textContent.includes("publication-uncertain-1"));
      const reviewButton = [...panel.querySelectorAll("button")].find(
        (button) =>
          button.textContent === "integrations.center.commandResolution.review",
      );
      assert.equal(Boolean(reviewButton), canResolve);
    } else {
      assert.equal(
        view.element.querySelector(".catalog-command-resolution"),
        null,
      );
      assert.deepEqual(catalogRequests, []);
    }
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
          ...(canRead ? ["catalogUncertainCommands"] : []),
        ].includes(name),
      ),
      calls.join(","),
    );
    assert.equal(
      Boolean(view.element.querySelector(".integration-kpis")),
      false,
    );
    assert.equal(
      consoleErrors.some((message) => message.includes("same key")),
      false,
      "panels mounted together must retain distinct React identities",
    );
  } finally {
    await view.unmount();
    client.clear();
  }
}

test("management workspace mounts reviews and catalog without fetching Orders, finance, webhooks or broad health", async (t) => {
  await assertManagementWorkspace(
    t,
    ["settings.manage", "product.view", "product.manage"],
    { canRead: true, canResolve: true },
  );
});

test("management workspace reads unresolved catalog commands without offering resolution to a product viewer", async (t) => {
  await assertManagementWorkspace(t, ["settings.manage", "product.view"], {
    canRead: true,
    canResolve: false,
  });
});

test("management workspace does not read catalog commands without product.view even when management props allow it", async (t) => {
  await assertManagementWorkspace(t, ["settings.manage", "product.manage"], {
    canRead: false,
    canResolve: false,
  });
});

test("management workspace does not read catalog commands without settings.manage even when management props allow it", async (t) => {
  await assertManagementWorkspace(t, ["product.view", "product.manage"], {
    canRead: false,
    canResolve: false,
  });
});
