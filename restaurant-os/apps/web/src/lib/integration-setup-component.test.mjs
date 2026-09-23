import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { sectionAllowsAction, sectionAllowsQuery } from "./section-access.js";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key, options) => options?.defaultValue ?? key;
const prefix = "integrations.center.";
const connection = {
  publicId: "connection-fixture",
  provider: "ifood",
  displayName: "Loja de teste",
  status: "DRAFT",
  mode: "READ_ONLY",
  hasSecret: true,
  executionRevision: 1,
  externalAccountRef: null,
  config: { merchantId: "merchant-fixture", clientId: "application-fixture" },
};

async function setup({ rows = [], rejectCreate = false } = {}) {
  const calls = [];
  let current = rows;
  const handlers = {
    integrationProviders: () => [
      { provider: "ifood", mode: "READ_ONLY" },
      { provider: "fixture-br-pos", mode: "SHADOW_READ_ONLY" },
    ],
    integrationConnections: () => current,
    integrationReadiness: () => ({
      readyCount: 0,
      totalCount: 1,
      items: [
        {
          key: "ifood_runtime",
          title: "Pending activation",
          detail: "Not authorized",
          status: "BLOCKED",
          owner: "SYSTEM",
        },
      ],
    }),
    registerIntegrationSecret: () => ({
      secretRef: "sealed-fixture-reference",
    }),
    createIntegrationConnection: (_token, payload) => {
      if (rejectCreate) throw new Error("fixture creation failed");
      current = [
        {
          ...connection,
          displayName: payload.displayName,
          config: payload.config,
        },
      ];
      return current[0];
    },
    updateIntegrationConnection: (_token, _id, patch) => {
      current = [
        {
          ...connection,
          ...patch,
          config: { ...connection.config, ...patch.config },
        },
      ];
      return current[0];
    },
    testIntegrationConnection: () => ({
      ok: true,
      code: "ACCESS_OK",
      details: { productionAuthorized: false },
    }),
  };
  const api = new Proxy(
    {},
    {
      get(_target, method) {
        return async (...args) => {
          calls.push({ method, args });
          assert.ok(
            handlers[method],
            `unexpected operational request: ${String(method)}`,
          );
          return handlers[method](...args);
        };
      },
    },
  );
  const { IntegrationCenter } = loadComponent(
    "components/integrations/IntegrationCenter.tsx",
    {
      "react-i18next": {
        useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
      },
      "../i18n": { language: "pt-BR", t },
      "../../lib/api": { api },
      "./api": { api },
      "../../lib/config": { config: {} },
      "./WebhookDeliveryPortal": {
        WebhookDeliveryPortal: () => {
          throw new Error("operational portal mounted in configuration mode");
        },
      },
      "../../auth/permissions": { usePermissions: () => ({ can: () => true }) },
      "../auth/permissions": { usePermissions: () => ({ can: () => true }) },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const props = {
    token: "fixture-token",
    canViewReadiness: true,
    canConfigure: true,
    canManage: false,
    canPublishMenu: false,
  };
  const view = await mount(IntegrationCenter, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() =>
    view.element.querySelector(
      ".integration-setup-empty,.integration-setup-list",
    ),
  );
  return {
    ...view,
    props,
    calls,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}
const button = (view, key) =>
  [...view.element.querySelectorAll("button")].find((node) =>
    node.textContent.includes(prefix + key),
  );
const field = (view, key) =>
  [...view.element.querySelectorAll("label")]
    .find((node) => node.textContent.includes(prefix + key))
    ?.querySelector("input");

test("configuration is available with settings.manage while operational writes remain closed", () => {
  for (const flag of [undefined, false, "true", true]) {
    const context = {
      permissions: ["settings.view", "settings.manage"],
      releaseCapabilities: { INTEGRATION_WRITES_ENABLED: flag },
    };
    assert.equal(
      sectionAllowsAction("integrations", "integration-configure", context),
      true,
    );
    assert.equal(
      sectionAllowsQuery("integrations", "integration-configuration", context),
      true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "integration-manage", context),
      flag === true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "catalog-publish", context),
      false,
    );
  }
  for (const permissions of [[], ["settings.view"], ["settings.manage"]]) {
    assert.equal(
      sectionAllowsAction("integrations", "integration-configure", {
        permissions,
      }),
      false,
    );
  }
});

test("creates an iFood draft through the real wizard without polling or catalog requests", async () => {
  const view = await setup();
  try {
    await click(button(view, "newConnection"));
    await input(
      field(view, "wizard.ifoodMerchantId"),
      "merchant-real-shaped-fixture",
    );
    await input(field(view, "wizard.ifoodClientId"), "application-fixture");
    await input(field(view, "wizard.ifoodSecret"), "local-test-secret");
    await click(button(view, "wizard.continue"));
    await click(button(view, "wizard.create"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "setup.saved"),
    );
    assert.equal(view.element.querySelector('input[type="password"]'), null);
    const created = view.calls.find(
      (call) => call.method === "createIntegrationConnection",
    ).args[1];
    assert.equal(created.config.merchantId, "merchant-real-shaped-fixture");
    assert.equal(created.secretRef, "sealed-fixture-reference");
    assert.equal(JSON.stringify(created).includes("local-test-secret"), false);
    assert.equal(created.status, undefined);
    assert.ok(view.element.textContent.includes(prefix + "status.draft"));
    assert.deepEqual(
      new Set(view.calls.map(({ method }) => method)),
      new Set([
        "integrationReadiness",
        "integrationProviders",
        "integrationConnections",
        "registerIntegrationSecret",
        "createIntegrationConnection",
      ]),
    );
  } finally {
    await view.cleanup();
  }
});

test("editing preserves the stored secret and access verification does not claim activation", async () => {
  const view = await setup({ rows: [connection] });
  try {
    await click(button(view, "setup.edit"));
    assert.equal(
      field(view, "wizard.ifoodMerchantId").value,
      "merchant-fixture",
    );
    assert.equal(field(view, "wizard.ifoodSecret").value, "");
    await input(field(view, "wizard.connectionName"), "Novo nome");
    await click(button(view, "wizard.continue"));
    await click(button(view, "setup.save"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "setup.saved"),
    );
    const patch = view.calls.find(
      (call) => call.method === "updateIntegrationConnection",
    ).args[2];
    assert.deepEqual(patch, { displayName: "Novo nome" });
    assert.equal(Object.hasOwn(patch, "secretRef"), false);
    assert.equal(
      view.calls.some((call) => call.method === "registerIntegrationSecret"),
      false,
    );
    await click(button(view, "setup.verify"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "setup.checked"),
    );
    assert.ok(view.element.textContent.includes(prefix + "status.draft"));
    await view.render({ ...view.props, canConfigure: false });
    assert.equal(view.element.querySelector(".integration-setup"), null);
    assert.equal(view.element.textContent.includes("Novo nome"), false);
  } finally {
    await view.cleanup();
  }
});

test("paused setup can be reopened as draft without activating or probing the paused source", async () => {
  const view = await setup({ rows: [{ ...connection, status: "PAUSED" }] });
  try {
    assert.equal(button(view, "setup.verify").disabled, true);
    await click(button(view, "setup.reopen"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "setup.reopened"),
    );
    assert.deepEqual(
      view.calls.find((call) => call.method === "updateIntegrationConnection")
        .args[2],
      { status: "DRAFT" },
    );
    assert.equal(
      view.calls.some((call) => call.method === "testIntegrationConnection"),
      false,
    );
    assert.ok(view.element.textContent.includes(prefix + "status.draft"));
    assert.equal(button(view, "setup.verify").disabled, false);
  } finally {
    await view.cleanup();
  }
});

test("unchanged edit makes no empty PATCH and disconnected connections remain terminal", async () => {
  const view = await setup({ rows: [connection] });
  try {
    await click(button(view, "setup.edit"));
    await click(button(view, "wizard.continue"));
    await click(button(view, "setup.save"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "setup.saved"),
    );
    assert.equal(
      view.calls.some((call) => call.method === "updateIntegrationConnection"),
      false,
    );
  } finally {
    await view.cleanup();
  }
  const terminal = await setup({
    rows: [{ ...connection, status: "DISCONNECTED" }],
  });
  try {
    assert.equal(button(terminal, "setup.edit").disabled, true);
    assert.equal(button(terminal, "setup.verify").disabled, true);
    assert.equal(button(terminal, "setup.reopen"), undefined);
  } finally {
    await terminal.cleanup();
  }
});

test("failed creation clears the secret and returns to editable details", async () => {
  const view = await setup({ rejectCreate: true });
  try {
    await click(button(view, "newConnection"));
    await input(field(view, "wizard.ifoodMerchantId"), "merchant-fixture");
    await input(field(view, "wizard.ifoodClientId"), "application-fixture");
    await input(field(view, "wizard.ifoodSecret"), "local-test-secret");
    await click(button(view, "wizard.continue"));
    await click(button(view, "wizard.create"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.equal(field(view, "wizard.ifoodSecret").value, "");
    assert.equal(
      field(view, "wizard.ifoodMerchantId").value,
      "merchant-fixture",
    );
    assert.equal(button(view, "wizard.continue").disabled, true);
  } finally {
    await view.cleanup();
  }
});
