import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const prefix = "integrations.center.merchant.profile.";
const button = (view, label) =>
  [...view.element.querySelectorAll("button")].find(
    (entry) => entry.textContent === label,
  );

async function open({ failSecondPage = false, merchant = null } = {}) {
  const calls = [];
  const stores = Array.from({ length: 52 }, (_, i) => ({
    id: `store-${i + 1}`,
    name: `Store ${i + 1}`,
  }));
  const unavailable = async () => ({ unavailable: true, reason: "fixture" });
  const api = {
    fetchMerchantProfile: async (_token, connection, options) => {
      calls.push({ connection, ...options });
      if (failSecondPage && options.page === 2)
        throw new Error("temporary failure");
      const start = (options.page - 1) * options.size;
      return {
        merchant,
        merchantReason: null,
        listedMerchantsReason: null,
        listedMerchants: stores.slice(start, start + options.size),
        listedPage: { page: options.page, size: options.size },
        fetchedAt: "2026-10-21T12:00:00Z",
      };
    },
    fetchMerchantStatus: unavailable,
    listMerchantInterruptions: unavailable,
    fetchMerchantOpeningHours: unavailable,
  };
  const childNames = [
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
  const stubs = Object.fromEntries(childNames.map((name) => [`./${name}`, {}]));
  const { ChannelMerchantPanel } = loadComponent(
    "components/integrations/IntegrationManagementCenter.tsx",
    {
      ...stubs,
      "../../lib/api": { api },
      "../../lib/config": { config: {} },
      "react-i18next": {
        useTranslation: () => ({
          t: (key, values) =>
            key === `${prefix}pageLabel` ? `Page ${values.page}` : key,
        }),
      },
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
    ChannelMerchantPanel,
    {
      token: "test-session",
      connection: { publicId: "connection-1", config: {} },
      onNotice() {},
      onError() {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.textContent.includes("Store 50"));
  return {
    view,
    calls,
    async close() {
      await view.unmount();
      client.clear();
    },
  };
}

test("lojas acima de 50 ficam acessíveis e voltar usa a página certa", async () => {
  const h = await open();
  try {
    assert.equal(button(h.view, `${prefix}previousPage`).disabled, true);
    await click(button(h.view, `${prefix}nextPage`));
    await waitFor(() => h.view.element.textContent.includes("Store 52"));
    assert.equal(h.view.element.textContent.includes("Store 50"), false);
    assert.equal(h.calls.at(-1).page, 2);
    assert.equal(button(h.view, `${prefix}nextPage`).disabled, true);
    await click(button(h.view, `${prefix}previousPage`));
    await waitFor(() => h.view.element.textContent.includes("Store 50"));
    assert.equal(h.view.element.textContent.includes("Store 52"), false);
  } finally {
    await h.close();
  }
});

test("cadastro exibe descrição, extras, endereço e estado desabilitado sem transformá-lo em habilitado", async () => {
  const h = await open({
    merchant: {
      id: "store-1",
      name: "Fixture",
      description: "Descrição do parceiro",
      averageTicketCents: 8550,
      exclusive: false,
      createdAt: "2026-10-21T10:00:00Z",
      operations: [
        {
          name: "DELIVERY",
          salesChannels: ["MARKETPLACE"],
          salesChannelAvailability: [{ name: "MARKETPLACE", enabled: false }],
        },
      ],
      address: {
        street: "Rua teste",
        number: "10",
        latitude: -23.55,
        longitude: -46.63,
      },
    },
  });
  try {
    assert.ok(h.view.element.textContent.includes("Descrição do parceiro"));
    assert.ok(
      h.view.element.textContent.includes(`MARKETPLACE: ${prefix}disabled`),
    );
    assert.ok(h.view.element.textContent.includes(`${prefix}no`));
    assert.ok(h.view.element.textContent.includes("Rua teste, 10"));
    assert.ok(h.view.element.textContent.includes("-23.55, -46.63"));
    assert.equal(
      h.view.element.querySelector("time").dateTime,
      "2026-10-21T10:00:00Z",
    );
  } finally {
    await h.close();
  }
});

test("trocar tamanho na segunda página recomeça na primeira sem pular lojas", async () => {
  const h = await open();
  try {
    await click(button(h.view, `${prefix}nextPage`));
    await waitFor(() => h.view.element.textContent.includes("Store 52"));
    await click(button(h.view, "10"));
    await waitFor(
      () =>
        h.calls.at(-1).size === 10 &&
        h.view.element.textContent.includes("Store 10"),
    );
    assert.equal(h.calls.at(-1).page, 1);
    assert.equal(h.view.element.textContent.includes("Store 11"), false);
    assert.equal(button(h.view, `${prefix}previousPage`).disabled, true);
  } finally {
    await h.close();
  }
});

test("falha em outra página não prende o operador nem apresenta dados anteriores", async () => {
  const h = await open({ failSecondPage: true });
  try {
    await click(button(h.view, `${prefix}nextPage`));
    await waitFor(
      () =>
        h.calls.length === 2 &&
        !button(h.view, `${prefix}previousPage`).disabled,
    );
    assert.equal(h.view.element.textContent.includes("Store 50"), false);
    assert.equal(button(h.view, `${prefix}nextPage`).disabled, true);
    await click(button(h.view, `${prefix}previousPage`));
    await waitFor(() => h.view.element.textContent.includes("Store 50"));
  } finally {
    await h.close();
  }
});
