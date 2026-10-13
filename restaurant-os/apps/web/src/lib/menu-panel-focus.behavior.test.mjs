import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

// jsdom does not render CSS; browser coverage owns geometry and native Tab order.
window.HTMLElement.prototype.getClientRects = function () { return this.isConnected ? [{ width: 1, height: 1 }] : []; };
globalThis.getComputedStyle = element => new Proxy(window.getComputedStyle(element), {
  get: (target, key) => key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
});
const listeners = new Set();
const query = { matches: true, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
window.matchMedia = () => query;
const translation = { useTranslation: () => ({ t: key => key }) };
const formatters = { formatCurrency: String, formatDateTime: String, moneyInputErrorKey: String };
const { ProductRow } = loadComponent("components/menu/ProductTable.tsx", { "react-i18next": translation, "../../ui/formatters": formatters });
const { ProductInspector } = loadComponent("components/menu/ProductInspector.tsx", {
  "react-i18next": translation, "../../ui/formatters": formatters,
  "./ProductRecipePanel": { ProductRecipePanel: () => null },
  "../modifiers/ProductModifierGroupsPanel": { ProductModifierGroupsPanel: () => null },
});
const { ProductForm } = loadComponent("components/menu/ProductForm.tsx", {
  "react-i18next": translation, "../../ui/formatters": formatters,
  "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
  "./ProductPhotoBrief": { ProductPhotoBrief: () => null },
  "./ProductGalleryField": { ProductGalleryField: () => null },
  "./ProductMediaUpload": { ProductMediaUpload: () => null },
  "./menu.utils": { moneyInputValue: String, formatMenuMoney: String, parseMenuMoney: value => ({ ok: true, cents: Number(value) }) },
});
const { CategoryForm } = loadComponent("components/menu/CategoryForm.tsx", { "react-i18next": translation });
const h = React.createElement;
const product = { id: "dish", name: "Prato real", priceCents: 2500, costCents: 1000, updatedAt: "2026-10-13T12:00:00Z", isActive: true, isAvailable: true, modifierGroups: [] };
const state = { state: "SELLING", issues: [], checksPassed: 6, marginPercent: 60, explanation: { key: "menu.state.explain.selling" } };
async function key(key, shiftKey = false) {
  await act(async () => document.activeElement.dispatchEvent(new window.KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })));
}
async function resize(compact) {
  await act(async () => { query.matches = compact; for (const fn of listeners) fn(); });
}
function InspectorApp() {
  const [selected, setSelected] = React.useState(false);
  return h("main", null,
    h(ProductRow, { product, state, canManage: true, onSelect: () => setSelected(true), onToggleCheck() {}, onOpenActions() {} }),
    h(ProductInspector, { token: null, product: selected ? product : null, state: selected ? state : null, station: null, canManage: true, onClose: () => setSelected(false), onEdit() {}, onToggleAvailability() {}, onToggleActive() {}, onDuplicate() {} }),
  );
}
for (const opening of ["Enter", " "]) test(`responsive inspector: ${opening} moves focus, contains Tab and restores the row after Escape`, async () => {
  query.matches = true;
  const view = await mount(InspectorApp);
  try {
    const row = view.element.querySelector(".mw-row"); row.focus();
    await key(opening);
    const dialog = view.element.querySelector('[role="dialog"]');
    const close = dialog.querySelector("button");
    await waitFor(() => document.activeElement === close);
    const last = [...dialog.querySelectorAll("button")].at(-1);
    await key("Tab", true);
    assert.equal(document.activeElement === last, true, "Shift+Tab wraps inside the overlay");
    await key("Tab");
    assert.equal(document.activeElement === close, true, "Tab wraps to the first control");
    row.focus();
    assert.equal(dialog.contains(document.activeElement), true, "covered row cannot retain focus");
    await key("Escape");
    assert.equal(view.element.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement === row, true);
    await key(opening);
    await waitFor(() => view.element.querySelector('[role="dialog"]')?.contains(document.activeElement));
    await click(view.element.querySelector(".mw-inspector__head button"));
    assert.equal(document.activeElement === row, true, "explicit close also restores the launcher");
  } finally { await view.unmount(); }
});

for (const [name, Form, props] of [
  ["product", ProductForm, { values: null, editing: false, categories: [], stations: [] }],
  ["category", CategoryForm, { category: null }],
]) test(`${name} form: Escape retains draft, resize preserves state, explicit cancel restores its launcher`, async () => {
  query.matches = true;
  function App() {
    const [open, setOpen] = React.useState(false);
    return h("div", { className: "ros-operations-shell" },
      h("button", { id: "launcher", onClick: () => setOpen(true) }, "open"),
      open && h(Form, { ...props, responsiveDialog: true, saving: false, onSave: async () => { throw new Error("must not save"); }, onCancel: () => setOpen(false) }),
    );
  }
  const view = await mount(App);
  try {
    const launcher = view.element.querySelector("#launcher"); launcher.focus(); await click(launcher);
    const dialog = view.element.querySelector('[role="dialog"]');
    await waitFor(() => dialog.contains(document.activeElement));
    const field = dialog.querySelector("input:not([type=checkbox])");
    await input(field, "Rascunho preservado"); field.focus(); await key("Escape");
    assert.equal(field.isConnected, true); assert.equal(field.value, "Rascunho preservado");
    const close = dialog.querySelector("header button"); close.focus(); await key("Tab", true);
    assert.equal(dialog.contains(document.activeElement), true);
    const last = document.activeElement; assert.equal(last === close, false);
    await key("Tab"); assert.equal(document.activeElement === close, true);
    field.focus();
    await resize(false);
    assert.equal(dialog.getAttribute("role"), null); assert.equal(field.value, "Rascunho preservado");
    assert.equal(document.activeElement === field, true, "resize keeps the live field focused");
    field.focus(); await resize(true);
    assert.equal(dialog.getAttribute("role"), "dialog"); assert.equal(field.value, "Rascunho preservado");
    await click(close);
    assert.equal(view.element.querySelector(".menu-form-panel"), null);
    assert.equal(document.activeElement === launcher, true, "resize must not replace the original launcher with a removed form field");
    launcher.focus(); await click(launcher);
    await waitFor(() => view.element.querySelector('[role="dialog"]')?.contains(document.activeElement));
    await click(view.element.querySelector(".menu-form-panel > header button"));
    assert.equal(document.activeElement === launcher, true, "autofocus must not replace the original launcher");
  } finally { await view.unmount(); query.matches = true; }
});
