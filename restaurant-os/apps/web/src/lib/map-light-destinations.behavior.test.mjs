import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();
const React = await import("react");
const { MapLightDestinations, MapLightDestinationsSlot } =
  await import("../components/delivery/MapLightDestinations.tsx");
const { createLightPinsStore } =
  await import("../components/delivery/light-pins-store.ts");

test("map destinations mount only on native disclosure, preserve every ID and use the current selection owner", async (t) => {
  const dom = new JSDOM('<main id="root"></main>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const prior = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  let labelReads = 0;
  const pins = Array.from({ length: 1000 }, (_, index) => ({
    id: `destination-${index}`,
    get label() {
      labelReads++;
      return `Destino ${index}, Rua Completa 1234`;
    },
  }));
  const calls = [];
  const onSelect = { current: (id) => calls.push(["first", id]) };
  const props = { pins, onSelect, label: "Paradas fora do foco do mapa" };
  const render = (value = props) =>
    React.act(async () => {
      root.render(React.createElement(MapLightDestinations, value));
    });
  const toggle = async () =>
    React.act(async () => {
      document.querySelector("summary").click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  await render();
  assert.equal(document.querySelector("details").open, false);
  assert.equal(document.querySelectorAll("summary").length, 1);
  assert.equal(document.querySelectorAll("li, button").length, 0);
  assert.equal(
    labelReads,
    0,
    "closed disclosure does not read/render every label",
  );
  assert.match(document.querySelector("summary").textContent, /1000/);

  await toggle();
  assert.equal(document.querySelector("details").open, true);
  const buttons = [...document.querySelectorAll("li button")];
  assert.equal(
    buttons.length,
    pins.length,
    "no destination is dropped or paginated away",
  );
  assert.equal(buttons[999].textContent, "Destino 999, Rua Completa 1234");
  await React.act(async () => buttons[999].click());
  assert.deepEqual(calls, [["first", "destination-999"]]);

  labelReads = 0;
  onSelect.current = (id) => calls.push(["current", id]);
  await render();
  assert.equal(
    labelReads,
    0,
    "unrelated parent updates do not rebuild the expanded list",
  );
  assert.equal(document.querySelectorAll("li button")[999], buttons[999]);
  await React.act(async () => buttons[0].click());
  assert.deepEqual(calls.at(-1), ["current", "destination-0"]);

  await render({ ...props, pins: [{ id: "new-run", label: "Outro destino" }] });
  assert.equal(document.querySelectorAll("li button").length, 1);
  await React.act(async () => document.querySelector("li button").click());
  assert.deepEqual(calls.at(-1), ["current", "new-run"]);
  await toggle();
  assert.equal(document.querySelector("details").open, false);
  assert.equal(document.querySelectorAll("li, button").length, 0);
});

test("18/10/2026: a lista leve assina o armazem; o motor nao precisa re-renderizar por ela", async (t) => {
  const store = createLightPinsStore();
  let notified = 0;
  const unsubscribe = store.subscribe(() => notified++);
  const empty = store.get();
  store.update((current) => current);
  assert.equal(notified, 0, "a mesma referencia nao avisa ninguem");
  const two = [
    { id: "a", label: "Destino A" },
    { id: "b", label: "Destino B" },
  ];
  store.update(() => two);
  assert.equal(notified, 1);
  assert.equal(store.get(), two);
  unsubscribe();
  store.update(() => empty);
  assert.equal(notified, 1, "quem saiu nao e mais avisado");

  const dom = new JSDOM('<main id="root"></main>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const prior = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  // O "motor": renderiza o slot uma vez e conta os proprios renders.
  let engineRenders = 0;
  const onSelect = { current: () => {} };
  function Engine() {
    engineRenders++;
    return React.createElement(MapLightDestinationsSlot, {
      store,
      label: "Paradas fora do foco do mapa",
      onSelect,
    });
  }
  await React.act(async () => root.render(React.createElement(Engine)));
  assert.equal(document.querySelectorAll("details").length, 0, "sem pino leve, sem lista");
  await React.act(async () => store.update(() => two));
  assert.match(document.querySelector("summary").textContent, /\(2\)/);
  await React.act(async () => store.update(() => two.slice(0, 1)));
  assert.match(document.querySelector("summary").textContent, /\(1\)/);
  await React.act(async () => store.update(() => empty));
  assert.equal(document.querySelectorAll("details").length, 0);
  assert.equal(engineRenders, 1, "a lista mudou tres vezes e o motor renderizou so na montagem");
});
