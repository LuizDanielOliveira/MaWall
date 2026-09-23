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
const { createInstance } = require("i18next");
const keys = [
  "ifood_application_review",
  "ifood_merchant_authorization",
  "ifood_runtime",
  "connection_active",
  "polling_recent",
  "catalog_published",
  "orders_awaiting_reprocess",
  "products_unmapped",
  "commission_configured",
  "finance_reconciliation",
  "finance_homologation_header",
  "cancellation_reasons",
  "disputes_pending",
  "homologation_order",
  "homologation_logistics",
  "homologation_financial",
  "client_secret_rotation",
  "webhook_public_url",
  "widget_configured",
];
const neutralKeys = [
  "connection_active",
  "catalog_published",
  "products_unmapped",
  "commission_configured",
  "orders_awaiting_reprocess",
  "widget_configured",
];

function fixture() {
  return {
    readyCount: 3,
    totalCount: 19,
    items: keys.map((key, index) => ({
      key,
      title: key,
      detail: `SERVER DETAIL ${key}`,
      status: index < 3 ? "UNKNOWN" : index < 6 ? "READY" : "ACTION_REQUIRED",
      owner: index % 2 ? "MERCHANT" : "SYSTEM",
      evidence: { observed: index, fixtureOnly: true },
    })),
  };
}

async function setup(locale, payload, readOnly = true) {
  const catalog = loadComponent(
    `i18n/locales/parts/${locale}.integrations.ts`,
  ).default;
  const i18n = createInstance();
  await i18n.init({
    lng: locale,
    resources: { [locale]: { translation: catalog } },
    interpolation: { escapeValue: false },
  });
  const calls = [];
  const { IntegrationReadinessPanel } = loadComponent(
    "components/integrations/IntegrationReadinessPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: i18n.t.bind(i18n) }) },
      "../../auth/permissions": { usePermissions: () => ({ can: () => true }) },
      "../auth/permissions": { usePermissions: () => ({ can: () => true }) },
      "./api": {
        api: {
          integrationReadiness: async () => {
            calls.push("readiness");
            return payload;
          },
        },
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = await mount(
    IntegrationReadinessPanel,
    { token: "local-fixture", readOnly },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(
    () =>
      view.element.querySelectorAll(".integration-readiness-item").length ===
      payload.items.length,
  );
  return {
    ...view,
    copy: catalog.integrations.center.readiness,
    calls,
    t: i18n.t.bind(i18n),
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: read-only copy preserves every server item, status, evidence and score`, async () => {
    const payload = fixture();
    const before = structuredClone(payload);
    const view = await setup(locale, payload);
    try {
      assert.deepEqual(view.calls, ["readiness"]);
      assert.deepEqual(payload, before);
      assert.ok(
        view.element.textContent.includes(view.copy.readOnly.scopeNote),
      );
      assert.ok(view.element.textContent.includes(view.copy.readOnly.subtitle));
      assert.equal(
        view.element.querySelector(".integration-readiness-score").textContent,
        view.t("integrations.center.readiness.readOnly.score", {
          ready: 3,
          total: 19,
        }),
      );
      const rows = [
        ...view.element.querySelectorAll(".integration-readiness-item"),
      ];
      assert.equal(rows.length, 19);
      rows.forEach((row, index) => {
        const item = payload.items[index];
        assert.equal(
          row.querySelector(".integration-readiness-chip").textContent,
          view.copy.status[item.status],
        );
        assert.equal(
          row.querySelector(".integration-readiness-owner").textContent,
          view.copy.owner[item.owner],
        );
        assert.ok(row.textContent.includes(`observed: ${index}`));
        assert.ok(row.textContent.includes("fixtureOnly: true"));
        if (neutralKeys.includes(item.key)) {
          assert.equal(
            row.querySelector("p").textContent,
            view.copy.items[item.key].readOnlyDetail,
          );
        }
      });
      assert.equal(view.element.querySelectorAll("button").length, 0);
      assert.equal(
        view.element.textContent.includes(view.copy.next.allReady),
        false,
      );
    } finally {
      await view.cleanup();
    }
  });

  test(`${locale}: state-specific detail takes precedence in the lead item and full list`, async () => {
    const payload = fixture();
    const connection = payload.items.find(
      (item) => item.key === "connection_active",
    );
    connection.status = "BLOCKED";
    connection.detailCode = "new_server_state";
    connection.detail = "EXACT STATE DETAIL FROM SERVER";
    payload.readyCount = 2;
    const app = payload.items.find(
      (item) => item.key === "ifood_application_review",
    );
    app.detailCode = "unknown";
    const view = await setup(locale, payload);
    try {
      assert.equal(
        view.element.querySelector(".integration-readiness-next > p")
          .textContent,
        connection.detail,
      );
      const rows = view.element.querySelectorAll(".integration-readiness-item");
      assert.equal(rows[3].querySelector("p").textContent, connection.detail);
      assert.equal(
        rows[0].querySelector("p").textContent,
        view.copy.items.ifood_application_review.details.unknown,
      );
      assert.ok(
        view.element.textContent.includes(view.copy.readOnly.nextLabel),
      );
    } finally {
      await view.cleanup();
    }
  });

  test(`${locale}: neutral wording stays read-only and all-ready does not claim production approval`, async () => {
    const payload = fixture();
    const management = await setup(locale, payload, false);
    try {
      assert.equal(
        management.element.textContent.includes(
          management.copy.readOnly.scopeNote,
        ),
        false,
      );
      assert.ok(
        management.element.textContent.includes(
          management.copy.items.connection_active.detail,
        ),
      );
      assert.ok(
        management.element.textContent.includes(
          management.copy.items.catalog_published.detail,
        ),
      );
    } finally {
      await management.cleanup();
    }
    payload.items.forEach((item) => {
      item.status = "READY";
    });
    payload.readyCount = 19;
    const readonly = await setup(locale, payload);
    try {
      assert.ok(
        readonly.element.textContent.includes(readonly.copy.readOnly.allReady),
      );
      assert.equal(
        readonly.element.textContent.includes(readonly.copy.next.allReady),
        false,
      );
      assert.equal(
        readonly.element.querySelectorAll(".integration-readiness-item").length,
        19,
      );
    } finally {
      await readonly.cleanup();
    }
  });
}
