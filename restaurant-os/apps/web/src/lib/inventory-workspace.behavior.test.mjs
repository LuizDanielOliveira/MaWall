import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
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
const t = (key, values = {}) =>
  values.total !== undefined
    ? `${key}:${values.start}-${values.end}/${values.total}`
    : key;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
HTMLElement.prototype.scrollTo = function () {};
HTMLElement.prototype.scrollIntoView = function () {};
HTMLElement.prototype.getClientRects = function () {
  return [{ width: 100, height: 44 }];
};
globalThis.getComputedStyle = (element) =>
  new Proxy(window.getComputedStyle(element), {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });
const common = { "react-i18next": { useTranslation: () => ({ t }) } };
const { loadInventoryCatalog } = loadComponent(
  "components/inventory/inventory-catalog.ts",
  common,
);
const ingredients = Array.from({ length: 263 }, (_, index) => ({
  id: `ingredient-${index}`,
  name: `Ingredient ${String(index).padStart(3, "0")}`,
  unit: "KG",
  currentStock: index + 1,
  minimumStock: 5,
  averageCostCents: 100,
  stockValueCents: (index + 1) * 100,
  stockStatus: index < 4 ? "LOW" : "OK",
  isActive: true,
  _count: { recipeItems: 1, stockMovements: 2 },
}));

test("complete catalog follows every server page and rejects repeated or incomplete pages", async () => {
  const requested = [];
  const result = await loadInventoryCatalog(async (page) => {
    requested.push(page);
    return {
      data: ingredients.slice((page - 1) * 200, page * 200),
      total: 263,
      page,
      limit: 200,
    };
  });
  assert.deepEqual(requested, [1, 2]);
  assert.equal(result.data.at(-1).id, "ingredient-262");
  await assert.rejects(
    loadInventoryCatalog(async (page) => ({
      data: [ingredients[0]],
      total: 263,
      page,
      limit: 200,
    })),
    /repeated/,
  );
  await assert.rejects(
    loadInventoryCatalog(async (page) => ({
      data: [],
      total: 263,
      page,
      limit: 200,
    })),
    /incomplete/,
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    loadInventoryCatalog(async () => {
      assert.fail("aborted request must not fetch");
    }, abort.signal),
    /abort/i,
  );
});

const calls = [];
let purchaseRows = [];
let receipt = null;
const api = {
  ingredients: async (_token, query) => {
    calls.push(["ingredients", query]);
    return {
      data: ingredients.slice((query.page - 1) * 200, query.page * 200),
      total: 263,
      page: query.page,
      limit: 200,
    };
  },
  ingredient: async (_token, id) => ({
    ...ingredients.find((item) => item.id === id),
    stockMovements: [],
    recipeItems: [],
  }),
  stockMovements: async (_token, query) => {
    calls.push(["movements", query]);
    return {
      data: Array.from({ length: 50 }, (_, index) => ({
        id: `movement-${query.page}-${index}`,
        ingredient: ingredients[index],
        type: query.type ?? "MANUAL_IN",
        quantity: 2,
        createdAt: "2026-10-23T12:00:00Z",
      })),
      total: 263,
      page: query.page,
      limit: 50,
    };
  },
  suppliers: async () => [],
  purchaseOrders: async () => purchaseRows,
  receivePurchaseOrder: async (_token, id) => {
    calls.push(["receive", id]);
    await receipt.promise;
    purchaseRows = purchaseRows.map((purchase) => ({
      ...purchase,
      status: "RECEIVED",
    }));
  },
};
const { InventoryCenter } = loadComponent(
  "components/inventory/InventoryCenter.tsx",
  {
    ...common,
    "../../lib/api": { api },
    "./inventory.utils": {
      formatInventoryMoney: String,
      formatQuantity: (value, unit) => `${value} ${unit}`,
      getInventoryErrorMessage: String,
      movementLabel: { MANUAL_IN: "Manual in", WASTE: "Waste" },
      unitLabel: { KG: "kg", UNIT: "unit" },
      wasteReasonLabel: { OTHER: "Other" },
      inventoryMoneyInput: String,
      parseInventoryMoney: Number,
    },
    "../../ui/formatters": {
      formatCurrency: String,
      formatDate: String,
      formatDateTime: String,
    },
    "../documents/PrintButton": { PrintButton: () => null },
    "./MenuStockDiagnosis": { MenuStockDiagnosis: () => null },
    "../remote-data/RemoteDataGroup": {
      RemoteDataGroup: ({ children }) => children,
    },
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) => children,
    },
    "../remote-data/use-online-status": { useOnlineStatus: () => true },
    "../../ui/components": { Skeleton: () => null },
  },
);
const props = {
  token: "test",
  canView: true,
  canManage: false,
  canManageSuppliers: false,
  canViewProducts: true,
  realtimeActive: true,
};
async function inventoryView(extra = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = await mount(InventoryCenter, { ...props, ...extra }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    async unmount() {
      await view.unmount();
      client.clear();
    },
  };
}

test("263 ingredient catalog is searchable beyond the former limit and renders a bounded page with keyboard buttons", async () => {
  const view = await inventoryView();
  try {
    await waitFor(
      () => view.element.querySelectorAll(".inventory-row-open").length === 25,
    );
    assert.ok(
      calls.some(([kind, query]) => kind === "ingredients" && query.page === 2),
    );
    await click(
      view.element.querySelector('[aria-label="inventory.workspace.next"]'),
    );
    assert.equal(
      view.element.querySelector(".inventory-row-open strong").textContent,
      "Ingredient 025",
    );
    await input(
      view.element.querySelector(".inventory-search input"),
      "Ingredient 262",
    );
    await waitFor(
      () => view.element.querySelectorAll(".inventory-row-open").length === 1,
    );
    const last = view.element.querySelector(".inventory-row-open");
    last.focus();
    await click(last);
    assert.equal(last.getAttribute("aria-pressed"), "true");
    assert.ok(
      view.element
        .querySelector(".inventory-detail")
        .textContent.includes("Ingredient 262"),
    );
    assert.equal(
      view.element.querySelector(".inventory-quick-actions"),
      null,
      "read-only users get no mutations",
    );
  } finally {
    await view.unmount();
  }
});

test("movement next page and filters query the server rather than filtering a truncated page", async () => {
  const view = await inventoryView();
  try {
    await waitFor(
      () => view.element.querySelectorAll(".inventory-row-open").length === 25,
    );
    await click(
      [...view.element.querySelectorAll(".inventory-tabs button")].find(
        (button) => button.textContent.includes("tabs.movements"),
      ),
    );
    await click(
      view.element.querySelector('[aria-label="inventory.workspace.next"]'),
    );
    await waitFor(() =>
      calls.some(([kind, query]) => kind === "movements" && query.page === 2),
    );
    await input(
      view.element.querySelector(".inventory-record-filters select"),
      "WASTE",
    );
    await waitFor(() =>
      calls.some(
        ([kind, query]) =>
          kind === "movements" && query.page === 1 && query.type === "WASTE",
      ),
    );
  } finally {
    await view.unmount();
  }
});

test("mobile detail opens above the list and child editor restores focus and list position", async () => {
  window.matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  const view = await inventoryView({ canManage: true });
  try {
    await waitFor(
      () => view.element.querySelectorAll(".inventory-row-open").length === 25,
    );
    const list = view.element.querySelector(".inventory-table-wrap");
    list.scrollTop = 140;
    const row = view.element.querySelectorAll(".inventory-row-open")[3];
    row.focus();
    await click(row);
    await waitFor(() => document.querySelector(".inventory-detail-layer"));
    const edit = document.querySelector(
      ".inventory-detail-layer .inventory-detail > header button",
    );
    edit.focus();
    await click(edit);
    await waitFor(() => document.querySelector(".inventory-form"));
    const form = document.querySelector(".inventory-form");
    assert.equal(
      form.querySelector("select").disabled,
      true,
      "unit with history remains locked",
    );
    await click(form.querySelector("[data-inventory-close]"));
    await waitFor(() => !document.querySelector(".inventory-form"));
    await waitFor(() => document.activeElement === edit);
    assert.equal(list.scrollTop, 140);
    await click(
      document.querySelector(".inventory-detail-layer > header button"),
    );
    await waitFor(() => !document.querySelector(".inventory-detail-layer"));
    assert.equal(document.activeElement, row);
  } finally {
    await view.unmount();
    window.matchMedia = () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    });
  }
});

test("receiving a purchase requires review and guards duplicate submission, then returns focus to purchases", async () => {
  purchaseRows = [
    {
      id: "po-1",
      status: "ORDERED",
      totalCents: 500,
      createdAt: "2026-10-23T12:00:00Z",
      supplier: { name: "Supplier" },
      items: [
        {
          id: "line-1",
          ingredient: ingredients[0],
          quantity: 5,
          unitCostCents: 100,
        },
      ],
    },
  ];
  receipt = deferred();
  const view = await inventoryView({ canManage: true });
  try {
    await waitFor(
      () => view.element.querySelectorAll(".inventory-row-open").length === 25,
    );
    await click(
      [...view.element.querySelectorAll(".inventory-tabs button")].find(
        (button) => button.textContent.includes("tabs.purchases"),
      ),
    );
    const receive = view.element.querySelector(".inv-po-actions button");
    receive.focus();
    await click(receive);
    assert.equal(calls.filter(([kind]) => kind === "receive").length, 0);
    const confirm = document.querySelector(
      ".inventory-receive-review .is-primary",
    );
    await click(confirm);
    await click(confirm);
    assert.equal(calls.filter(([kind]) => kind === "receive").length, 1);
    await act(async () => receipt.resolve());
    await waitFor(() => !document.querySelector(".inventory-receive-review"));
    await waitFor(
      () =>
        document.activeElement ===
        view.element.querySelector(
          '.inventory-tabs button[aria-pressed="true"]',
        ),
    );
  } finally {
    await view.unmount();
    purchaseRows = [];
  }
});

const { IngredientDialog, StockActionDialog, PurchaseOrderDialog } =
  loadComponent("components/inventory/InventoryDialogs.tsx", {
    ...common,
    "../../ui/formatters": { formatCurrency: String },
    "./inventory.utils": {
      formatQuantity: (value, unit) => `${value} ${unit}`,
      inventoryMoneyInput: (cents) => String(cents / 100),
      parseInventoryMoney: (value) => Number(value.replace(",", ".")) * 100,
      unitLabel: { KG: "kg", UNIT: "unit" },
      wasteReasonLabel: { OTHER: "Other" },
    },
  });

test("failed ingredient save preserves draft; closing opens discard layer and keep editing restores field focus", async () => {
  let closed = 0;
  const view = await mount(IngredientDialog, {
    ingredient: null,
    saving: false,
    onSave: async () => false,
    onClose: () => closed++,
  });
  try {
    const form = document.querySelector(".inventory-form");
    const portal = document.body.querySelector(':scope > [data-ui-scope="portal"]');
    assert.ok(portal?.contains(form), "inventory dialog has a direct, scoped portal root");
    await input(form.querySelector("input"), "Fresh draft");
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(form.querySelector("input").value, "Fresh draft");
    assert.ok(form.querySelector('[role="alert"]'));
    const cancel = form.querySelector("[data-inventory-close]");
    cancel.focus();
    await click(cancel);
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 2);
    assert.equal(closed, 0);
    await click(document.querySelector(".inventory-discard-content button"));
    await waitFor(
      () => document.querySelectorAll('[role="dialog"]').length === 1,
    );
    assert.equal(document.activeElement, cancel);
    assert.equal(form.querySelector("input").value, "Fresh draft");
    await click(cancel);
    await click(
      document.querySelector(".inventory-discard-content .is-danger"),
    );
    assert.equal(closed, 1);
  } finally {
    await view.unmount();
  }
});

test("pending stock write locks close, fields and duplicate submits; reason is required for waste", async () => {
  let saved = 0,
    closed = 0;
  const dialogProps = {
    mode: "waste",
    ingredients,
    initialIngredientId: ingredients[0].id,
    saving: false,
    onSave: async () => {
      saved++;
      return false;
    },
    onClose: () => closed++,
  };
  const view = await mount(StockActionDialog, dialogProps);
  try {
    const form = document.querySelector(".inventory-form");
    await input(form.querySelector("[data-inventory-qty]"), "2");
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(saved, 0);
    assert.ok(form.textContent.includes("reasonRequired"));
    await view.render({ ...dialogProps, saving: true });
    assert.equal(form.querySelector("fieldset").disabled, true);
    await act(async () =>
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(closed, 0);
    assert.equal(saved, 0);
  } finally {
    await view.unmount();
  }
});

test("purchase validates duplicate ingredients and preserves line drafts after a failed save", async () => {
  let saved = 0;
  const view = await mount(PurchaseOrderDialog, {
    ingredients,
    suppliers: [],
    initialLine: {
      ingredientId: ingredients[262].id,
      quantity: 3,
      unitCostCents: 250,
    },
    saving: false,
    onSave: async () => {
      saved++;
      return false;
    },
    onClose() {},
  });
  try {
    const form = document.querySelector(".inventory-form");
    await click(form.querySelector(".purchase-lines header button"));
    await input(
      form.querySelectorAll(".purchase-line select")[1],
      ingredients[262].id,
    );
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(saved, 0);
    assert.ok(form.textContent.includes("duplicateIngredient"));
    await input(
      form.querySelectorAll(".purchase-line select")[1],
      ingredients[261].id,
    );
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(saved, 1);
    assert.equal(form.querySelectorAll(".purchase-line").length, 2);
    assert.equal(
      form.querySelector(".purchase-line select").value,
      ingredients[262].id,
    );
  } finally {
    await view.unmount();
  }
});
