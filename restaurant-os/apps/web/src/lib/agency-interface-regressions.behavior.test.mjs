import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

const translate = { useTranslation: () => ({ t: (key, values = {}) => `${key}${Object.keys(values).length ? ` ${JSON.stringify(values)}` : ""}` }) };
async function key(element, key, extra = {}) {
  const event = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  await act(async () => element.dispatchEvent(event));
  await flush();
  return event;
}

test("product row keeps native child keys and activates only its own focused row", async () => {
  const { ProductRow } = loadComponent("components/menu/ProductTable.tsx", {
    "react-i18next": translate, "../../ui/formatters": { formatCurrency: String },
  });
  let selected = 0, checked = 0, actions = 0;
  const app = await mount(ProductRow, {
    product: { id: "p", name: "Test", priceCents: 1200 },
    state: { state: "SELLING", marginPercent: null, explanation: { key: "menu.state.explain.selling" } },
    stationName: null, selected: false, checked: false, canManage: true,
    onSelect: () => selected++, onToggleCheck: () => checked++, onOpenActions: () => actions++,
  });
  try {
    const checkbox = app.element.querySelector("input");
    const action = app.element.querySelector("button");
    for (const [element, value] of [[checkbox, " "], [action, "Enter"]]) {
      element.focus();
      assert.equal((await key(element, value)).defaultPrevented, false);
      assert.equal(selected, 0);
    }
    // jsdom does not synthesize the native activation. Exercise each click separately.
    await click(checkbox); await click(action);
    assert.equal(checked, 1); assert.equal(actions, 1); assert.equal(selected, 0);
    const row = app.element.querySelector('[role="row"]');
    row.focus(); await key(row, "Enter"); await key(row, " ");
    assert.equal(selected, 2);
  } finally { await app.unmount(); }
});

test("DS tabs preserve external panel IDs and reverse horizontal keys in RTL", async () => {
  const { Tabs } = loadComponent("ui/components/Tabs.tsx");
  function Example() {
    const [active, onChange] = React.useState("a");
    return React.createElement(Tabs, { active, onChange, tabs: [
      { id: "a", label: "A", tabId: "external-a", controls: "panel-a" },
      { id: "b", label: "B", tabId: "external-b", controls: "panel-b" },
      { id: "c", label: "C", tabId: "external-c", controls: "panel-c" },
    ] });
  }
  const app = await mount(Example);
  try {
    const tabs = app.element.querySelectorAll('[role="tab"]');
    tabs[0].focus();
    await key(tabs[0], "ArrowLeft"); assert.equal(document.activeElement, tabs[2]);
    await key(tabs[2], "Home"); assert.equal(document.activeElement, tabs[0]);
    await key(tabs[0], "End"); assert.equal(document.activeElement, tabs[2]);
    await key(tabs[2], "ArrowRight"); assert.equal(document.activeElement, tabs[0]);
    for (const tab of tabs) tab.style.direction = "rtl";
    await key(tabs[0], "ArrowRight");
    assert.equal(document.activeElement, tabs[2]);
    assert.equal(tabs[2].getAttribute("aria-controls"), "panel-c");
    assert.equal(tabs[2].id, "external-c");
    assert.deepEqual([...tabs].map(tab => tab.tabIndex), [-1, -1, 0]);
    await key(tabs[2], "ArrowLeft"); assert.equal(document.activeElement, tabs[0]);
    await key(tabs[0], "End"); assert.equal(document.activeElement, tabs[2]);
    await key(tabs[2], "Home"); assert.equal(document.activeElement, tabs[0]);
    assert.deepEqual([...tabs].map(tab => tab.tabIndex), [0, -1, -1]);
  } finally { await app.unmount(); }
});

test("availability groups expose one tab stop, linked panel and wrapping keyboard selection", async () => {
  const { AvailabilityNow } = loadComponent("components/menu/AvailabilityNow.tsx", { "react-i18next": translate });
  const app = await mount(AvailabilityNow, { products: [], states: new Map(), stations: [], categories: [], canManage: false, busyId: null, onToggle() {} });
  try {
    const tabs = app.element.querySelectorAll('[role="tab"]');
    tabs[0].focus();
    await key(tabs[0], "ArrowRight");
    assert.equal(document.activeElement, tabs[1]);
    assert.deepEqual([...tabs].map(tab => tab.tabIndex), [-1, 0]);
    const panel = document.getElementById(tabs[1].getAttribute("aria-controls"));
    assert.equal(panel.getAttribute("aria-labelledby"), tabs[1].id);
    await key(tabs[1], "ArrowRight"); assert.equal(document.activeElement, tabs[0]);
    await key(tabs[0], "End"); assert.equal(document.activeElement, tabs[1]);
    await key(tabs[1], "Home"); assert.equal(document.activeElement, tabs[0]);
    assert.equal((await key(tabs[0], "Tab")).defaultPrevented, false);
  } finally { await app.unmount(); }
});

test("OrderPad follows the responsive rail orientation without losing panel links", async () => {
  const observers = [];
  const previous = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; observers.push(this); } observe(element) { this.element = element; } disconnect() {} };
  const { OrderPad } = loadComponent("components/table-action/OrderPad.tsx", { "react-i18next": translate, "../../ui/formatters": { formatCurrency: String } });
  function Pad() {
    const [categoryId, onCategoryChange] = React.useState("ALL");
    return React.createElement(OrderPad, {
      categories: [["a", "A"], ["b", "B"]], categoryId, onCategoryChange, products: [], search: "",
      draftLines: [], pendingLines: [], totalCents: 0, itemCount: 0, sentTimeline: [],
      canSend: false, canEditDraft: false, canCancelDraft: false, sending: false,
    });
  }
  const app = await mount(Pad);
  try {
    const rail = app.element.querySelector(".pad-rail");
    const observer = observers.find(item => item.element === rail);
    await act(async () => { rail.style.flexDirection = "column"; observer.callback(); });
    assert.equal(rail.getAttribute("aria-orientation"), "vertical");
    const tabs = rail.querySelectorAll('[role="tab"]');
    tabs[0].focus(); await key(tabs[0], "ArrowDown");
    assert.equal(document.activeElement, tabs[1]);
    assert.equal(tabs[1].getAttribute("aria-selected"), "true");
    assert.equal(app.element.querySelector('[role="tabpanel"]').getAttribute("aria-labelledby"), tabs[1].id);
    assert.equal((await key(tabs[1], "ArrowRight")).defaultPrevented, false);
    assert.equal(document.activeElement, tabs[1]);
    await key(tabs[1], "ArrowUp"); assert.equal(document.activeElement, tabs[0]);
    await key(tabs[0], "ArrowUp"); assert.equal(document.activeElement, tabs[2]);
    await key(tabs[2], "Home"); assert.equal(document.activeElement, tabs[0]);
    await key(tabs[0], "End"); assert.equal(document.activeElement, tabs[2]);
    await key(tabs[2], "ArrowUp"); assert.equal(document.activeElement, tabs[1]);
    await act(async () => { rail.style.flexDirection = "row"; observer.callback(); });
    assert.equal(rail.getAttribute("aria-orientation"), "horizontal");
    await key(tabs[1], "ArrowRight"); assert.equal(document.activeElement, tabs[2]);
    assert.equal((await key(tabs[2], "ArrowDown")).defaultPrevented, false);
    assert.equal(document.activeElement, tabs[2]);
    assert.deepEqual([...tabs].map(tab => tab.tabIndex), [-1, -1, 0]);
  } finally { await app.unmount(); globalThis.ResizeObserver = previous; }
});

for (const language of ["pt-BR", "en-US"]) test(`Modal close uses the real ${language} catalogue`, async () => {
  const catalogue = loadComponent(`i18n/locales/${language}.ts`).default;
  const { Modal } = loadComponent("ui/components/Modal.tsx", {
    "react-i18next": { useTranslation: () => ({ t: key => key.split(".").reduce((node, part) => node[part], catalogue) }) },
    "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
    "../dialog-lifecycle": { useDialogLifecycle() {} }, "../press-origin": { applyPressOrigin() {} },
  });
  const app = await mount(Modal, { title: "Test", onClose() {} });
  try { assert.equal(document.querySelector(".ds-modal-close").getAttribute("aria-label"), language === "pt-BR" ? "Fechar" : "Close"); }
  finally { await app.unmount(); }
});

for (const kind of ["line", "bar"]) test(`Sinapse ${kind} exposes exact values, period and source without a pointer`, async () => {
  const { SinapseCharts } = loadComponent("components/brain/SinapseChart.tsx", {
    "react-i18next": translate,
    "../../ui/formatters": { formatCurrency: value => `BRL ${value / 100}`, formatNumber: String,
      getActiveFormatting: () => ({ locale: "en-US", currency: "BRL" }), formatDate: value => value },
  });
  const chart = { id: "chart", kind, title: "Revenue", unit: "currency_minor", ref: "chart:fixture",
    period: { from: "2026-10-01", to: "2026-10-13" }, note: "partial period",
    points: [{ label: "A", value: 1111 }, { label: "B", value: 4200 }] };
  const before = JSON.stringify(chart);
  const app = await mount(SinapseCharts, { charts: [chart], live: false });
  try {
    const toggle = app.element.querySelector("button");
    toggle.focus();
    assert.equal((await key(toggle, "Enter")).defaultPrevented, false);
    await click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    const data = document.getElementById(toggle.getAttribute("aria-controls"));
    assert.equal(data.classList.contains("sr-only"), false);
    assert.deepEqual([...data.querySelectorAll("tbody tr")].map(row => row.textContent), ["ABRL 11.11", "BBRL 42"]);
    for (const value of ["2026-10-01", "2026-10-13", "chart:fixture"]) assert.ok(data.textContent.includes(value));
    await click(toggle);
    assert.equal(data.className, "sr-only");
    assert.equal(document.activeElement, toggle);
    assert.equal(JSON.stringify(chart), before);
  } finally { await app.unmount(); }
});
