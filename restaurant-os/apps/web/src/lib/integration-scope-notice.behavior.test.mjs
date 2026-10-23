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
const { createInstance } = require("i18next");
const connection = {
  publicId: "scope-notice-connection",
  provider: "ifood",
  displayName: "Loja de teste",
  status: "DRAFT",
  mode: "READ_ONLY",
  adapterVersion: "1",
  hasSecret: false,
  executionRevision: 1,
  externalAccountRef: null,
  config: {},
};

// Exercise the real management component and React Query boundary, with only
// local read fixtures. No provider request or mutation is available in this test.
async function setup({ locale, selected, ifoodManagementOnly }) {
  const core = loadComponent(`i18n/locales/${locale}.ts`).default;
  const integrations = loadComponent(
    `i18n/locales/parts/${locale}.integrations.ts`,
  ).default;
  const i18n = createInstance();
  await i18n.init({
    lng: locale,
    fallbackLng: false,
    resources: { [locale]: { translation: { ...core, ...integrations } } },
    interpolation: { escapeValue: false },
  });
  const t = i18n.t.bind(i18n);
  const calls = [];
  const unexpected = [];
  const handlers = {
    integrationProviders: () => [
      { provider: "ifood", mode: "READ_ONLY", capabilities: ["settings"] },
    ],
    integrationConnections: () => (selected ? [connection] : []),
    integrationDataHealth: () => [],
    integrationReadiness: () => ({ readyCount: 0, totalCount: 0, items: [] }),
  };
  const api = new Proxy(
    {},
    {
      get(_target, method) {
        return async (...args) => {
          calls.push({ method, args });
          if (!Object.hasOwn(handlers, method)) {
            unexpected.push(method);
            throw new Error(`Unexpected request: ${String(method)}`);
          }
          return handlers[method](...args);
        };
      },
    },
  );
  const formatting = loadComponent("ui/formatters.ts", {
    "../i18n": { language: locale, t },
  });
  formatting.configureFormatting({
    locale,
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  const { IntegrationManagementCenter } = loadComponent(
    "components/integrations/IntegrationManagementCenter.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t, i18n }) },
      "../../lib/api": { api },
      "../../lib/config": { config: {} },
      "../../ui/formatters": formatting,
      "../../auth/permissions": { usePermissions: () => ({ can: () => true }) },
      "./WebhookDeliveryPortal": {
        WebhookDeliveryPortal: () => {
          throw new Error("The webhook portal must not mount in overview");
        },
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  let view;
  try {
    view = await mount(
      IntegrationManagementCenter,
      {
        token: "local-fixture",
        canManage: true,
        canPublishMenu: false,
        experience: "hub-v2",
        ifoodManagementOnly,
        initialIntegrationPublicId: selected ? connection.publicId : null,
        initialIntegrationTab: "overview",
      },
      (child) => React.createElement(QueryClientProvider, { client }, child),
    );
    await waitFor(() => view.element.querySelector(".integration-workspace"));
    if (selected) {
      await waitFor(() => view.element.querySelector(".integration-detail"));
    }
    return {
      ...view,
      t,
      calls,
      unexpected,
      async cleanup() {
        await view.unmount();
        client.clear();
      },
    };
  } catch (error) {
    if (view) await view.unmount();
    client.clear();
    throw error;
  }
}

function assertBefore(before, after, message) {
  assert.ok(before && after, `Missing DOM node: ${message}`);
  assert.ok(
    before.compareDocumentPosition(after) &
      window.Node.DOCUMENT_POSITION_FOLLOWING,
    message,
  );
}

for (const locale of ["pt-BR", "en-US"]) {
  for (const selected of [false, true]) {
    for (const ifoodManagementOnly of [false, true]) {
      test(`release notice is unique and precedes KPIs: ${locale}, selected=${selected}, MRC=${ifoodManagementOnly}`, async () => {
        const view = await setup({ locale, selected, ifoodManagementOnly });
        try {
          const notes = view.element.querySelectorAll(
            ".integration-uncertified",
          );
          assert.equal(
            notes.length,
            1,
            "Every settled workspace has exactly one release notice",
          );
          const note = notes[0];
          assert.equal(note.getAttribute("role"), "note");
          const titleId = note.getAttribute("aria-labelledby");
          assert.ok(titleId);
          const title = view.element.querySelector(`[id="${titleId}"]`);
          assert.ok(title && note.contains(title));
          assert.equal(
            title.textContent,
            view.t(
              selected
                ? "integrations.center.workspace.scopeShort"
                : "integrations.center.uncertified.title",
            ),
          );
          assert.equal(note.classList.contains("is-compact"), selected);
          assert.doesNotMatch(note.textContent, /integrations\.center\./);

          const kpis = view.element.querySelector(".integration-kpis");
          assert.equal(Boolean(kpis), !ifoodManagementOnly);
          if (kpis)
            assertBefore(
              note,
              kpis,
              "The release notice must precede every KPI, including when a connection is selected",
            );
          if (!selected || kpis)
            assertBefore(
              note,
              view.element.querySelector(".integration-head"),
              "The notice must precede the global toolbar when KPIs are available or no connection is selected",
            );
          if (selected) {
            assertBefore(
              note,
              view.element.querySelector(".integration-actions"),
              "Connection actions cannot precede their release notice",
            );
            // Preserve the approved compact MRC composition: the selected store
            // identifies the workspace before the note, with no global KPIs.
            if (ifoodManagementOnly)
              assert.ok(
                view.element
                  .querySelector(".integration-detail")
                  .contains(note),
              );
          }

          const details = note.querySelector("details");
          const summary = details?.querySelector("summary");
          assert.ok(details && summary);
          assert.equal(
            summary.textContent,
            view.t("integrations.center.workspace.scopeDetails"),
          );
          assert.equal(details.open, false);
          await click(summary);
          assert.equal(
            details.open,
            true,
            "The complete scope must remain accessible on demand",
          );
          for (const key of [
            "decision",
            "notHomologated",
            "noCredential",
            "cost",
            "docLink",
          ]) {
            const translated = view.t(`integrations.center.uncertified.${key}`);
            assert.ok(
              translated && !translated.startsWith("integrations.center."),
            );
            assert.ok(
              note.textContent.includes(translated),
              `Missing ${locale} release statement: ${key}`,
            );
          }
          assert.deepEqual(view.unexpected, []);
          assert.ok(
            view.calls.every(({ method }) => method.startsWith("integration")),
          );
        } finally {
          await view.cleanup();
        }
      });
    }
  }
}
