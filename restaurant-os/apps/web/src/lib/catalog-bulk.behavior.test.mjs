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

test("product bulk sends one atomic request and confirms changed and unchanged rows", async () => {
  const requests = [];
  const run = bulkWith(async (path, options) => {
    requests.push({ path, ...options });
    return {
      updatedIds: targets.slice(1).map((row) => row.id),
      unchangedIds: [targets[0].id],
    };
  });
  const result = await run(
    "token",
    targets,
    "price",
    new AbortController().signal,
    1234,
  );
  assert.equal(requests.length, 1);
  assert.equal(
    result.filter((entry) => entry.status === "fulfilled").length,
    9,
  );
  assert.equal(requests[0].path, "/products/bulk");
  assert.deepEqual(requests[0].body, {
    productIds: targets.map((row) => row.id),
    action: "price",
    priceCents: 1234,
  });
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].token, "token");
});

test("product chunks are bounded and a rejected chunk never retries individual products", async () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({
    id: `product-${i}`,
    name: `${i}`,
  }));
  const requests = [];
  const run = bulkWith(async (path, options) => {
    requests.push({ path, ...options });
    if (requests.length === 2) throw new Error("conflict");
    return { updatedIds: options.body.productIds, unchangedIds: [] };
  });
  const result = await run(
    "token",
    rows,
    "pause",
    new AbortController().signal,
  );
  assert.deepEqual(
    requests.map((request) => request.body.productIds.length),
    [100, 100, 5],
  );
  assert.ok(
    requests.every(
      (request) =>
        request.path === "/products/bulk" && request.body.action === "pause",
    ),
  );
  assert.ok(requests.every((request) => !("priceCents" in request.body)));
  assert.ok(
    result.slice(0, 100).every((entry) => entry.status === "fulfilled"),
  );
  assert.ok(
    result.slice(100, 200).every((entry) => entry.status === "rejected"),
  );
  assert.ok(result.slice(200).every((entry) => entry.status === "fulfilled"));
});

test("missing, duplicate or unrelated response IDs never report a product batch as successful", async () => {
  for (const response of [
    undefined,
    {},
    { updatedIds: ["p0"], unchangedIds: [] },
    { updatedIds: ["p0", "p0"], unchangedIds: [] },
    { updatedIds: ["p0", "other"], unchangedIds: [] },
  ]) {
    let calls = 0;
    const run = bulkWith(async () => {
      calls++;
      return response;
    });
    const result = await run(
      "token",
      targets.slice(0, 2),
      "resume",
      new AbortController().signal,
    );
    assert.equal(calls, 1);
    assert.ok(result.every((entry) => entry.status === "rejected"));
  }
});

test("duplicate or mixed identities are rejected before sending a request", async () => {
  let calls = 0;
  const run = bulkWith(async () => {
    calls++;
  });
  await assert.rejects(
    run(
      "token",
      [targets[0], targets[0]],
      "pause",
      new AbortController().signal,
    ),
    /Duplicate/,
  );
  await assert.rejects(
    run(
      "token",
      [targets[0], { id: "o", name: "Option", groupId: "g" }],
      "pause",
      new AbortController().signal,
    ),
    /Mixed/,
  );
  assert.equal(calls, 0);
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
});

test("invalid money makes no requests; zero is accepted and account cancellation stops unsent rows", async () => {
  let calls = 0;
  const controller = new AbortController();
  const run = bulkWith(async (_path, options) => {
    calls++;
    if (calls === 1) controller.abort();
    return { updatedIds: options.body.productIds, unchangedIds: [] };
  });
  for (const value of [-1, NaN, Infinity, 2.5, 2147483648, undefined])
    await assert.rejects(
      run("token", targets, "price", controller.signal, value),
      /Invalid catalog price/,
    );
  assert.equal(calls, 0);
  const many = Array.from({ length: 105 }, (_, i) => ({
    id: `p${i}`,
    name: `${i}`,
  }));
  const results = await run("token", many, "price", controller.signal, 0);
  assert.equal(calls, 1);
  assert.equal(results.length, 105);
  assert.equal(
    results.filter((entry) => entry.status === "rejected").length,
    5,
  );
});

test("option mutations retain individual outcomes and at most four requests in flight", async () => {
  let active = 0,
    peak = 0;
  const run = bulkWith(async (path) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    if (path.endsWith("p2")) throw new Error("conflict");
    return {};
  });
  const result = await run(
    "token",
    targets.map((target) => ({ ...target, groupId: "g" })),
    "price",
    new AbortController().signal,
    500,
  );
  assert.equal(peak, 4);
  assert.equal(result[2].status, "rejected");
  assert.equal(
    result.filter((entry) => entry.status === "fulfilled").length,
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
