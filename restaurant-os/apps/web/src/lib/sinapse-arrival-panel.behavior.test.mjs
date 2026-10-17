import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const errorModule = loadComponent("lib/api-error.ts");
const rules = {
  waitAtStoreForReadyMaxSec: 900,
  serviceSec: 180,
  pickupSlackSec: 120,
  returnToStore: true,
  stationParallelism: 2,
  prepFallbackMinutes: 15,
  estimateSpeedKmh: 25,
  defaultCapacityUnits: 6,
  defaultMaxStops: 4,
  qualityLimitPolicy: "WARN",
  loadCompatibilityPolicy: "WARN",
  matrixProvider: "OFF",
  matrixDailyElementBudget: 0,
};
const dto = () => ({
  revision: 3,
  source: "BRANCH",
  mode: {
    effective: "OBSERVE",
    limitedBy: "BRANCH",
    env: "ASSIST",
    tenantAssist: true,
    branch: "OBSERVE",
    ceiling: "ASSIST",
    ceilingLimitedBy: null,
  },
  rules: { ...rules },
  defaults: { ...rules },
  matrix: null,
  updatedAt: null,
});

function button(view, name) {
  return [...view.element.querySelectorAll("button")].find(
    (item) => item.textContent.trim() === name,
  );
}
function field(view, label) {
  const node = [...view.element.querySelectorAll("label")].find(
    (item) => item.textContent.trim() === label,
  );
  assert.ok(node, `Missing field label: ${label}`);
  return (
    document.getElementById(node.htmlFor) ||
    node.querySelector("input,textarea,select")
  );
}

async function open(
  context,
  {
    locale = "pt-BR",
    permissions = ["delivery.config.manage"],
    read,
    put,
    couriers = [],
  } = {},
) {
  const { default: catalog } = loadComponent(
    `i18n/locales/parts/${locale}.sinapseConfig.ts`,
  );
  const t = (key, params = {}) => {
    const value = key.split(".").reduce((item, part) => item?.[part], catalog);
    return typeof value === "string"
      ? value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ""))
      : key;
  };
  const calls = [],
    drafts = [];
  let server = dto();
  const apiFetch = async (path, options = {}) => {
    calls.push({ path, ...options });
    if (path === "/delivery/sinapse/config") {
      if (options.method === "PUT") {
        if (put) return put(options, server);
        server = {
          ...server,
          revision: server.revision + 1,
          rules: { ...server.rules, ...options.body },
        };
        return server;
      }
      return read ? read(server) : server;
    }
    if (path === "/delivery/sinapse/quality")
      return {
        packaging: [],
        rules: [],
        targets: { categories: [], products: [], truncated: false },
      };
    if (path === "/delivery/couriers") return couriers;
    throw new Error(`Unexpected fixture request ${path}`);
  };
  const { SinapseArrivalPanel } = loadComponent(
    "components/settings/SinapseArrivalPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../lib/api": { apiFetch },
      "../../lib/api-error.ts": errorModule,
      "../../auth/use-auth": { useAuth: () => ({ user: { permissions } }) },
      "../../i18n": { withLocalePart: (_part, load) => load },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    SinapseArrivalPanel,
    {
      token: "test-session",
      onLocalDraftChange: (dirty) => drafts.push(dirty),
    },
    (child) => h(QueryClientProvider, { client }, child),
  );
  context.after(async () => {
    await view.unmount();
    client.clear();
  });
  return { ...view, t, calls, drafts, client };
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: groups all numeric fields with useful descriptions and keeps the loaded server values`, async (context) => {
    const view = await open(context, { locale });
    await waitFor(() => view.element.querySelector("form"));
    assert.equal(
      view.element.querySelectorAll('.sar-form input[inputmode="decimal"]')
        .length,
      8,
    );
    for (const item of view.element.querySelectorAll(
      '.sar-form input[inputmode="decimal"]',
    )) {
      assert.ok(item.labels.length > 0);
      assert.ok(
        document
          .getElementById(item.getAttribute("aria-describedby"))
          .textContent.trim().length > 30,
      );
    }
    assert.equal(
      field(view, view.t("settings.sinapseArrival.rules.serviceSec")).value,
      "3",
    );
    assert.doesNotMatch(
      view.element.querySelector("form").textContent,
      /settings\.sinapseArrival\./,
    );
    assert.ok(
      view.element.textContent.includes(
        view.t("settings.sinapseArrival.ui.budgetHint"),
      ),
    );
  });
}

test("saves only the changed rule with its revision, freezes pending edits and clears saved notice on the next edit", async (context) => {
  const response = deferred();
  const view = await open(context, { put: () => response.promise });
  await waitFor(() => view.element.querySelector("form"));
  const control = field(
    view,
    view.t("settings.sinapseArrival.rules.serviceSec"),
  );
  await input(control, "4");
  assert.equal(view.drafts.at(-1), true);
  await click(button(view, view.t("settings.sinapseArrival.save")));
  await waitFor(() => control.disabled);
  const request = view.calls.find((call) => call.method === "PUT");
  assert.deepEqual(request.body, { serviceSec: 240 });
  assert.deepEqual(request.headers, { "If-Match": '"3"' });
  assert.ok(request.idempotencyKey);
  assert.ok(
    !view.element.textContent.includes(view.t("settings.sinapseArrival.saved")),
  );
  await act(async () =>
    response.resolve({
      ...dto(),
      revision: 4,
      rules: { ...rules, serviceSec: 240 },
    }),
  );
  await waitFor(() => !control.disabled && view.drafts.at(-1) === false);
  assert.ok(
    view.element.textContent.includes(view.t("settings.sinapseArrival.saved")),
  );
  await input(control, "5");
  assert.ok(
    !view.element.textContent.includes(view.t("settings.sinapseArrival.saved")),
  );
  assert.equal(view.drafts.at(-1), true);
  await act(async () =>
    view.client.setQueryData(["settings", "sinapse-arrival"], {
      ...dto(),
      revision: 4,
      rules: { ...rules, serviceSec: 240 },
    }),
  );
  assert.equal(
    control.value,
    "5",
    "same revision does not replace a typed draft",
  );
});

test("missing time, mode reason and paid-router budget block PUT and connect errors to their fields", async (context) => {
  const view = await open(context);
  await waitFor(() => view.element.querySelector("form"));
  await input(
    field(view, view.t("settings.sinapseArrival.rules.serviceSec")),
    "",
  );
  await click(view.element.querySelector('input[value="ASSIST"]'));
  await click(view.element.querySelector('input[value="MAPBOX"]'));
  await click(button(view, view.t("settings.sinapseArrival.save")));
  assert.equal(view.calls.filter((call) => call.method === "PUT").length, 0);
  const invalid = view.element.querySelectorAll('[aria-invalid="true"]');
  assert.equal(invalid.length, 3);
  for (const control of invalid) {
    const error = control
      .getAttribute("aria-describedby")
      .split(" ")
      .map((id) => document.getElementById(id))
      .find((node) => node?.getAttribute("role") === "alert");
    assert.ok(error?.textContent);
  }
});

test("read-only settings never offer a write and keep contextual help usable", async (context) => {
  const view = await open(context, { permissions: [] });
  await waitFor(() => view.element.querySelector("form"));
  assert.equal(button(view, view.t("settings.sinapseArrival.save")), undefined);
  for (const control of view.element.querySelectorAll(
    ".sar-form input, .sar-form textarea",
  ))
    assert.equal(control.disabled, true);
  const help = view.element.querySelector(".skit-help__toggle");
  assert.equal(help.disabled, false);
  await click(help);
  assert.equal(help.getAttribute("aria-expanded"), "true");
  await act(async () =>
    view.element
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  assert.equal(view.calls.filter((call) => call.method).length, 0);
});

test("server failure retains draft without a saved claim; stale revision reloads with an explicit conflict notice", async (context) => {
  let attempt = 0;
  const view = await open(context, {
    put: async () => {
      attempt += 1;
      throw attempt === 1
        ? new Error("offline")
        : new errorModule.ApiError("conflict", 412, {
            code: "SINAPSE_CONFIG_STALE",
          });
    },
    read: (server) =>
      attempt > 1
        ? { ...server, revision: 4, rules: { ...rules, serviceSec: 300 } }
        : server,
  });
  await waitFor(() => view.element.querySelector("form"));
  const control = field(
    view,
    view.t("settings.sinapseArrival.rules.serviceSec"),
  );
  await input(control, "4");
  await click(button(view, view.t("settings.sinapseArrival.save")));
  await waitFor(() =>
    view.element.textContent.includes(
      view.t("settings.sinapseArrival.saveFailed"),
    ),
  );
  assert.equal(control.value, "4");
  assert.equal(view.drafts.at(-1), true);
  assert.ok(
    !view.element.textContent.includes(view.t("settings.sinapseArrival.saved")),
  );
  await click(button(view, view.t("settings.sinapseArrival.save")));
  await waitFor(() => control.value === "5");
  assert.ok(
    view.element.textContent.includes(view.t("settings.sinapseArrival.stale")),
  );
  assert.equal(view.drafts.at(-1), false);
});

test("quality and courier edits participate in the same navigation draft guard", async (context) => {
  const view = await open(context, {
    permissions: ["delivery.config.manage", "delivery.courier.manage"],
    couriers: [
      {
        id: "courier-test",
        name: "Entregador de teste",
        vehicle: "BIKE",
        isActive: true,
        capacityUnits: null,
        maxStops: null,
      },
    ],
  });
  await waitFor(() =>
    button(view, view.t("settings.sinapseArrival.quality.newPackaging")),
  );
  const details = [...view.element.querySelectorAll("details")].find(
    (node) =>
      node.querySelector("summary")?.textContent ===
      view.t("settings.sinapseArrival.quality.title"),
  );
  await click(details.querySelector("summary"));
  await click(
    button(view, view.t("settings.sinapseArrival.quality.newPackaging")),
  );
  await input(
    field(view, view.t("settings.sinapseArrival.quality.name")),
    "Embalagem piloto",
  );
  assert.equal(view.drafts.at(-1), true);
  await click(button(view, view.t("settings.sinapseArrival.quality.cancel")));
  assert.equal(view.drafts.at(-1), false);
  const courier = view.element.querySelector(
    'input[aria-label="Itens (aprox.) de Entregador de teste"]',
  );
  await input(courier, "7");
  assert.equal(view.drafts.at(-1), true);
  await input(courier, "");
  assert.equal(view.drafts.at(-1), false);
});

test("configuration loading and failure do not fabricate an empty or saved form", async (context) => {
  const response = deferred();
  const view = await open(context, { read: () => response.promise });
  assert.equal(view.element.querySelector("form"), null);
  assert.ok(view.element.querySelector('[aria-busy="true"]'));
  await act(async () => response.reject(new Error("unavailable")));
  await waitFor(() =>
    view.element.textContent.includes(
      view.t("settings.sinapseArrival.loadFailed"),
    ),
  );
  assert.equal(view.element.querySelector("form"), null);
  assert.ok(button(view, view.t("settings.sinapseArrival.retry")));
});
