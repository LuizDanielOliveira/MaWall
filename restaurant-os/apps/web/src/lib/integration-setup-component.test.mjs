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

async function setup({
  rows = [],
  rejectCreate = false,
  platformConfigured = false,
  props: extraProps = {},
  allowOperations = false,
  catalogProvider = "ifood",
} = {}) {
  const calls = [];
  let current = rows;
  let rejectCheck = false;
  const handlers = {
    ifoodOnboarding: () => ({
      managedCredentialsAvailable: platformConfigured,
      clientId: platformConfigured ? "application-fixture" : null,
    }),
    createManagedIfoodConnection: (_token, payload) => {
      current = [
        {
          ...connection,
          displayName: payload.displayName,
          hasSecret: platformConfigured,
          config: { merchantId: payload.merchantId, onboardingMode: "MAWALL" },
        },
      ];
      return current[0];
    },
    integrationProviders: () => [
      { provider: "ifood", mode: "READ_ONLY" },
      { provider: "fixture-br-pos", mode: "SHADOW_READ_ONLY" },
      { provider: "csv-br-pos", mode: "SHADOW_READ_ONLY" },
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
    updateIntegrationConnection: (_token, id, patch) => {
      const previous = current.find((row) => row.publicId === id);
      current = [
        {
          ...previous,
          ...patch,
          config: { ...previous.config, ...patch.config },
        },
      ];
      return current[0];
    },
    testIntegrationConnection: () => {
      if (rejectCheck) throw new Error("merchant permission revoked");
      return {
        ok: true,
        code: "ACCESS_OK",
        details: { productionAuthorized: false },
      };
    },
    ...(allowOperations ? { integrationDataHealth: () => [] } : {}),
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
  const formatting = loadComponent("ui/formatters.ts", {
    "../i18n": { language: "pt-BR", t },
  });
  formatting.configureFormatting({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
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
      "../../ui/formatters": formatting,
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
    ...extraProps,
  };
  const view = await mount(IntegrationCenter, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelector(".integration-catalog"));
  await click(
    catalogProvider === "ifood"
      ? [...view.element.querySelectorAll("button")].find((node) =>
          node.textContent.includes(prefix + "catalog.configure"),
        )
      : [...view.element.querySelectorAll("article")]
          .find(
            (node) => node.querySelector("h3")?.textContent === catalogProvider,
          )
          ?.querySelector("button"),
  );
  await waitFor(() =>
    view.element.querySelector(
      catalogProvider === "ifood"
        ? ".integration-setup-empty,.integration-setup-list"
        : ".integration-shell,.integration-empty",
    ),
  );
  return {
    ...view,
    props,
    calls,
    rejectNextCheck: () => {
      rejectCheck = true;
    },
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
    await click(button(view, "onboarding.ownApp"));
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
        "ifoodOnboarding",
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
    await click(button(view, "onboarding.ownApp"));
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

test("managed onboarding needs only the store identity and never requests an application secret", async () => {
  const view = await setup();
  try {
    await click(button(view, "newConnection"));
    assert.equal(view.element.querySelector('input[type="password"]'), null);
    await input(field(view, "wizard.connectionName"), "Minha loja");
    await input(
      field(view, "wizard.ifoodMerchantId"),
      "00000000-0000-4000-8000-000000000001",
    );
    await click(button(view, "wizard.continue"));
    assert.ok(
      view.element.textContent.includes(
        prefix + "onboarding.managedPendingLabel",
      ),
    );
    await click(button(view, "wizard.create"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "setup.saved"),
    );
    const call = view.calls.find(
      ({ method }) => method === "createManagedIfoodConnection",
    );
    assert.deepEqual(call.args[1], {
      displayName: "Minha loja",
      merchantId: "00000000-0000-4000-8000-000000000001",
    });
    assert.equal(
      view.calls.some(({ method }) => method === "registerIntegrationSecret"),
      false,
    );
    assert.equal(button(view, "setup.verify").disabled, true);
    assert.ok(
      view.element.textContent.includes(
        prefix + "onboarding.credentialsPendingTitle",
      ),
    );
  } finally {
    await view.cleanup();
  }
});

test("back to catalog unmounts provider details and preserves the payment setup destination", async () => {
  const view = await setup({ rows: [connection] });
  try {
    await click(button(view, "catalog.back"));
    assert.equal(view.element.querySelector(".integration-setup"), null);
    assert.equal(
      view.element
        .querySelector('a[href="/app/settings/payment-account"]')
        ?.textContent.includes(prefix + "catalog.paymentAction"),
      true,
    );
    assert.equal(view.element.textContent.includes("Loja de teste"), false);
    assert.equal(
      view.calls.some(({ method }) =>
        /sync|catalog|finance/i.test(String(method)),
      ),
      false,
    );
  } finally {
    await view.cleanup();
  }
});

test("editing cannot switch the credential owner or treat global credentials as a saved connection secret", async () => {
  for (const managed of [false, true]) {
    const view = await setup({
      platformConfigured: true,
      rows: [
        {
          ...connection,
          hasSecret: !managed,
          config: {
            ...connection.config,
            merchantId: "00000000-0000-4000-8000-000000000001",
            ...(managed ? { onboardingMode: "MAWALL" } : {}),
          },
        },
      ],
    });
    try {
      await click(button(view, "setup.edit"));
      assert.equal(button(view, "onboarding.ownApp"), undefined);
      assert.equal(button(view, "onboarding.useMawall"), undefined);
      assert.equal(
        Boolean(view.element.querySelector('input[type="password"]')),
        !managed,
      );
      if (managed) {
        assert.ok(
          view.element.textContent.includes(
            prefix + "onboarding.managedPending",
          ),
        );
        await click(button(view, "wizard.continue"));
        assert.ok(
          view.element.textContent.includes(
            prefix + "onboarding.managedPendingLabel",
          ),
        );
        assert.equal(
          view.element.textContent.includes(
            prefix + "onboarding.managedReadyLabel",
          ),
          false,
        );
      }
    } finally {
      await view.cleanup();
    }
  }
});

test("a rejected access recheck clears previous success and refreshes authoritative connection and readiness", async () => {
  const view = await setup({ rows: [connection] });
  try {
    await click(button(view, "setup.verify"));
    await waitFor(() =>
      view.element.textContent.includes(prefix + "onboarding.accessChecked"),
    );
    const counts = Object.fromEntries(
      ["integrationConnections", "integrationReadiness"].map((method) => [
        method,
        view.calls.filter((call) => call.method === method).length,
      ]),
    );
    view.rejectNextCheck();
    await click(button(view, "setup.verify"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.equal(
      view.element.textContent.includes(prefix + "onboarding.accessChecked"),
      false,
    );
    assert.equal(
      view.element.textContent.includes(prefix + "onboarding.waitingTitle"),
      false,
    );
    assert.ok(
      view.element.textContent.includes(prefix + "onboarding.verifyTitle"),
    );
    for (const method of Object.keys(counts)) {
      await waitFor(
        () =>
          view.calls.filter((call) => call.method === method).length >
          counts[method],
      );
    }
  } finally {
    await view.cleanup();
  }
});

test("enabled operations keep the short iFood setup until the explicit connection action", async () => {
  const routes = [];
  const view = await setup({
    rows: [connection],
    allowOperations: true,
    props: {
      canManage: true,
      experience: "hub-v2",
      onRouteChange: (...args) => routes.push(args),
    },
  });
  try {
    assert.ok(view.element.querySelector(".integration-setup"));
    assert.equal(
      view.calls.some(({ method }) => method === "integrationDataHealth"),
      false,
    );
    await click(button(view, "newConnection"));
    assert.equal(view.element.querySelector('input[type="password"]'), null);
    assert.equal(button(view, "newConnection"), undefined);
    assert.equal(
      view.element.querySelector(
        ".ifood-setup-toolbar,.integration-setup-list,.ifood-guide,.ifood-technical",
      ),
      null,
    );
    await click(
      view.element.querySelector(
        '[aria-label="integrations.center.wizard.closeAria"]',
      ),
    );
    await click(button(view, "setup.openOperation"));
    await waitFor(() => view.element.querySelector(".integration-detail"));
    assert.equal(view.element.querySelector(".integration-setup"), null);
    assert.equal(
      view.element.querySelector("#integration-detail-title").textContent,
      connection.displayName,
    );
    assert.deepEqual(routes, [[connection.publicId, "overview"]]);
    assert.ok(
      view.calls.some(({ method }) => method === "integrationDataHealth"),
    );
    await view.render({ ...view.props, canManage: false });
    await waitFor(() => view.element.querySelector(".integration-setup"));
    assert.equal(button(view, "setup.openOperation"), undefined);
    assert.equal(view.element.querySelector(".integration-detail"), null);
  } finally {
    await view.cleanup();
  }
});

test("another service selected from the catalog shows only its own connections", async () => {
  const view = await setup({
    catalogProvider: "csv-br-pos",
    allowOperations: true,
    props: { canManage: true, experience: "hub-v2" },
    rows: [
      connection,
      {
        ...connection,
        publicId: "csv-connection",
        provider: "csv-br-pos",
        displayName: "Importação CSV",
        config: { sourceRef: "test-import" },
      },
    ],
  });
  try {
    assert.equal(view.element.querySelector(".integration-setup"), null);
    assert.ok(view.element.textContent.includes("Importação CSV"));
    assert.equal(
      view.element.textContent.includes(connection.displayName),
      false,
    );
    await click(button(view, "catalog.back"));
    await click(button(view, "catalog.configure"));
    await waitFor(() => view.element.querySelector(".integration-setup-list"));
    assert.ok(view.element.textContent.includes(connection.displayName));
    assert.equal(view.element.textContent.includes("Importação CSV"), false);
  } finally {
    await view.cleanup();
  }
});

test("an active or degraded connection points to its operation without asserting receipt or a pending release", async () => {
  for (const status of ["ACTIVE", "DEGRADED"]) {
    const view = await setup({
      rows: [{ ...connection, status }],
      props: { canManage: true },
    });
    try {
      await click(button(view, "setup.verify"));
      await waitFor(() =>
        view.element.textContent.includes(prefix + "onboarding.accessChecked"),
      );
      assert.ok(
        view.element.textContent.includes(prefix + "onboarding.operationTitle"),
      );
      assert.ok(
        view.element.textContent.includes(prefix + "onboarding.operationHint"),
      );
      assert.equal(
        view.element.textContent.includes(prefix + "onboarding.waitingTitle"),
        false,
      );
      assert.equal(
        view.element.textContent.includes(prefix + "onboarding.ordersHint"),
        false,
      );
      assert.equal(view.element.querySelector(".ifood-store-badge"), null);
      assert.ok(button(view, "setup.openOperation"));
    } finally {
      await view.cleanup();
    }
  }
});

test("the iFood Orders pilot links to real orders while broad integration management stays closed", async () => {
  const context = {
    permissions: ["settings.view", "settings.manage", "order.view"],
    releaseCapabilities: {
      IFOOD_ORDERS_ENABLED: true,
      INTEGRATION_WRITES_ENABLED: false,
    },
  };
  for (const status of ["ACTIVE", "DEGRADED"]) {
    const props = {
      canManage: sectionAllowsAction(
        "integrations",
        "integration-manage",
        context,
      ),
      canViewChannelOrders:
        context.releaseCapabilities.IFOOD_ORDERS_ENABLED === true &&
        sectionAllowsQuery("orders", "orders", context),
    };
    const view = await setup({ rows: [{ ...connection, status }], props });
    try {
      assert.equal(props.canManage, false);
      assert.equal(props.canViewChannelOrders, true);
      assert.ok(view.element.querySelector(".integration-setup"));
      assert.equal(
        view.element.querySelector('a[href="/app/orders"]')?.textContent,
        prefix + "setup.viewOrders",
      );
      assert.ok(
        view.element.textContent.includes(prefix + "onboarding.operationTitle"),
      );
      assert.equal(
        view.element.textContent.includes(prefix + "onboarding.ordersHint"),
        false,
      );
      assert.equal(button(view, "setup.openOperation"), undefined);
      assert.equal(
        view.calls.some(({ method }) =>
          /DataHealth|sync|catalog|finance/i.test(String(method)),
        ),
        false,
      );
      await view.render({ ...view.props, canViewChannelOrders: false });
      assert.equal(view.element.querySelector('a[href="/app/orders"]'), null);
      await click(button(view, "catalog.back"));
      assert.equal(view.element.textContent.includes("csv-br-pos"), false);
      assert.equal(view.element.textContent.includes("nuvem-fiscal"), false);
    } finally {
      await view.cleanup();
    }
  }
});

test("the Orders shortcut needs its exact release flag, read permission and a live connection", async () => {
  for (const [flag, canRead, status] of [
    [false, true, "ACTIVE"],
    [undefined, true, "ACTIVE"],
    ["true", true, "ACTIVE"],
    [true, false, "ACTIVE"],
    [true, true, "DRAFT"],
    [true, true, "PAUSED"],
    [true, true, "DISCONNECTED"],
  ]) {
    const context = {
      permissions: [
        "settings.view",
        "settings.manage",
        ...(canRead ? ["order.view"] : []),
      ],
      releaseCapabilities: {
        IFOOD_ORDERS_ENABLED: flag,
        INTEGRATION_WRITES_ENABLED: false,
      },
    };
    const view = await setup({
      rows: [{ ...connection, status }],
      props: {
        canManage: false,
        canViewChannelOrders:
          flag === true && sectionAllowsQuery("orders", "orders", context),
      },
    });
    try {
      assert.equal(view.element.querySelector('a[href="/app/orders"]'), null);
      assert.equal(button(view, "setup.openOperation"), undefined);
      assert.equal(
        view.element.textContent.includes(prefix + "onboarding.operationTitle"),
        false,
      );
    } finally {
      await view.cleanup();
    }
  }
});
