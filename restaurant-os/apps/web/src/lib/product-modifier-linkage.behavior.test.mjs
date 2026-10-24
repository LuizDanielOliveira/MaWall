import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key) => key;
const group = (id, builderRole = "STANDARD", overrides = {}) => ({
  id,
  tenantId: "network",
  branchId: "A",
  name: id,
  builderRole,
  pricingMode: builderRole === "HALVES" ? "MAX_OF_SELECTED" : "ADDITIVE",
  isRequired: builderRole !== "STANDARD",
  minSelected: builderRole === "STANDARD" ? 0 : 1,
  maxSelected: builderRole === "HALVES" ? 2 : 1,
  isActive: true,
  modifiers: [
    { id: `${id}-option`, isActive: true, priceMultiplierBps: 10000 },
  ],
  ...overrides,
});
const product = (id = "dish", builderKind = "HALF_AND_HALF") => ({
  id,
  tenantId: "network",
  branchId: "A",
  name: id,
  builderKind,
  priceCents: 5000,
  costCents: 2000,
  updatedAt: "2026-10-01T12:00:00Z",
  modifierGroups: [],
  isActive: true,
  isAvailable: false,
});

async function fixture(options = {}) {
  const core = loadComponent("lib/authorization-session.ts");
  const AuthContext = React.createContext(null);
  let actor = {
    id: "owner",
    tenantId: "network",
    branchId: "A",
    roles: ["owner"],
    permissions: options.permissions ?? ["product.view", "product.manage"],
  };
  let identity = 1;
  core.advanceAuthenticationTransition(actor);
  const groups = options.groups ?? [
    group("sizes", "SIZE"),
    group("halves", "HALVES"),
    group("sauces"),
  ];
  const links = new Map();
  const calls = [];
  let querySignal;
  const api = {
    modifierGroups: async (_token, _query, request) => {
      querySignal = request.signal;
      return groups;
    },
    productModifierGroups: async (_token, id) => {
      if (options.readFailure) throw new Error("cannot read associations");
      return links.get(id) ?? [];
    },
    updateProductModifierGroups: async (token, id, selected, request) => {
      calls.push({ token, id, selected, signal: request.signal });
      if (options.mutation) await options.mutation.promise;
      const result = selected.map((entry, index) => ({
        ...entry,
        id: `${id}-link-${index}`,
        productId: id,
        modifierGroup: groups.find((item) => item.id === entry.modifierGroupId),
      }));
      links.set(id, result);
      return result;
    },
  };
  const { ProductInspector } = loadComponent(
    "components/menu/ProductInspector.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../lib/api": { api },
      "../../lib/authorization-session": core,
      "../../auth/use-auth": { AuthContext, useAuth: () => React.useContext(AuthContext) },
      "../../ui/formatters": {
        formatCurrency: (value) => String(value),
        formatDateTime: (value) => value,
      },
      "../menu/menu.utils": { getMenuErrorMessage: (error) => error.message },
      "./ProductRecipePanel": { ProductRecipePanel: () => null },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  let props = {
    token: "cookie",
    product: product(),
    state: {
      state: "PAUSED",
      issues: [],
      checksPassed: 6,
      marginPercent: 60,
      explanation: { key: "paused" },
    },
    station: null,
    canManage: true,
    canViewInventory: false,
    canManageInventory: false,
    busy: false,
    ...options.props,
  };
  const app = await mount(ProductInspector, props, (child) =>
    React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(
        AuthContext.Provider,
        { value: { user: actor, authorizationIdentity: identity } },
        child,
      ),
    ),
  );
  await click([...app.element.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === "menu.editor.tabs.modifiers"));
  await waitFor(() => {
    const configure = app.element.querySelector(
      ".product-modifier-panel header button",
    );
    return options.readFailure
      ? app.element.textContent.includes("productPanel.loadFailed")
      : !props.canManage || !actor.permissions.includes("product.manage")
        ? !app.element.textContent.includes("productPanel.loading")
        : configure && !configure.disabled;
  });
  return {
    ...app,
    core,
    calls,
    get querySignal() {
      return querySignal;
    },
    async replaceProps(next) {
      props = { ...props, ...next };
      await app.render(props);
    },
    async replaceActor(branchId) {
      actor = { ...actor, branchId };
      identity += 1;
      await act(async () => {
        core.advanceAuthenticationTransition(
          actor,
          core.readAuthenticationTransition()[2],
        );
        props = { ...props, product: { ...props.product, branchId } };
        await app.render(props);
      });
    },
    async unmount() {
      await app.unmount();
      client.clear();
    },
  };
}
const configure = (app) =>
  app.element.querySelector(".product-modifier-panel header button");
const save = (app) => app.element.querySelector(".product-modifier-save");
const checkbox = (app, id) =>
  [...app.element.querySelectorAll(".product-modifier-editor label")]
    .find((label) => label.querySelector("strong").textContent === id)
    ?.querySelector("input");

test("the actual product inspector exposes ordered group linkage using the official product endpoint", async () => {
  const app = await fixture();
  try {
    assert.ok(app.querySignal instanceof AbortSignal);
    await click(configure(app));
    assert.equal(save(app).disabled, true);
    await click(checkbox(app, "sizes"));
    await click(checkbox(app, "halves"));
    await click(checkbox(app, "sauces"));
    assert.equal(save(app).disabled, false);
    assert.equal(app.calls.length, 0);
    const sauces = checkbox(app, "sauces").closest(".is-selected");
    await click(
      sauces.querySelector("button[title='modifiers.productPanel.moveUp']"),
    );
    await click(save(app));
    await waitFor(() =>
      app.element.textContent.includes("productPanel.updated"),
    );
    assert.deepEqual(app.calls[0].selected, [
      { modifierGroupId: "sizes", sortOrder: 1 },
      { modifierGroupId: "sauces", sortOrder: 2 },
      { modifierGroupId: "halves", sortOrder: 3 },
    ]);
    assert.equal(app.calls[0].id, "dish");
    assert.equal(app.calls[0].signal.aborted, false);
    assert.equal(
      app.element.querySelectorAll(".product-modifier-summary strong").length,
      3,
    );
  } finally {
    await app.unmount();
  }
});

test("half-and-half cannot be saved with missing, paused, malformed or empty required roles", async () => {
  const { explicitBuilderGroupsReady } = loadComponent(
    "components/modifiers/product-builder-groups.ts",
  );
  assert.equal(explicitBuilderGroupsReady([group("standard")]), false);
  assert.equal(explicitBuilderGroupsReady([group("halves", "HALVES")]), true);
  const invalid = [
    { isActive: false },
    { isRequired: false },
    { minSelected: 0 },
    { maxSelected: 3 },
    { pricingMode: "ADDITIVE" },
    { modifiers: [{ isActive: false }] },
  ];
  for (const changes of invalid)
    assert.equal(
      explicitBuilderGroupsReady([group("halves", "HALVES", changes)]),
      false,
    );
  assert.equal(
    explicitBuilderGroupsReady([
      group("halves", "HALVES"),
      group("duplicate", "HALVES"),
    ]),
    false,
  );
  for (const changes of [
    { isRequired: false },
    { minSelected: 0 },
    { maxSelected: 2 },
    { pricingMode: "MAX_OF_SELECTED" },
    { modifiers: [{ isActive: true, priceMultiplierBps: 2400 }] },
  ]) {
    assert.equal(
      explicitBuilderGroupsReady([
        group("halves", "HALVES"),
        group("sizes", "SIZE", changes),
      ]),
      false,
    );
  }
  const app = await fixture({
    groups: [
      group("bad", "HALVES", { maxSelected: 3 }),
      group("valid", "HALVES"),
    ],
  });
  try {
    await click(configure(app));
    await click(checkbox(app, "bad"));
    assert.equal(save(app).disabled, true);
    await click(save(app));
    assert.equal(app.calls.length, 0);
    await click(checkbox(app, "bad"));
    await click(checkbox(app, "valid"));
    assert.equal(save(app).disabled, false);
  } finally {
    await app.unmount();
  }
});

test("failed association reads cannot overwrite the existing links with an empty draft", async () => {
  const app = await fixture({ readFailure: true });
  try {
    assert.equal(configure(app).disabled, true);
    await click(configure(app));
    assert.equal(save(app), null);
    assert.equal(app.calls.length, 0);
  } finally {
    await app.unmount();
  }
});

test("permission revocation removes the editor and fences its queued save", async () => {
  const app = await fixture();
  try {
    await click(configure(app));
    await click(checkbox(app, "halves"));
    const oldSave = save(app);
    await app.replaceProps({ canManage: false });
    assert.equal(configure(app), null);
    assert.equal(save(app), null);
    await click(oldSave);
    assert.equal(app.calls.length, 0);
  } finally {
    await app.unmount();
  }
});

test("a product viewer cannot gain group-edit permission from an optimistic parent prop", async () => {
  const app = await fixture({ permissions: ["product.view"] });
  try {
    assert.equal(configure(app), null);
    assert.equal(save(app), null);
    assert.equal(app.calls.length, 0);
  } finally {
    await app.unmount();
  }
});

test("product replacement drops the previous selection rather than linking it to another product", async () => {
  const app = await fixture();
  try {
    await click(configure(app));
    await click(checkbox(app, "halves"));
    await app.replaceProps({ product: product("another") });
    await waitFor(() => configure(app) && !configure(app).disabled);
    assert.equal(save(app), null);
    await click(configure(app));
    assert.equal(checkbox(app, "halves").checked, false);
    assert.equal(save(app).disabled, true);
    assert.equal(app.calls.length, 0);
  } finally {
    await app.unmount();
  }
});

test("cookie transition aborts an in-flight link save and ignores its late response in another branch", async () => {
  const mutation = deferred();
  const app = await fixture({ mutation });
  try {
    await click(configure(app));
    await click(checkbox(app, "halves"));
    await click(save(app));
    assert.equal(app.calls.length, 1);
    await act(async () => app.core.advanceAuthenticationTransition());
    assert.equal(app.calls[0].signal.aborted, true);
    assert.equal(app.element.querySelector(".product-modifier-panel"), null);
    await app.replaceActor("B");
    await waitFor(() => configure(app) && !configure(app).disabled);
    await act(async () => mutation.resolve());
    assert.equal(app.element.querySelector(".product-modifier-editor"), null);
    assert.equal(
      app.element.textContent.includes("productPanel.updated"),
      false,
    );
    assert.equal(app.calls.length, 1);
  } finally {
    await app.unmount();
  }
});
