import assert from "node:assert/strict";
import test from "node:test";
import { createPortal } from "react-dom";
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
const shellLock = loadComponent("lib/menu-panel-shell-lock.ts");
const { useMenuPanelDialog } = loadComponent("components/menu/use-menu-panel-dialog.ts", { "../../lib/menu-panel-shell-lock": shellLock });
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
]) test(`${name} form: Escape offers discard, resize preserves state, confirmed cancel restores its launcher`, async () => {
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
    assert.ok(document.querySelector(".mw-discard"));
    await key("Escape");
    assert.equal(document.querySelector(".mw-discard"), null);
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
    await click(document.querySelector(".mw-discard .is-danger"));
    assert.equal(view.element.querySelector(".menu-form-panel"), null);
    assert.equal(document.activeElement === launcher, true, "resize must not replace the original launcher with a removed form field");
    launcher.focus(); await click(launcher);
    await waitFor(() => view.element.querySelector('[role="dialog"]')?.contains(document.activeElement));
    await click(view.element.querySelector(".menu-form-panel > header button"));
    assert.equal(document.activeElement === launcher, true, "autofocus must not replace the original launcher");
  } finally { await view.unmount(); query.matches = true; }
});

function Layer({ id, children, onClose = () => {} }) {
  const dialog = useMenuPanelDialog(onClose, true);
  return h("aside", { ...dialog, "data-layer": id, "aria-label": id }, children ?? h("button", null, id));
}

function DeclarativeShell({ children, prior = false }) {
  const ref = React.useRef(null);
  const blocked = shellLock.useMenuPanelShellBlocked(ref);
  return h("div", { className: "ros-operations-shell", ref },
    h("aside", { className: "ros-rail", inert: blocked }, h("button", null, "rail")),
    h("header", { className: "app-topbar", inert: prior || blocked }, "topbar"),
    h("main", { className: "app-main" }, children),
    h("div", { "data-section-portal-host": "menu" }, "portal host"),
  );
}

test("shell locks compose and restore preexisting inert without disabling app-main or portal hosts", async () => {
  query.matches = true;
  function App({ first = true, second = true }) {
    return h(React.Fragment, null,
      h(DeclarativeShell, { prior: true }, first && h(Layer, { id: "first" }), second && h(Layer, { id: "second" })),
      h(DeclarativeShell, null, "independent shell"),
    );
  }
  const view = await mount(App);
  try {
    const rail = view.element.querySelector(".ros-rail"), header = view.element.querySelector(".app-topbar");
    assert.equal(rail.hasAttribute("inert"), true);
    assert.equal(header.hasAttribute("inert"), true);
    assert.equal(view.element.querySelectorAll(".ros-rail")[1].hasAttribute("inert"), false, "an independent shell does not inherit the lock");
    assert.equal(view.element.querySelector(".app-main").hasAttribute("inert"), false);
    assert.equal(view.element.querySelector("[data-section-portal-host]").hasAttribute("inert"), false);
    await view.render({ first: true, second: false });
    assert.equal(rail.hasAttribute("inert"), true, "one release does not unlock another panel's shell");
    await view.render({ first: false, second: false });
    assert.equal(rail.hasAttribute("inert"), false);
    assert.equal(header.hasAttribute("inert"), true, "previous inert state survives the final release");
  } finally { await view.unmount(); }
});

test("a nested portal keeps focus and the outer shell lock until its owning panel closes", async () => {
  query.matches = true;
  const host = document.createElement("div");host.dataset.sectionPortalHost = "menu";document.body.append(host);
  function App() {
    const [outer,setOuter]=React.useState(false),[inner,setInner]=React.useState(false);
    return h(DeclarativeShell, null,
      h("button", {id:"layer-launcher",onClick:()=>setOuter(true)}, "open"),
      outer && h(Layer, {id:"outer",onClose:()=>setOuter(false)},
        h("button", {id:"portal-launcher",onClick:()=>setInner(true)}, "nested"),
        inner && createPortal(h(Layer,{id:"inner",onClose:()=>setInner(false)}),host)),
    );
  }
  const view=await mount(App);
  try {
    const launcher=view.element.querySelector("#layer-launcher");launcher.focus();await click(launcher);
    await waitFor(()=>document.activeElement?.id==="portal-launcher");
    await click(document.activeElement);
    await waitFor(()=>host.contains(document.activeElement));
    assert.equal(host.hasAttribute("inert"),false);
    await key("Escape");
    assert.equal(host.querySelector('[role="dialog"]'),null);
    assert.equal(document.activeElement?.id,"portal-launcher");
    assert.equal(view.element.querySelector(".ros-rail").hasAttribute("inert"),true);
    await key("Escape");
    assert.equal(view.element.querySelector(".ros-rail").hasAttribute("inert"),false);
    assert.equal(document.activeElement===launcher,true);
  } finally {await view.unmount();host.remove();}
});
