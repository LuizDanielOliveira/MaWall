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
import { sectionAllowsAction, sectionAllowsQuery } from "./section-access.js";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key, options) => options?.defaultValue ?? key;

async function setup({
  permissions = ["settings.view", "settings.manage"],
  flag = false,
  fail = false,
} = {}) {
  const calls = [];
  let canRead = permissions.includes("settings.view");
  let failRead = fail;
  const api = new Proxy(
    {},
    {
      get(_target, method) {
        return async () => {
          calls.push(method);
          assert.equal(
            method,
            "integrationReadiness",
            "read-only route must not call any management API",
          );
          if (failRead) throw new Error("readiness unavailable");
          return {
            readyCount: 0,
            totalCount: 2,
            items: [
              {
                key: "catalog_published",
                title: "Catalog blocked",
                detail: "Publish remains disabled",
                status: "BLOCKED",
                owner: "MERCHANT",
              },
              {
                key: "ifood_application_review",
                title: "Application review",
                detail: "Awaiting provider approval",
                status: "ACTION_REQUIRED",
                owner: "MERCHANT",
              },
            ],
          };
        };
      },
    },
  );
  const permissionStub = {
    usePermissions: () => ({
      can: (permission) => permission === "settings.view" && canRead,
    }),
  };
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
          throw new Error("write portal mounted in read-only mode");
        },
      },
      "../../auth/permissions": permissionStub,
      "../auth/permissions": permissionStub,
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  // Existing configuration in the shared cache must not make the write surface mount.
  client.setQueryData(
    ["integrations", "connections"],
    [{ id: "cached-provider", displayName: "Private configuration" }],
  );
  const context = {
    permissions,
    releaseCapabilities: { INTEGRATION_WRITES_ENABLED: flag },
  };
  const props = {
    token: "local-fixture-token",
    canViewReadiness: sectionAllowsQuery(
      "integrations",
      "integration-readiness",
      context,
    ),
    canManage: sectionAllowsAction(
      "integrations",
      "integration-manage",
      context,
    ),
    canPublishMenu: sectionAllowsAction(
      "integrations",
      "catalog-publish",
      context,
    ),
    experience: "hub-v2",
    initialIntegrationPublicId: "cached-provider",
    initialIntegrationTab: "configuration",
  };
  const view = await mount(IntegrationCenter, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    calls,
    props,
    allowRead: (value) => {
      canRead = value;
    },
    allowResponse: () => {
      failRead = false;
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("disabled write capability mounts only the real read-only readiness query and panel", async () => {
  const view = await setup();
  try {
    await waitFor(() => view.element.textContent.includes("Catalog blocked"));
    assert.deepEqual(view.calls, ["integrationReadiness"]);
    assert.ok(view.element.textContent.includes("Awaiting provider approval"));
    assert.equal(
      view.element.textContent.includes("Private configuration"),
      false,
    );
    assert.equal(
      view.element.querySelectorAll("button,input,select,textarea").length,
      0,
      "no configuration, mutation, or dead anchor controls",
    );
    assert.equal(
      view.element.querySelectorAll(".integration-readiness").length,
      1,
    );
    // Permission revocation hides cached readiness, not merely future requests.
    view.allowRead(false);
    await view.render({ ...view.props, canViewReadiness: false });
    assert.equal(view.element.querySelector(".integration-readiness"), null);
    assert.equal(
      view.element.textContent.includes("Awaiting provider approval"),
      false,
    );
    assert.deepEqual(view.calls, ["integrationReadiness"]);
  } finally {
    await view.cleanup();
  }
});

test("settings.view alone reads readiness even with writes enabled but never lists providers", async () => {
  const view = await setup({ permissions: ["settings.view"], flag: true });
  try {
    await waitFor(() => view.element.textContent.includes("Catalog blocked"));
    assert.deepEqual(view.calls, ["integrationReadiness"]);
    assert.equal(
      view.element.querySelectorAll("button,input,select,textarea").length,
      0,
    );
  } finally {
    await view.cleanup();
  }
});

test("missing settings.view does not mount a diagnostic or request data", async () => {
  const view = await setup({ permissions: ["settings.manage"], flag: true });
  try {
    assert.deepEqual(view.calls, []);
    assert.equal(view.element.querySelector(".integration-readiness"), null);
    assert.ok(view.element.textContent.includes("common.accessRestricted"));
  } finally {
    await view.cleanup();
  }
});

test("readiness failure retries only the read endpoint and preserves blocked authority", async () => {
  const view = await setup({ fail: true });
  try {
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    view.allowResponse();
    await click(view.element.querySelector("button"));
    await waitFor(() => view.element.textContent.includes("Catalog blocked"));
    assert.deepEqual(view.calls, [
      "integrationReadiness",
      "integrationReadiness",
    ]);
    assert.equal(
      view.element.querySelectorAll("button,input,select,textarea").length,
      0,
    );
  } finally {
    await view.cleanup();
  }
});
