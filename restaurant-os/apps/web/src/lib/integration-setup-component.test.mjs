import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { sectionAllowsAction, sectionAllowsQuery } from "./section-access.js";
import { partnerNameKey, sameNameCandidates } from "./ifood-product-links.js";
import { platformTenantTabPath } from "./platform-tenant-route.js";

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
  routeControlled = false,
  handlers: extraHandlers = {},
  stubs: extraStubs = {},
  user = { id: "user-fixture", tenantId: "tenant-1" },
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
    ...extraHandlers,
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
      "../../auth/use-auth": { useAuth: () => ({ user }) },
      ...extraStubs,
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
  const previousPath = window.location.pathname;
  const popStateDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "PopStateEvent",
  );
  const routeFromLocation = () => {
    const match = window.location.pathname.match(
      /^\/app\/integrations\/([^/]+)\/([^/]+)$/,
    );
    return {
      initialIntegrationPublicId: match ? decodeURIComponent(match[1]) : null,
      initialIntegrationTab: match?.[2] ?? null,
    };
  };
  if (routeControlled) {
    window.history.replaceState({}, "", "/app/integrations");
    Object.defineProperty(globalThis, "PopStateEvent", {
      configurable: true,
      value: window.PopStateEvent,
    });
  }
  function RoutedIntegrationCenter(nextProps) {
    const [route, setRoute] = React.useState(routeFromLocation);
    React.useEffect(() => {
      const updateRoute = () => setRoute(routeFromLocation());
      window.addEventListener("popstate", updateRoute);
      return () => window.removeEventListener("popstate", updateRoute);
    }, []);
    return React.createElement(IntegrationCenter, {
      ...nextProps,
      ...route,
      onRouteChange: (publicId, tab) => {
        window.history.pushState(
          {},
          "",
          `/app/integrations/${encodeURIComponent(publicId)}/${tab}`,
        );
        setRoute(routeFromLocation());
        nextProps.onRouteChange?.(publicId, tab);
      },
    });
  }
  const view = await mount(
    routeControlled ? RoutedIntegrationCenter : IntegrationCenter,
    props,
    (child) => React.createElement(QueryClientProvider, { client }, child),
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
      if (routeControlled) {
        window.history.replaceState({}, "", previousPath);
        if (popStateDescriptor) {
          Object.defineProperty(
            globalThis,
            "PopStateEvent",
            popStateDescriptor,
          );
        } else {
          delete globalThis.PopStateEvent;
        }
      }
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
    routeControlled: true,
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

test("hub navigation clears the opened connection after an invalid deep link and browser Back to the root", async () => {
  const view = await setup({
    rows: [connection],
    allowOperations: true,
    routeControlled: true,
    props: { canManage: true, experience: "hub-v2" },
  });
  const detail = () => view.element.querySelector(".integration-detail");
  const atHub = () =>
    view.element.querySelector(".integration-shell.is-hub") && !detail();
  try {
    await click(button(view, "setup.openOperation"));
    await waitFor(detail);
    assert.equal(
      window.location.pathname,
      `/app/integrations/${connection.publicId}/overview`,
    );

    await act(async () => {
      window.history.pushState({}, "", "/app/integrations/missing/overview");
      window.dispatchEvent(new window.PopStateEvent("popstate"));
    });
    await waitFor(
      atHub,
      "an invalid deep link must not restore the old connection",
    );
    assert.equal(window.location.pathname, "/app/integrations");
    assert.ok(view.element.querySelector(".integration-list button"));
    assert.equal(view.element.querySelector(".integration-setup"), null);

    await click(view.element.querySelector(".integration-list button"));
    await waitFor(detail);
    assert.equal(
      view.element.querySelector("#integration-detail-title").textContent,
      connection.displayName,
    );
    assert.equal(
      window.location.pathname,
      `/app/integrations/${connection.publicId}/overview`,
    );

    await act(async () => window.history.back());
    await waitFor(
      atHub,
      "browser Back must clear the selection at the hub root",
    );
    assert.equal(window.location.pathname, "/app/integrations");
  } finally {
    await view.cleanup();
  }
});

test("legacy operations retain their selected connection when route props are empty", async () => {
  const routes = [];
  const secondConnection = {
    ...connection,
    publicId: "second-connection",
    displayName: "Outra loja de teste",
  };
  const view = await setup({
    rows: [connection, secondConnection],
    allowOperations: true,
    props: {
      canManage: true,
      experience: "legacy",
      ifoodManagementOnly: true,
      onRouteChange: (...args) => routes.push(args),
    },
    handlers: {
      integrationProviders: () => [
        { provider: "ifood", mode: "READ_ONLY", capabilities: ["settings"] },
      ],
    },
    stubs: {
      "./IntegrationAuthorityPanel": { IntegrationAuthorityPanel: () => null },
      "./CatalogCommandResolutionPanel": {
        CatalogCommandResolutionPanel: () => null,
      },
    },
  });
  try {
    await click(
      [...view.element.querySelectorAll("button")].filter((node) =>
        node.textContent.includes(prefix + "setup.openOperation"),
      )[1],
    );
    await waitFor(() => view.element.querySelector(".integration-detail"));
    await view.render({
      ...view.props,
      initialIntegrationPublicId: null,
      initialIntegrationTab: null,
    });
    assert.equal(
      view.element.querySelector("#integration-detail-title").textContent,
      secondConnection.displayName,
    );
    assert.ok(view.element.querySelector(".integration-shell.is-legacy"));
    assert.deepEqual(routes, []);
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

/*
 * PREPARAR OS PEDIDOS REAIS (25/09/2026).
 *
 * No piloto de pedidos do iFood (so IFOOD_ORDERS_ENABLED), a central
 * operacional fica fechada, e com ela a autoridade e o vinculo de itens. Sem
 * os dois, o primeiro pedido real fica retido e o iFood o cancela em 8
 * minutos. Estes casos prendem: o painel aparece so com o gate e a permissao
 * certos; o que cada botao manda; e que nada operacional amplo e chamado.
 */
const pilotContext = {
  permissions: ["settings.view", "settings.manage", "order.view"],
  releaseCapabilities: {
    IFOOD_ORDERS_ENABLED: true,
    INTEGRATION_WRITES_ENABLED: false,
  },
};
const linksFixture = () => ({
  connection: {
    publicId: "connection-fixture",
    status: "DRAFT",
    executionRevision: 1,
  },
  products: [
    {
      id: "p-coca",
      name: "Coca-Cola Lata",
      sku: "COCA",
      isActive: true,
      hasKitchenStation: false,
      link: null,
    },
    {
      id: "p-burger",
      name: "X-Burger",
      sku: null,
      isActive: true,
      hasKitchenStation: true,
      link: {
        id: "map-1",
        partnerName: "X Burger da Casa",
        partnerCode: "1042",
        linkedAt: "2026-09-25T12:00:00.000Z",
      },
    },
    {
      id: "p-suco",
      name: "Suco",
      sku: null,
      isActive: true,
      hasKitchenStation: true,
      link: null,
    },
    {
      id: "p-suco-2",
      name: "SUCO",
      sku: null,
      isActive: true,
      hasKitchenStation: true,
      link: null,
    },
    {
      id: "p-velho",
      name: "Produto velho",
      sku: null,
      isActive: false,
      hasKitchenStation: false,
      link: null,
    },
  ],
  truncated: false,
  otherLinks: [],
  held: [
    {
      issueId: "issue-1",
      partnerName: "Coca Lata 350",
      partnerCode: "9981",
      externalOrderId: "c0ffee00-pedido",
      quantity: 2,
      firstSeenAt: "2026-09-25T12:00:00.000Z",
      lastSeenAt: "2026-09-25T12:01:00.000Z",
    },
  ],
  summary: { linked: 1, held: 1 },
  categories: [
    { id: "cat-lanches", name: "Lanches" },
    { id: "cat-bebidas", name: "Bebidas" },
  ],
});
const defaultAuthority = {
  entityType: "ORDER",
  isDefault: true,
  authorityMode: "CONTROL_PLANE_READ",
  ownsOrderLifecycle: false,
  ownsStockEffects: false,
  ownsKitchenTickets: false,
  ownsBilling: false,
  ownsFiscal: false,
  reason: null,
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  updatedAt: null,
  effects: {
    mayMirror: true,
    mayMaterializeOrder: false,
    mayApplyStockEffects: false,
    mayCreateKitchenTickets: false,
    mayCreateBilling: false,
    mayIssueFiscal: false,
    mayCommandProvider: false,
    decisionReason: "authority_policy_absent",
  },
};

async function preparationSetup({ rows, handlers = {}, stubs = {} } = {}) {
  const saves = [];
  const unlinks = [];
  const view = await setup({
    rows: rows ?? [connection],
    props: {
      canPrepareOrders: sectionAllowsAction(
        "integrations",
        "integration-orders-prepare",
        pilotContext,
      ),
    },
    handlers: {
      integrationProductLinks: () => linksFixture(),
      fetchIntegrationAuthority: () => defaultAuthority,
      saveIntegrationProductLinks: (_token, publicId, body) => {
        saves.push({ publicId, body });
        return {
          saved: body.links.length,
          unchanged: 0,
          archived: 0,
          resolvedIssues: body.issueId ? 1 : 0,
        };
      },
      unlinkIntegrationProduct: (_token, publicId, productId, body) => {
        unlinks.push({ publicId, productId, body });
        return { removed: 1 };
      },
      ...handlers,
    },
    stubs,
  });
  await waitFor(() => view.element.querySelector(".ifood-prepare-table"));
  return { view, saves, unlinks };
}

const rowOf = (view, productName) =>
  [...view.element.querySelectorAll(".ifood-prepare-table tbody tr")].find(
    (row) => row.querySelector("th span")?.textContent === productName,
  );

test("the orders pilot shows authority, held items and the menu table without the operational center", async () => {
  const { view } = await preparationSetup();
  try {
    assert.equal(
      sectionAllowsAction("integrations", "integration-manage", pilotContext),
      false,
    );
    assert.ok(view.element.querySelector(".ifood-prepare"));
    // Autoridade: a matriz da central, montada dentro do cartao.
    assert.ok(
      view.element.textContent.includes(prefix + "authority.title"),
      "a matriz de autoridade precisa aparecer no piloto",
    );
    assert.ok(
      view.element.textContent.includes(prefix + "prepare.authority.hint"),
    );
    // Item retido em destaque, com nome, codigo e pedido.
    const held = view.element.querySelector(".ifood-prepare-held");
    assert.equal(held?.getAttribute("role"), "alert");
    assert.ok(held.textContent.includes("Coca Lata 350"));
    // Estado de cada linha pela classe (a borda da esquerda e o estado).
    assert.equal(rowOf(view, "X-Burger").className, "is-linked");
    assert.equal(rowOf(view, "Coca-Cola Lata").className, "is-unlinked");
    assert.equal(rowOf(view, "Produto velho").className, "is-inactive");
    assert.ok(
      rowOf(view, "Coca-Cola Lata").textContent.includes(
        prefix + "prepare.menu.noStation",
      ),
    );
    assert.equal(
      rowOf(view, "X-Burger").textContent.includes(
        prefix + "prepare.menu.noStation",
      ),
      false,
    );
    assert.equal(button(view, "setup.openOperation"), undefined);
    assert.equal(
      view.calls.some(({ method }) =>
        /DataHealth|sync|catalog|finance|Reconciliation|mapIntegration/i.test(
          String(method),
        ),
      ),
      false,
    );
  } finally {
    await view.cleanup();
  }
});

test("linking a held item sends the iFood name and code with the held issue", async () => {
  const { view, saves } = await preparationSetup();
  try {
    const select = view.element.querySelector(".ifood-prepare-held select");
    await input(select, "p-burger");
    // O produto escolhido ja tem vinculo: a tela avisa que troca.
    assert.ok(
      view.element.textContent.includes(prefix + "prepare.held.replaceWarning"),
    );
    await click(
      view.element.querySelector(".ifood-prepare-held button.cust-primary"),
    );
    await waitFor(() => saves.length === 1);
    assert.deepEqual(saves[0], {
      publicId: "connection-fixture",
      body: {
        links: [
          {
            productId: "p-burger",
            partnerName: "Coca Lata 350",
            partnerCode: "9981",
          },
        ],
        reason: prefix + "prepare.reason.default",
        issueId: "issue-1",
      },
    });
    await waitFor(() =>
      view.element.textContent.includes(prefix + "prepare.notice.resolved"),
    );
  } finally {
    await view.cleanup();
  }
});

test("editing a row saves one link; unlink archives with the reason", async () => {
  const { view, saves, unlinks } = await preparationSetup();
  try {
    const row = rowOf(view, "X-Burger");
    const [nameInput, codeInput] = row.querySelectorAll("input");
    assert.equal(nameInput.value, "X Burger da Casa");
    assert.equal(codeInput.value, "1042");
    await input(nameInput, "X Burger Casa");
    assert.equal(rowOf(view, "X-Burger").className, "is-changed");
    await click(
      [...rowOf(view, "X-Burger").querySelectorAll("button")].find((node) =>
        node.textContent.includes(prefix + "prepare.menu.save"),
      ),
    );
    await waitFor(() => saves.length === 1);
    assert.deepEqual(saves[0].body, {
      links: [
        {
          productId: "p-burger",
          partnerName: "X Burger Casa",
          partnerCode: "1042",
        },
      ],
      reason: prefix + "prepare.reason.default",
    });

    await click(
      [...rowOf(view, "X-Burger").querySelectorAll("button")].find((node) =>
        node.textContent.includes(prefix + "prepare.menu.unlink"),
      ),
    );
    await waitFor(() => unlinks.length === 1);
    assert.deepEqual(unlinks[0], {
      publicId: "connection-fixture",
      productId: "p-burger",
      body: { reason: prefix + "prepare.reason.default" },
    });
  } finally {
    await view.cleanup();
  }
});

test("same-name linking skips repeated names and confirms before sending", async () => {
  const { view, saves } = await preparationSetup();
  try {
    // Suco e SUCO repetem o nome: ficam de fora. So a Coca e candidata.
    await click(button(view, "prepare.menu.bulk"));
    assert.equal(saves.length, 0, "nada sai antes de confirmar");
    assert.ok(
      view.element.textContent.includes(prefix + "prepare.menu.bulkSkipped"),
    );
    await click(button(view, "prepare.menu.confirm"));
    await waitFor(() => saves.length === 1);
    assert.deepEqual(saves[0].body.links, [
      { productId: "p-coca", partnerName: "Coca-Cola Lata", partnerCode: null },
    ]);
  } finally {
    await view.cleanup();
  }
});

test("a short reason blocks every write", async () => {
  const { view, saves } = await preparationSetup();
  try {
    await input(
      [...view.element.querySelectorAll(".ifood-prepare-reason input")][0],
      "curto",
    );
    assert.ok(
      view.element.textContent.includes(prefix + "prepare.reason.tooShort"),
    );
    for (const node of view.element.querySelectorAll(
      ".ifood-prepare-table button, .ifood-prepare-held button",
    )) {
      assert.equal(node.disabled, true, node.textContent);
    }
    assert.equal(saves.length, 0);
  } finally {
    await view.cleanup();
  }
});

test("an iFood item that belongs to another product names that product", async () => {
  class FakeApiError extends Error {
    constructor(message, status, payload) {
      super(message);
      this.status = status;
      this.payload = payload;
      this.kind = "http";
    }
  }
  const { view } = await preparationSetup({
    stubs: { "../../lib/api-error": { ApiError: FakeApiError } },
    handlers: {
      saveIntegrationProductLinks: () => {
        throw new FakeApiError("conflict", 409, {
          code: "INTEGRATION_PRODUCT_LINK_TAKEN",
          productName: "Suco",
        });
      },
    },
  });
  try {
    await click(
      [...rowOf(view, "Coca-Cola Lata").querySelectorAll("button")].find(
        (node) => node.textContent.includes(prefix + "prepare.menu.link"),
      ),
    );
    await waitFor(() => view.element.querySelector(".ifood-prepare-error"));
    assert.equal(
      view.element.querySelector(".ifood-prepare-error").textContent,
      prefix + "prepare.errors.takenBy",
    );
  } finally {
    await view.cleanup();
  }
});

// "Criar produto e vincular" (07/11/2026): item retido que nao existe aqui
// vira produto na categoria da marca, com o nome do iFood, e ja sai vinculado.
const createOpen = (view) =>
  [...view.element.querySelectorAll(".ifood-prepare-held button")].find(
    (node) => node.textContent.includes(prefix + "prepare.create.open"),
  );
const createPanel = (view) =>
  view.element.querySelector(".ifood-prepare-held .ifood-prepare-create");
const createSubmit = (view) =>
  [...createPanel(view).querySelectorAll("button")].find((node) =>
    node.textContent.includes(prefix + "prepare.create.submit"),
  );

test("creating a product from a held item sends category, price in cents and the reason, then reloads", async () => {
  const creates = [];
  let reads = 0;
  const { view, saves } = await preparationSetup({
    handlers: {
      integrationProductLinks: () => {
        reads += 1;
        return creates.length > 0
          ? { ...linksFixture(), held: [], summary: { linked: 2, held: 0 } }
          : linksFixture();
      },
      createIntegrationProductFromHeld: (_token, publicId, body) => {
        creates.push({ publicId, body });
        return {
          productId: "p-novo",
          productName: "Coca Lata 350",
          saved: 1,
          unchanged: 0,
          archived: 0,
          resolvedIssues: 1,
        };
      },
    },
  });
  try {
    assert.equal(createPanel(view), null, "o painel so abre no clique");
    await click(createOpen(view));
    const panel = createPanel(view);
    assert.ok(panel, "abre dentro do proprio item, sem modal");
    assert.equal(panel.getAttribute("role"), "group");
    assert.ok(panel.textContent.includes(prefix + "prepare.create.lead"));
    // Sem categoria escolhida, nada sai.
    assert.equal(createSubmit(view).disabled, true);
    await input(panel.querySelector("select"), "cat-bebidas");
    await input(panel.querySelector(".ifood-prepare-price input"), "25,90");
    assert.equal(createSubmit(view).disabled, false);
    const readsBefore = reads;
    await click(createSubmit(view));
    await waitFor(() => creates.length === 1);
    assert.deepEqual(creates[0], {
      publicId: "connection-fixture",
      body: {
        issueId: "issue-1",
        categoryId: "cat-bebidas",
        priceCents: 2590,
        reason: prefix + "prepare.reason.default",
      },
    });
    // O nome nunca sai do cliente: o servidor le da pendencia.
    assert.equal("partnerName" in creates[0].body, false);
    assert.equal(saves.length, 0, "criar nao passa pelo PUT de vinculos");
    await waitFor(() =>
      view.element.textContent.includes(prefix + "prepare.create.done"),
    );
    await waitFor(() => reads > readsBefore);
    await waitFor(() => view.element.querySelector(".ifood-prepare-held") === null);
  } finally {
    await view.cleanup();
  }
});

test("an invalid price stays in the held item and sends nothing", async () => {
  const creates = [];
  const { view } = await preparationSetup({
    handlers: {
      createIntegrationProductFromHeld: (_token, _publicId, body) => {
        creates.push(body);
        return {};
      },
    },
  });
  try {
    await click(createOpen(view));
    await input(createPanel(view).querySelector("select"), "cat-lanches");
    await input(
      createPanel(view).querySelector(".ifood-prepare-price input"),
      "dez reais",
    );
    await click(createSubmit(view));
    const error = createPanel(view).querySelector(
      ".ifood-prepare-create-error",
    );
    assert.equal(error?.getAttribute("role"), "alert");
    assert.equal(error.textContent, "common.moneyInput.format");
    assert.equal(
      view.element.querySelector(".ifood-prepare > .ifood-prepare-error"),
      null,
      "o erro do criar fica no item, nao no topo",
    );
    assert.equal(creates.length, 0);
    // Cancelar fecha o painel e devolve o botao.
    await click(
      [...createPanel(view).querySelectorAll("button")].find((node) =>
        node.textContent.includes(prefix + "prepare.create.cancel"),
      ),
    );
    assert.equal(createPanel(view), null);
    assert.ok(createOpen(view));
  } finally {
    await view.cleanup();
  }
});

test("a product with the same name answers inside the held item with the way out", async () => {
  class FakeApiError extends Error {
    constructor(message, status, payload) {
      super(message);
      this.status = status;
      this.payload = payload;
      this.kind = "http";
    }
  }
  const { view } = await preparationSetup({
    stubs: { "../../lib/api-error": { ApiError: FakeApiError } },
    handlers: {
      createIntegrationProductFromHeld: () => {
        throw new FakeApiError("conflict", 409, {
          message: "Já existe um produto com esse nome",
        });
      },
    },
  });
  try {
    await click(createOpen(view));
    await input(createPanel(view).querySelector("select"), "cat-bebidas");
    await input(
      createPanel(view).querySelector(".ifood-prepare-price input"),
      "7,00",
    );
    await click(createSubmit(view));
    await waitFor(() =>
      createPanel(view)?.querySelector(".ifood-prepare-create-error"),
    );
    assert.equal(
      createPanel(view).querySelector(".ifood-prepare-create-error")
        .textContent,
      prefix + "prepare.create.nameTaken",
    );
  } finally {
    await view.cleanup();
  }
});

test("without product.manage, or without a brand category, the held item offers no product creation", async () => {
  const noManage = await preparationSetup({
    stubs: {
      "../../auth/permissions": {
        usePermissions: () => ({
          can: (permission) => permission !== "product.manage",
        }),
      },
    },
  });
  try {
    assert.equal(createOpen(noManage.view), undefined);
    // O vincular a produto existente continua.
    assert.ok(
      noManage.view.element.querySelector(
        ".ifood-prepare-held button.cust-primary",
      ),
    );
  } finally {
    await noManage.view.cleanup();
  }

  const noCategories = await preparationSetup({
    handlers: {
      integrationProductLinks: () => ({ ...linksFixture(), categories: [] }),
    },
  });
  try {
    assert.equal(createOpen(noCategories.view).disabled, true);
    assert.ok(
      noCategories.view.element.textContent.includes(
        prefix + "prepare.create.noCategories",
      ),
    );
  } finally {
    await noCategories.view.cleanup();
  }
});

test("the preparation panel needs the exact orders flag and settings.manage", async () => {
  for (const context of [
    { ...pilotContext, releaseCapabilities: { IFOOD_ORDERS_ENABLED: false } },
    { ...pilotContext, releaseCapabilities: { IFOOD_ORDERS_ENABLED: "true" } },
    { ...pilotContext, releaseCapabilities: {} },
    { ...pilotContext, permissions: ["settings.view", "order.view"] },
  ]) {
    const allowed = sectionAllowsAction(
      "integrations",
      "integration-orders-prepare",
      context,
    );
    assert.equal(allowed, false, JSON.stringify(context));
    const view = await setup({
      rows: [connection],
      props: { canPrepareOrders: allowed },
    });
    try {
      assert.equal(view.element.querySelector(".ifood-prepare"), null);
      assert.equal(
        view.calls.some(({ method }) => method === "integrationProductLinks"),
        false,
      );
    } finally {
      await view.cleanup();
    }
  }
  // Com o gate, mas conexao encerrada: nada a preparar.
  const closed = await setup({
    rows: [{ ...connection, status: "DISCONNECTED" }],
    props: { canPrepareOrders: true },
  });
  try {
    assert.equal(closed.element.querySelector(".ifood-prepare"), null);
  } finally {
    await closed.cleanup();
  }
});

test("same-name candidates use the server's name normalization and never steal a linked name", () => {
  // Mesma chave que `productNameKey` no servidor, sem o prefixo "nome:".
  assert.equal(partnerNameKey("  Açaí   da CASA "), "acai da casa");
  const data = linksFixture();
  data.products.push({
    id: "p-copia",
    name: "x burger  DA casa",
    sku: null,
    isActive: true,
    hasKitchenStation: true,
    link: null,
  });
  data.otherLinks.push({
    id: "map-9",
    productId: "p-fora",
    partnerName: "Água",
    partnerCode: null,
    linkedAt: "2026-09-25T12:00:00.000Z",
  });
  data.products.push({
    id: "p-agua",
    name: "Agua",
    sku: null,
    isActive: true,
    hasKitchenStation: true,
    link: null,
  });
  const { ready, skipped } = sameNameCandidates(data);
  assert.deepEqual(
    ready.map(({ id }) => id),
    ["p-coca"],
  );
  // Suco + SUCO (repetidos), a copia do nome ja vinculado e a Agua de outro
  // vinculo fora da lista. O inativo nem entra na conta.
  assert.equal(skipped, 4);
});

/* ------------------------------------------ passo a passo do piloto (25/09) */

const journeySteps = (view) => [
  ...view.element.querySelectorAll(".ifood-journey-steps > li"),
];
const journeyStates = (view) =>
  journeySteps(view).map((step) => step.className);
const savedAuthority = {
  ...defaultAuthority,
  isDefault: false,
  authorityMode: "RESTAURANT_OS_SOR",
  ownsOrderLifecycle: true,
  ownsKitchenTickets: true,
  reason: "Piloto de pedidos do iFood",
  updatedAt: "2026-09-25T12:00:00.000Z",
  effects: {
    ...defaultAuthority.effects,
    mayMaterializeOrder: true,
    mayCreateKitchenTickets: true,
    mayCommandProvider: true,
    decisionReason: "authority_restaurant_os_sor",
  },
};

test("o passo a passo mostra os seis passos, a barra e quem faz o proximo", async () => {
  const view = await setup({ rows: [connection] });
  try {
    const bar = view.element.querySelector(
      '.ifood-journey [role="progressbar"]',
    );
    assert.equal(bar.getAttribute("aria-valuemin"), "0");
    assert.equal(bar.getAttribute("aria-valuemax"), "6");
    assert.equal(bar.getAttribute("aria-valuenow"), "1");
    assert.equal(bar.querySelectorAll("span").length, 6);
    assert.deepEqual(journeyStates(view), [
      "is-done",
      "is-current",
      "is-unknown",
      "is-unknown",
      "is-todo",
      "is-todo",
    ]);
    const steps = journeySteps(view);
    // O proximo passo diz quem faz: a loja, no Portal do Parceiro.
    assert.ok(
      steps[1].textContent.includes(prefix + "onboarding.journey.owner.store"),
    );
    assert.ok(
      steps[1].textContent.includes(
        prefix + "onboarding.journey.authorization.pending",
      ),
    );
    // Passo feito nao repete quem faz.
    assert.equal(steps[0].querySelector(".ifood-journey-owner"), null);
    // Sem o piloto ligado, autoridade e cardapio dizem por que nao aparecem.
    assert.ok(
      steps[2].textContent.includes(prefix + "onboarding.journey.pilotOff"),
    );
    // E nada de ler autoridade ou vinculos fora do gate do piloto.
    assert.equal(
      view.calls.some(({ method }) =>
        /Authority|ProductLinks/.test(String(method)),
      ),
      false,
    );
  } finally {
    await view.cleanup();
  }

  const noProfile = await setup({
    rows: [connection],
    props: { ordersPilot: true },
  });
  try {
    // Piloto ligado, perfil sem settings.manage: diz onde e por quem se faz.
    assert.ok(
      journeySteps(noProfile)[2].textContent.includes(
        prefix + "onboarding.journey.elsewhere",
      ),
    );
  } finally {
    await noProfile.cleanup();
  }
});

test("verificar acesso avanca o passo a passo, e a recusa gravada diz o motivo", async () => {
  const view = await setup({ rows: [connection] });
  try {
    await click(button(view, "setup.verify"));
    await waitFor(() => journeyStates(view)[1] === "is-done");
    assert.ok(
      journeySteps(view)[1].textContent.includes(
        prefix + "onboarding.accessChecked",
      ),
    );
    assert.equal(
      view.element
        .querySelector('.ifood-journey [role="progressbar"]')
        .getAttribute("aria-valuenow"),
      "2",
    );
  } finally {
    await view.cleanup();
  }

  const refused = await setup({
    rows: [
      {
        ...connection,
        lastHealthAt: "2026-09-25T14:00:00.000Z",
        lastErrorCode: "IFOOD_MERCHANT_NOT_OWNED",
      },
    ],
  });
  try {
    assert.equal(journeyStates(refused)[1], "is-blocked");
    assert.ok(
      journeySteps(refused)[1].textContent.includes(
        prefix + "onboarding.journey.authorization.notOwned",
      ),
    );
  } finally {
    await refused.cleanup();
  }
});

test("com o piloto ligado, autoridade e item retido entram no passo a passo sem leitura dobrada", async () => {
  const { view } = await preparationSetup({
    handlers: { fetchIntegrationAuthority: () => savedAuthority },
  });
  try {
    await waitFor(() => journeyStates(view)[2] === "is-done");
    const steps = journeySteps(view);
    // Autoridade gravada abrindo o pedido e a comanda.
    assert.ok(
      steps[2].textContent.includes(
        prefix + "onboarding.journey.authority.done",
      ),
    );
    // Um item retido trava o cardapio, mesmo com um vinculo feito.
    assert.equal(journeyStates(view)[3], "is-blocked");
    assert.ok(
      steps[3].textContent.includes(prefix + "onboarding.journey.menu.held"),
    );
    // A liberacao nao espera o MaWall enquanto a loja nao terminou.
    assert.equal(journeyStates(view)[4], "is-todo");
    // O passo a passo e o preparo dividem as mesmas leituras.
    for (const method of [
      "fetchIntegrationAuthority",
      "integrationProductLinks",
    ]) {
      assert.equal(
        view.calls.filter((call) => call.method === method).length,
        1,
        `${method} lido mais de uma vez`,
      );
    }
  } finally {
    await view.cleanup();
  }
});

test("conexao viva so diz que esta recebendo com leitura recente do iFood", async () => {
  const fresh = new Date(Date.now() - 60_000).toISOString();
  const reading = await setup({
    rows: [{ ...connection, status: "ACTIVE", lastSuccessfulSyncAt: fresh }],
    props: { canManage: true },
  });
  try {
    const states = journeyStates(reading);
    assert.equal(states[4], "is-done");
    assert.equal(states[5], "is-done");
    assert.ok(
      journeySteps(reading)[5].textContent.includes(
        prefix + "onboarding.journey.orders.done",
      ),
    );
  } finally {
    await reading.cleanup();
  }

  const silent = await setup({
    rows: [{ ...connection, status: "ACTIVE", lastSuccessfulSyncAt: null }],
    props: { canManage: true },
  });
  try {
    assert.equal(journeyStates(silent)[5], "is-waiting");
    assert.ok(
      journeySteps(silent)[5].textContent.includes(
        prefix + "onboarding.journey.orders.waiting",
      ),
    );
    assert.equal(
      journeySteps(silent)[5].textContent.includes(
        prefix + "onboarding.journey.orders.done",
      ),
      false,
    );
  } finally {
    await silent.cleanup();
  }
});

test("conexao encerrada nao mostra passo a passo", async () => {
  const view = await setup({
    rows: [{ ...connection, status: "DISCONNECTED" }],
  });
  try {
    assert.equal(view.element.querySelector(".ifood-journey"), null);
    assert.ok(
      view.element.textContent.includes(
        prefix + "onboarding.disconnectedTitle",
      ),
    );
  } finally {
    await view.cleanup();
  }
});

test("modulo Merchant recusado: o acesso espera, a loja confirmada fica feita, e o atalho do console e so do super-admin", async () => {
  const refused = await setup({
    rows: [
      {
        ...connection,
        lastHealthAt: "2026-09-26T09:00:00.000Z",
        lastErrorCode: "IFOOD_MERCHANT_MODULE_REFUSED",
      },
    ],
  });
  try {
    assert.equal(journeyStates(refused)[1], "is-waiting");
    assert.ok(
      journeySteps(refused)[1].textContent.includes(
        prefix + "onboarding.journey.authorization.moduleRefused",
      ),
    );
    // Sem acesso ao console, nenhum atalho para o grant.
    assert.equal(refused.element.querySelector(".ifood-journey-steps a"), null);
  } finally {
    await refused.cleanup();
  }

  const confirmed = await setup({
    rows: [
      {
        ...connection,
        status: "ACTIVE",
        lastErrorCode: "IFOOD_MERCHANT_MODULE_REFUSED",
        merchantAuthorizationConfirmedAt: "2026-09-26T10:00:00.000Z",
      },
    ],
    props: { canManage: true },
  });
  try {
    assert.equal(journeyStates(confirmed)[1], "is-done");
    assert.ok(
      journeySteps(confirmed)[1].textContent.includes(
        prefix + "onboarding.journey.authorization.confirmed",
      ),
    );
  } finally {
    await confirmed.cleanup();
  }

  // Super-admin com o piloto ligado: o atalho para a aba de grants da conta,
  // pelo mesmo caminho que a rota do console reconhece.
  const admin = await setup({
    rows: [connection],
    props: { ordersPilot: true },
    user: { id: "root", tenantId: "tenant 1", isSuperAdmin: true },
  });
  try {
    const link = journeySteps(admin)[4].querySelector("a");
    assert.equal(
      link?.getAttribute("href"),
      platformTenantTabPath("tenant 1", "ifood-orders"),
    );
    assert.ok(
      link.textContent.includes(prefix + "onboarding.journey.release.console"),
    );
    // So o passo da liberacao tem o atalho.
    assert.equal(
      admin.element.querySelectorAll(".ifood-journey-steps a").length,
      1,
    );
  } finally {
    await admin.cleanup();
  }

  // Sem o piloto ligado nao ha aba; e `isSuperAdmin` como texto nao abre nada.
  for (const [props, user] of [
    [{}, { id: "root", tenantId: "tenant-1", isSuperAdmin: true }],
    [
      { ordersPilot: true },
      { id: "u", tenantId: "tenant-1", isSuperAdmin: "true" },
    ],
  ]) {
    const denied = await setup({ rows: [connection], props, user });
    try {
      assert.equal(
        denied.element.querySelector(".ifood-journey-steps a"),
        null,
      );
    } finally {
      await denied.cleanup();
    }
  }
});

test("usar o padrao do piloto confirma antes e grava a matriz fixa pelo PUT de sempre", async () => {
  const bodies = [];
  let policy = defaultAuthority;
  // O mesmo dialogo nativo do "Desconectar": a primeira resposta e "nao".
  const originalConfirm = window.confirm;
  const answers = [false, true];
  const asked = [];
  window.confirm = (message) => {
    asked.push(message);
    return answers.shift();
  };
  const { view } = await preparationSetup({
    handlers: {
      fetchIntegrationAuthority: () => policy,
      saveIntegrationAuthority: (_token, publicId, body) => {
        bodies.push({ publicId, body });
        policy = savedAuthority;
        return savedAuthority;
      },
    },
  });
  try {
    const pilot = () =>
      view.element.querySelector(".integration-authority") &&
      button(view, "prepare.authority.pilot");
    await waitFor(() => pilot());
    // Recusar a confirmacao nao grava nada.
    await click(pilot());
    assert.deepEqual(asked, [prefix + "prepare.authority.pilot?"]);
    assert.equal(bodies.length, 0);
    await click(pilot());
    await waitFor(() => bodies.length === 1);
    assert.deepEqual(bodies[0], {
      publicId: "connection-fixture",
      body: {
        authorityMode: "RESTAURANT_OS_SOR",
        ownsOrderLifecycle: true,
        ownsStockEffects: false,
        ownsKitchenTickets: true,
        ownsBilling: false,
        ownsFiscal: false,
        reason: "Padrão do piloto",
        expectedUpdatedAt: null,
      },
    });
    await waitFor(() =>
      view.element.textContent.includes(prefix + "authority.saved"),
    );
    // A matriz e relida (invalidacao) e, gravada, o botao some.
    await waitFor(
      () =>
        view.calls.filter(
          ({ method }) => method === "fetchIntegrationAuthority",
        ).length >= 2,
    );
    await waitFor(() => !pilot());
  } finally {
    window.confirm = originalConfirm;
    await view.cleanup();
  }

  // Politica ja decidida: nada de botao.
  const decided = await preparationSetup({
    handlers: { fetchIntegrationAuthority: () => savedAuthority },
  });
  try {
    await waitFor(() => journeyStates(decided.view)[2] === "is-done");
    assert.equal(button(decided.view, "prepare.authority.pilot"), undefined);
  } finally {
    await decided.view.cleanup();
  }
});
