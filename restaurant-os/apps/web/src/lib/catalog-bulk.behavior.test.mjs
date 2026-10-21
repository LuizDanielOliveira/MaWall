import assert from "node:assert/strict";
import test from "node:test";
import {
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const targets = Array.from({ length: 9 }, (_, index) => ({
  id: `p${index}`,
  name: `Produto ${index}`,
}));
function bulkWith(apiFetch) {
  return loadComponent("components/menu/catalog-bulk.ts", {
    "../../lib/api": { apiFetch },
  }).runCatalogBulk;
}

test("bulk prices use ordinary scoped product PATCH and report every partial outcome with at most four in flight", async () => {
  const requests = [];
  let active = 0,
    peak = 0;
  const run = bulkWith(async (path, options) => {
    requests.push({ path, ...options });
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    if (path.endsWith("p2")) throw new Error("conflict");
    return {};
  });
  const result = await run(
    "token",
    targets,
    "price",
    new AbortController().signal,
    1234,
  );
  assert.equal(peak, 4);
  assert.equal(requests.length, 9);
  assert.equal(result[2].status, "rejected");
  assert.equal(
    result.filter((entry) => entry.status === "fulfilled").length,
    8,
  );
  assert.equal(requests[0].path, "/products/p0");
  assert.deepEqual(requests[0].body, { priceCents: 1234 });
  assert.equal(requests[0].method, "PATCH");
});

test("option bulk preserves group and modifier identity for price, pause and resume", async () => {
  const requests = [];
  const run = bulkWith(async (path, options) => {
    requests.push({ path, ...options });
    return {};
  });
  const signal = new AbortController().signal;
  for (const action of ["price", "pause", "resume"])
    await run(
      "token",
      [{ id: "option", groupId: "group", name: "Bacon" }],
      action,
      signal,
      250,
    );
  assert.deepEqual(
    requests.map((entry) => entry.path),
    Array(3).fill("/modifier-groups/group/modifiers/option"),
  );
  assert.deepEqual(
    requests.map((entry) => entry.body),
    [{ priceCents: 250 }, { isActive: false }, { isActive: true }],
  );
  await run("token", [targets[0]], "pause", signal);
  assert.equal(requests.at(-1).path, "/products/p0/availability");
  assert.deepEqual(requests.at(-1).body, { isAvailable: false });
});

test("invalid money makes no requests; zero is accepted and account cancellation stops unsent rows", async () => {
  let calls = 0;
  const controller = new AbortController();
  const run = bulkWith(async () => {
    calls++;
    if (calls === 1) controller.abort();
    return {};
  });
  for (const value of [-1, NaN, Infinity, 2.5, 2147483648, undefined])
    await assert.rejects(
      run("token", targets, "price", controller.signal, value),
      /Invalid catalog price/,
    );
  assert.equal(calls, 0);
  const results = await run("token", targets, "price", controller.signal, 0);
  assert.equal(calls, 1);
  assert.equal(results.length, 9);
  assert.equal(
    results.filter((entry) => entry.status === "rejected").length,
    8,
  );
});

const t = (key) => key;
const i18n = { __esModule: true, default: { t, language: "pt-BR" } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": i18n });
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const { BulkBar } = loadComponent("components/menu/BulkBar.tsx", {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./menu.utils": {
    parseMenuMoney: formatting.parseMoneyInput,
    formatMenuMoney: formatting.formatCurrency,
  },
});

test("bulk option UI requires valid money and confirms exact cents without offering product deactivation", async () => {
  const calls = [];
  const view = await mount(BulkBar, {
    selected: targets.slice(0, 2),
    kind: "options",
    running: false,
    failures: null,
    onRun: (...args) => calls.push(args),
    onClear() {},
    onDismissFailures() {},
  });
  try {
    const button = (suffix) =>
      [...view.element.querySelectorAll("button")].find(
        (node) => node.textContent === `menu.workspace.bulk.${suffix}`,
      );
    assert.equal(button("deactivate"), undefined);
    await click(button("price"));
    assert.equal(button("confirm").disabled, true);
    await input(view.element.querySelector("input"), "12,345");
    assert.equal(button("confirm").disabled, true);
    await input(view.element.querySelector("input"), "12,34");
    assert.equal(button("confirm").disabled, false);
    await click(button("confirm"));
    assert.deepEqual(calls, [["price", 1234]]);
    assert.match(view.element.textContent, /channelPending/);
  } finally {
    await view.unmount();
  }
});

test("modifier center selects real option IDs and retains only failed rows for retry", async () => {
  const requests = [];
  const controller = new AbortController();
  const translate = (key, values = {}) =>
    `${key} ${Object.values(values).join(" ")}`.trim();
  const groups = [
    {
      id: "g1",
      name: "Extras",
      isActive: true,
      minSelected: 0,
      maxSelected: 2,
      modifiers: [
        { id: "ok", name: "Queijo", priceCents: 100, isActive: true },
        { id: "fail", name: "Bacon", priceCents: 200, isActive: true },
      ],
    },
  ];
  const { ModifierGroupsCenter } = loadComponent(
    "components/modifiers/ModifierGroupsCenter.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "@tanstack/react-query": {
        useQuery: () => ({ data: groups, isLoading: false }),
        useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }),
      },
      "../../lib/api": {
        api: {},
        apiFetch: async (path, options) => {
          requests.push({ path, ...options });
          if (path.endsWith("fail")) throw new Error("conflict");
          return {};
        },
      },
      "../menu/menu.utils": {
        parseMenuMoney: formatting.parseMoneyInput,
        formatMenuMoney: formatting.formatCurrency,
        getMenuErrorMessage: (error) => error.message,
      },
      "../menu/catalog-form-request": {
        useCatalogFormRequests: () => ({ current: controller }),
        catalogFormApi: {},
      },
      "../../lib/authorization-session": {
        authenticationTransitionPending: () => false,
      },
      "./ModifierForm": { ModifierForm: () => null },
      "./ModifierGroupForm": { ModifierGroupForm: () => null },
      "../../ui/components": { Modal: () => null },
      "../../ui/dialog-presence": {
        DialogPresence: ({ children }) => children,
      },
    },
  );
  const view = await mount(ModifierGroupsCenter, {
    token: "session",
    canManage: true,
    realtimeActive: true,
  });
  try {
    for (const checkbox of view.element.querySelectorAll(
      'input[type="checkbox"]',
    ))
      await click(checkbox);
    const button = (suffix) =>
      [...view.element.querySelectorAll(".mw-bulk button")].find(
        (node) => node.textContent === `menu.workspace.bulk.${suffix}`,
      );
    await click(button("pause"));
    await click(button("confirm"));
    assert.equal(requests.length, 2);
    assert.deepEqual(
      requests.map((entry) => entry.path),
      [
        "/modifier-groups/g1/modifiers/ok",
        "/modifier-groups/g1/modifiers/fail",
      ],
    );
    assert.ok(requests.every((entry) => entry.body.isActive === false));
    const checks = [...view.element.querySelectorAll('input[type="checkbox"]')];
    assert.deepEqual(
      checks.map((entry) => entry.checked),
      [false, true],
    );
    assert.match(
      view.element.querySelector(".mw-bulk__failures").textContent,
      /Extras \/ Bacon.*conflict/,
    );
  } finally {
    await view.unmount();
  }
});
