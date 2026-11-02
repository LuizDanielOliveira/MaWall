import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { React, act, click, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const translation = { useTranslation: () => ({ t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key }) };
window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
window.HTMLElement.prototype.getClientRects = function () { return this.isConnected ? [{ width: 1, height: 1 }] : []; };
globalThis.getComputedStyle = element => new Proxy(window.getComputedStyle(element), { get: (target, key) => key === "scrollbarGutter" ? "stable" : Reflect.get(target, key) });
const formatting = { formatCurrency: String, formatDateTime: String, moneyInputErrorKey: String };
const formStubs = {
  "react-i18next": translation, "../../ui/formatters": formatting,
  "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
  "./ProductPhotoBrief": { ProductPhotoBrief: () => null },
  "./ProductGalleryField": { ProductGalleryField: () => null },
  "./ProductMediaUpload": { ProductMediaUpload: () => null },
  "./menu.utils": { moneyInputValue: String, formatMenuMoney: String, parseMenuMoney: value => ({ ok: /^\d+$/.test(value), cents: Number(value) }) },
};
const { ProductForm } = loadComponent("components/menu/ProductForm.tsx", formStubs);
const { CategoryRail } = loadComponent("components/menu/CategoryRail.tsx", { "react-i18next": translation });
const { ProductRows } = loadComponent("components/menu/ProductCatalogRows.tsx", { "react-i18next": translation, "../../ui/formatters": formatting });
const product = { id: "dish", name: "Prato", description: "", priceCents: 2500, costCents: 1000, type: "SERVICE", preparationTimeMinutes: 5, categoryId: "cat", isActive: true, isAvailable: true, imageUrl: null, updatedAt: "2026-10-23T12:00:00Z", modifierGroups: [] };
const state = { state: "SELLING", issues: [], checksPassed: 6, marginPercent: 60, explanation: { key: "menu.state.explain.selling" } };
const tab = (view, key) => [...view.element.querySelectorAll('[role="tab"]')].find(node => node.textContent === `menu.editor.tabs.${key}`);
const field = (view, name) => [...view.element.querySelectorAll("label")].find(label => label.textContent.trim().startsWith(name))?.querySelector("input,textarea,select");
const submit = view => act(async () => view.element.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
async function key(value) { await act(async () => document.activeElement.dispatchEvent(new window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }))); }

test("editor tabs retain raw drafts and a refused save leaves fields available", async () => {
  const writes = [];
  const view = await mount(ProductForm, { values: product, editing: true, categories: [], stations: [], saving: false, onSave: async body => { writes.push(body); return false; }, onCancel() {} });
  try {
    await input(field(view, "menu.productForm.name"), "Prato revisado");
    await click(tab(view, "media"));
    assert.equal(field(view, "menu.productForm.name").closest("[hidden]") !== null, true);
    await input(field(view, "menu.productForm.imageUrl"), "https://example.test/cover.webp");
    await click(tab(view, "data"));
    assert.equal(field(view, "menu.productForm.name").value, "Prato revisado");
    await submit(view);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].imageUrl, "https://example.test/cover.webp");
    assert.equal(field(view, "menu.productForm.name").value, "Prato revisado");
    assert.match(view.element.querySelector('[role="alert"]').textContent, /saveFailed/);
  } finally { await view.unmount(); }
});

test("Escape opens the top discard layer, Escape keeps the draft, discard restores launcher", async () => {
  function App() {
    const [open, setOpen] = React.useState(false);
    return h(React.Fragment, null, h("button", { id: "launcher", onClick: () => setOpen(true) }, "open"), open && h(ProductForm, { values: product, editing: true, categories: [], stations: [], saving: false, responsiveDialog: true, onSave: async () => false, onCancel: () => setOpen(false) }));
  }
  const view = await mount(App);
  try {
    const launcher = view.element.querySelector("#launcher"); launcher.focus(); await click(launcher);
    const name = field(view, "menu.productForm.name"); await input(name, "Rascunho"); name.focus(); await key("Escape");
    await waitFor(() => document.querySelector('[role="alertdialog"]')?.contains(document.activeElement));
    assert.equal(view.element.querySelector('[role="dialog"]').contains(document.activeElement), false);
    await key("Escape");
    assert.equal(document.querySelector('[role="alertdialog"]'), null);
    assert.equal(name.value, "Rascunho");
    await click(view.element.querySelector(".menu-form-panel > header button"));
    await click(document.querySelector(".mw-discard .is-danger"));
    assert.equal(view.element.querySelector(".menu-form-panel"), null);
    assert.equal(document.activeElement, launcher);
  } finally { await view.unmount(); }
});

test("large catalog is bounded, paging reaches later products and filter replacement resets the page", async () => {
  const products = Array.from({ length: 1000 }, (_, i) => ({ ...product, id: `p${i}`, name: `Produto ${i}` }));
  const selected = [];
  const props = { products, states: new Map(products.map(p => [p.id, state])), stationById: new Map(), loading: false, hasProducts: true, filtered: false, canManage: false, selectedId: null, selection: new Set(), onSelect: p => selected.push(p.id), onToggleCheck() {}, onOpenActions() { throw new Error("readonly must not edit"); } };
  const view = await mount(ProductRows, props);
  try {
    assert.equal(view.element.querySelectorAll(".mw-row").length, 40);
    assert.equal(view.element.querySelector(".mw-row__actions button"), null);
    await click([...view.element.querySelectorAll(".mw-pagination button")].at(-1));
    assert.equal(view.element.querySelector(".mw-row__identity strong").textContent, "Produto 40");
    await click(view.element.querySelector(".mw-row")); assert.deepEqual(selected, ["p40"]);
    await view.render({ ...props, products: [products[999]] });
    assert.equal(view.element.querySelector(".mw-row__identity strong").textContent, "Produto 999");
    assert.equal(view.element.querySelector(".mw-pagination"), null);
  } finally { await view.unmount(); }
});

test("category search ignores accents and preserves whole-catalog counts", async () => {
  const categories = [{ id: "cat", name: "Cafés", isActive: true }, { id: "other", name: "Bebidas", isActive: true }];
  const view = await mount(CategoryRail, { categories, products: [product, { ...product, id: "second" }], selectedId: "ALL", collapsed: false, canManage: true, onSelect() {}, onEdit() {}, onCreate() {}, onToggleCollapsed() {} });
  try {
    await input(view.element.querySelector('input[type="search"]'), "cafe");
    assert.match(view.element.querySelector(".mw-rail__list").textContent, /Cafés2/);
    assert.doesNotMatch(view.element.querySelector(".mw-rail__list").textContent, /Bebidas/);
    assert.equal(view.element.querySelector(".mw-rail__edit").getAttribute("aria-label").includes("Cafés"), true);
  } finally { await view.unmount(); }
});

const ingredient = { id: "ing", name: "Farinha", unit: "KG", isActive: true, averageCostCents: 1000 };
const recipe = { product: { id: "dish" }, recipe: { id: "recipe", updatedAt: "v1", instructions: "", items: [{ id: "line", ingredientId: "ing", quantity: 1, lineCostCents: 1000, ingredient }] }, effectiveCostCents: 1000, marginPercent: 60 };
async function recipeFixture() {
  const writes = [], queries = [];
  let fail = true;
  const { ProductRecipePanel } = loadComponent("components/menu/ProductRecipePanel.tsx", {
    "react-i18next": translation,
    "../../lib/api": { apiFetch: async (path, options) => {
      if (options.method === "PUT") { writes.push(options); if (fail) throw new Error("Server refused recipe"); return recipe; }
      if (path === "/ingredients") { queries.push(options.query); return { data: [ingredient], page: options.query.page, limit: 50, total: 250 }; }
      return recipe;
    } },
    "../inventory/inventory.utils": { formatInventoryMoney: String, formatQuantity: (value, unit) => `${value} ${unit}`, getInventoryErrorMessage: error => error.message, unitLabel: { KG: "kg" } },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  const view = await mount(ProductRecipePanel, { product, token: "cookie", canView: true, canManage: true, expanded: true }, child => h(QueryClientProvider, { client }, child));
  await waitFor(() => !view.element.querySelector(".recipe-edit-button")?.disabled);
  return { ...view, writes, queries, client, succeed: () => { fail = false; }, async unmount() { await view.unmount(); client.clear(); } };
}

test("composition preserves edits on server refusal and changed server recipe blocks stale overwrite", async () => {
  const view = await recipeFixture();
  try {
    await click(view.element.querySelector(".recipe-edit-button"));
    await waitFor(() => view.queries.length > 0);
    const quantity = view.element.querySelector('.recipe-editor-row input'); await input(quantity, "2,5");
    await click(view.element.querySelector(".recipe-editor-actions .is-primary"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.equal(view.writes.length, 1); assert.equal(view.writes[0].body.items[0].quantity, 2.5);
    assert.equal(quantity.value, "2,5");
    await act(async () => view.client.setQueryData(["product-recipe", "dish"], { ...recipe, recipe: { ...recipe.recipe, updatedAt: "v2" } }));
    await waitFor(() => view.element.querySelector(".recipe-editor-actions .is-primary").disabled);
    assert.equal(quantity.value, "2,5");
    assert.equal(view.element.querySelector(".recipe-editor-actions .is-primary").disabled, true);
    assert.match(view.element.textContent, /menu.editor.recipeChanged/);
  } finally { await view.unmount(); }
});

test("composition ingredient search reaches every server page and persists only the selected recipe", async () => {
  const view = await recipeFixture();
  try {
    await click(view.element.querySelector(".recipe-edit-button"));
    await waitFor(() => view.queries.length === 1);
    await click([...view.element.querySelectorAll("button")].find(button => button.textContent === "menu.editor.moreIngredients"));
    await waitFor(() => view.queries.some(query => query.page === 2));
    await input(view.element.querySelector('input[type="search"]'), "açúcar");
    await waitFor(() => view.queries.some(query => query.search === "açúcar" && query.page === 1));
    view.succeed();
    await input(view.element.querySelector('.recipe-editor-row input'), "3");
    await click(view.element.querySelector(".recipe-editor-actions .is-primary"));
    await waitFor(() => !view.element.querySelector(".recipe-editor-row"));
    assert.equal(view.writes.length, 1);
    assert.deepEqual(view.writes[0].body.items, [{ ingredientId: "ing", quantity: 3 }]);
    assert.equal(view.writes[0].signal.aborted, false);
  } finally { await view.unmount(); }
});
