import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();
const React = await import("react");
const { OrdersToolbar } =
  await import("../components/orders/OrdersToolbar.tsx");
const { OrdersDisclosure } =
  await import("../components/orders/OrdersDisclosure.tsx");
await initPtBrI18n();

async function mount(t, component) {
  const dom = new JSDOM(
    '<div id="root"></div><button id="outside">Outside</button>',
    { url: "https://mawall.test", pretendToBeVisual: true },
  );
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  await React.act(async () => root.render(component));
  const flush = () =>
    React.act(async () => new Promise((done) => setTimeout(done, 0)));
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of previous) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  return {
    document: dom.window.document,
    window: dom.window,
    flush,
    click: async (element) => {
      await React.act(async () => element.click());
      await flush();
    },
  };
}

test("filtros aplicados ficam visiveis, removem individualmente e limpam o recorte inteiro", async (t) => {
  const changes = [];
  const h = await mount(
    t,
    React.createElement(OrdersToolbar, {
      filters: {
        origin: "INTERNAL",
        status: "READY",
        tableId: "t1",
        period: "7d",
        sort: "oldest",
        lateOnly: true,
        search: "Ana",
      },
      tables: [{ id: "t1", name: "Varanda", code: "1" }],
      refreshing: false,
      originCounts: null,
      onChange: (next) => changes.push(next),
      onRefresh() {},
    }),
  );
  const active = h.document.querySelector('[aria-label="Filtros ativos"]');
  assert.ok(active);
  assert.equal(
    active.querySelectorAll('[aria-label^="Remover filtro:"]').length,
    7,
  );
  assert.match(active.textContent, /Casa/);
  assert.match(active.textContent, /Ana/);
  assert.match(active.textContent, /Varanda/);
  assert.equal(
    h.document.querySelectorAll(".orders-origin-count").length,
    0,
    "fonte nao medida nao fabrica zeros",
  );
  assert.ok(h.document.querySelector(".orders-search input[aria-label]"));
  await h.click(active.querySelector('[aria-label="Remover filtro: Varanda"]'));
  assert.deepEqual(changes.at(-1), { tableId: "ALL" });
  await h.click(active.querySelector(".orders-clear-filters"));
  assert.deepEqual(changes.at(-1), {
    status: "ALL",
    tableId: "ALL",
    period: "today",
    sort: "recent",
    lateOnly: false,
    search: "",
    origin: "ALL",
  });
});

test("filtros fecham por Escape com retorno de foco e por clique externo", async (t) => {
  const h = await mount(
    t,
    React.createElement(OrdersToolbar, {
      filters: {
        origin: "ALL",
        status: "ALL",
        tableId: "ALL",
        period: "today",
        sort: "recent",
        lateOnly: false,
        search: "",
      },
      tables: [],
      refreshing: false,
      onChange() {},
      onRefresh() {},
    }),
  );
  const trigger = h.document.querySelector(".orders-filters-button");
  await h.click(trigger);
  const popover = h.document.querySelector(".orders-filters-popover");
  assert.equal(trigger.getAttribute("aria-controls"), popover.id);
  popover.querySelector("select").focus();
  await React.act(async () =>
    popover.dispatchEvent(
      new h.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(h.document.activeElement, trigger);
  await h.click(trigger);
  await React.act(async () =>
    h.document
      .querySelector("#outside")
      .dispatchEvent(new h.window.MouseEvent("pointerdown", { bubbles: true })),
  );
  assert.equal(h.document.querySelector(".orders-filters-popover"), null);
});

test("chip de acao sozinho aparece no resumo e Limpar filtros remove esse recorte", async (t) => {
  let cleared = 0;
  const h = await mount(
    t,
    React.createElement(OrdersToolbar, {
      filters: {
        origin: "ALL",
        status: "ALL",
        tableId: "ALL",
        period: "today",
        sort: "recent",
        lateOnly: false,
        search: "",
      },
      tables: [],
      refreshing: false,
      onChange() {},
      onRefresh() {},
      actionFilter: { label: "Prontos para sair", onClear: () => cleared++ },
    }),
  );
  assert.equal(
    h.document.querySelector(".orders-filter-count").textContent,
    "1",
  );
  assert.ok(
    h.document.querySelector(
      '[aria-label="Remover filtro: Prontos para sair"]',
    ),
  );
  await h.click(h.document.querySelector(".orders-clear-filters"));
  assert.equal(cleared, 1);
  assert.equal(
    h.document.activeElement,
    h.document.querySelector(".orders-filters-button"),
  );
});

test("ferramentas preservam o comando montado e devolvem foco no Escape", async (t) => {
  const h = await mount(
    t,
    React.createElement(
      OrdersDisclosure,
      { label: "Ferramentas", className: "orders-tools" },
      React.createElement("input", {
        type: "checkbox",
        "aria-label": "Imprimir neste aparelho",
      }),
    ),
  );
  const trigger = h.document.querySelector("summary");
  const checkbox = h.document.querySelector("input");
  await h.click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  await h.click(checkbox);
  checkbox.focus();
  await React.act(async () =>
    checkbox.dispatchEvent(
      new h.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await h.flush();
  assert.equal(h.document.querySelector("details").open, false);
  assert.equal(h.document.activeElement, trigger);
  await h.click(trigger);
  assert.equal(h.document.querySelector("input"), checkbox);
  assert.equal(checkbox.checked, true);
  await React.act(async () =>
    h.document
      .querySelector("#outside")
      .dispatchEvent(new h.window.MouseEvent("pointerdown", { bubbles: true })),
  );
  assert.equal(h.document.querySelector("details").open, false);
});
