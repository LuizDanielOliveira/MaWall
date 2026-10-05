import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import { JSDOM } from "jsdom";
import { React, act, flush, mount } from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const sourcePath = new URL("../components/orders/OrdersCenter.tsx", import.meta.url);
const source = readFileSync(sourcePath, "utf8");
const ast = ts.createSourceFile(sourcePath.pathname, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = ast.statements.find(node =>
  ts.isFunctionDeclaration(node) && node.name?.text === "OrdersCenter",
);
assert.ok(component?.body, "real OrdersCenter function must exist");
const statements = [...component.body.statements];
const refIndex = statements.findIndex(node =>
  ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
    ts.isIdentifier(declaration.name) && declaration.name.text === "workbenchRef",
  ),
);
const ref = statements[refIndex], effect = statements[refIndex + 1];
assert.ok(refIndex >= 0 && ts.isExpressionStatement(effect) &&
  ts.isCallExpression(effect.expression) && effect.expression.expression.getText(ast) === "useEffect",
"the real geometry effect must immediately follow its own ref");
assert.ok(effect.getText(ast).includes("--orders-workspace-top"));
assert.ok(effect.getText(ast).includes("--orders-content-bottom"));
// Execute the untouched source effect/ref with real React and realistic roots.
// Operational/API/financial hooks are deliberately outside this focused test;
// geometry getters are controlled, so this cannot certify native layout/timing.
const adapter = ts.transpileModule(`
const { useRef, useEffect } = React;
function GeometryProbe({ canView = true, hasWorkspace = true }) {
  ${ref.getText(ast)}
  ${effect.getText(ast)}
  if (!canView) return null;
  return React.createElement("section", { className: "orders-center", ref: workbenchRef },
    hasWorkspace ? React.createElement("div", { className: "orders-workspace" },
      React.createElement("input", { "data-operator-draft": true, defaultValue: "retained draft" })) : null);
}
module.exports = { GeometryProbe };
`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const loaded = { exports: {} };
vm.runInThisContext(`(function(React,module){\n${adapter}\n})`, { filename: sourcePath.pathname })(React, loaded);
const { GeometryProbe } = loaded.exports;

async function fixture(t, initial = {}, { noObserver = false } = {}) {
  const dom = new JSDOM("<html><body></body></html>", {
    url: "https://mawall.test/app/orders", pretendToBeVisual: true,
  });
  const env = dom.window;
  const geometry = { top: 160.2, width: 900, padding: "38px" };
  const frames = new Map(), observers = [], listeners = new Set(), events = [], writes = [];
  let nextFrame = 0, props = { hidden: false, canView: true, hasWorkspace: true, hasContent: true, ...initial };
  const originalRect = env.HTMLElement.prototype.getBoundingClientRect;
  env.HTMLElement.prototype.getBoundingClientRect = function () {
    if (!this.classList.contains("orders-workspace")) return originalRect.call(this);
    events.push("read:rect");
    return {
      left: 0, right: geometry.width, top: geometry.top, bottom: geometry.top + 600,
      x: 0, y: geometry.top, width: geometry.width, height: 600,
    };
  };
  const nativeStyle = env.getComputedStyle.bind(env);
  env.getComputedStyle = element => {
    if (!element.classList.contains("app-content")) return nativeStyle(element);
    events.push("read:padding");
    return { paddingBottom: geometry.padding };
  };
  env.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
  env.cancelAnimationFrame = id => frames.delete(id);
  const nativeAdd = env.addEventListener.bind(env), nativeRemove = env.removeEventListener.bind(env);
  env.addEventListener = (type, listener, options) => {
    if (type === "resize") listeners.add(listener);
    return nativeAdd(type, listener, options);
  };
  env.removeEventListener = (type, listener, options) => {
    if (type === "resize") listeners.delete(listener);
    return nativeRemove(type, listener, options);
  };
  class Observer {
    constructor(callback) {
      this.callback = callback;
      this.root = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(root) { this.root = root; }
    disconnect() { this.disconnected = true; }
    notify() { if (!this.disconnected) this.callback([{ target: this.root }]); }
  }
  const globals = {
    window: env, document: env.document, navigator: env.navigator,
    HTMLElement: env.HTMLElement,
    requestAnimationFrame: env.requestAnimationFrame,
    cancelAnimationFrame: env.cancelAnimationFrame,
    ResizeObserver: noObserver ? undefined : Observer,
  };
  const saved = new Map(Object.keys(globals).map(key => [
    key, Object.getOwnPropertyDescriptor(globalThis, key),
  ]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const instrumented = new WeakSet();
  function Host(current) {
    const screen = React.createElement(React.Activity, { mode: current.hidden ? "hidden" : "visible" },
      React.createElement(GeometryProbe, current));
    return current.hasContent ? React.createElement("main", { className: "app-content" }, screen) : screen;
  }
  let view, unmounted = false;
  function instrument() {
    const root = view.element.querySelector(".orders-center");
    if (!root || instrumented.has(root)) return;
    instrumented.add(root);
    const setProperty = root.style.setProperty.bind(root.style);
    root.style.setProperty = (name, value, priority) => {
      if (name.startsWith("--orders-")) {
        events.push("write:" + name);
        writes.push({ name, value, priority: priority ?? "" });
      }
      return setProperty(name, value, priority);
    };
  }
  async function unmount() {
    if (unmounted) return;
    unmounted = true;
    await view.unmount();
  }
  t.after(async () => {
    try { await unmount(); }
    finally {
      dom.window.close();
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  view = await mount(Host, props);
  instrument();
  return {
    env, view, geometry, frames, observers, listeners, events, writes, unmount,
    root: () => view.element.querySelector(".orders-center"),
    liveObservers: () => observers.filter(observer => !observer.disconnected),
    clearLog() { events.length = 0; writes.length = 0; },
    async render(delta) {
      props = { ...props, ...delta };
      await view.render(props);
      instrument();
    },
    async flushFrames() {
      const pending = [...frames.values()];
      frames.clear();
      await act(async () => { for (const callback of pending) callback(env.performance.now()); });
      await flush();
    },
    async notifyResize() {
      await act(async () => { for (const observer of observers) observer.notify(); });
      await flush();
    },
    async windowResize() {
      await act(async () => env.dispatchEvent(new env.Event("resize")));
      await flush();
    },
  };
}

const values = f => [
  f.root().style.getPropertyValue("--orders-workspace-top"),
  f.root().style.getPropertyValue("--orders-content-bottom"),
];

test("geometry reads are batched before CSS writes and retain existing rounding/padding", async t => {
  const f = await fixture(t);
  assert.equal(f.frames.size, 1);
  assert.deepEqual(f.events, [], "effect still defers measurement to its original RAF");
  await f.flushFrames();
  assert.deepEqual(f.events, [
    "read:rect", "read:padding",
    "write:--orders-workspace-top", "write:--orders-content-bottom",
  ]);
  assert.deepEqual(values(f), ["161px", "38px"]);
  assert.equal(f.liveObservers().length, 1);
  assert.equal(f.liveObservers()[0].root, f.root());
  assert.equal(f.listeners.size, 1);
});

test("equivalent ResizeObserver and window resize notifications coalesce and do not republish values", async t => {
  const f = await fixture(t);
  await f.flushFrames();
  f.clearLog();
  await f.notifyResize();
  await f.windowResize();
  await f.notifyResize();
  assert.equal(f.frames.size, 1);
  await f.flushFrames();
  assert.deepEqual(f.events, ["read:rect", "read:padding"]);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(values(f), ["161px", "38px"]);
});

test("responsive width/top/padding changes publish only changed values with all reads first", async t => {
  const f = await fixture(t);
  await f.flushFrames();
  f.clearLog();
  f.geometry.width = 420;
  f.geometry.top = 210.05;
  f.geometry.padding = "20.5px";
  await f.windowResize();
  await f.flushFrames();
  assert.deepEqual(values(f), ["211px", "20.5px"]);
  assert.deepEqual(f.events.slice(0, 2), ["read:rect", "read:padding"]);
  assert.equal(f.writes.length, 2);
  f.clearLog();
  f.geometry.width = 460;
  f.geometry.padding = "24px";
  await f.notifyResize();
  await f.flushFrames();
  assert.deepEqual(values(f), ["211px", "24px"]);
  assert.deepEqual(f.writes.map(write => write.name), ["--orders-content-bottom"]);
});

test("negative top clamps to zero and invalid padding keeps the existing zero fallback", async t => {
  const f = await fixture(t);
  f.geometry.top = -9.3;
  f.geometry.padding = "not-a-number";
  await f.flushFrames();
  assert.deepEqual(values(f), ["0px", "0px"]);
  f.clearLog();
  f.geometry.top = 0;
  f.geometry.padding = "0px";
  await f.windowResize();
  await f.flushFrames();
  assert.deepEqual(f.writes, []);
});

test("without app-content the existing16px bottom fallback does not read computed style", async t => {
  const f = await fixture(t, { hasContent: false });
  await f.flushFrames();
  assert.deepEqual(values(f), ["161px", "16px"]);
  assert.equal(f.events.includes("read:padding"), false);
});

test("Activity pauses observers/RAF/listeners and returning measures current geometry on the same DOM", async t => {
  const f = await fixture(t);
  await f.flushFrames();
  const root = f.root(), draft = root.querySelector("[data-operator-draft]");
  draft.value = "unsaved operator text";
  f.clearLog();
  await f.notifyResize();
  assert.equal(f.frames.size, 1);
  await f.render({ hidden: true });
  assert.equal(f.root(), root);
  assert.equal(f.frames.size, 0);
  assert.equal(f.liveObservers().length, 0);
  assert.equal(f.listeners.size, 0);
  f.geometry.top = 190.2;
  f.geometry.width = 600;
  f.geometry.padding = "22px";
  await f.windowResize();
  await f.notifyResize();
  await f.flushFrames();
  assert.deepEqual(f.events, [], "hidden Activity performs no measurement");
  assert.deepEqual(values(f), ["161px", "38px"]);
  await f.render({ hidden: false });
  assert.equal(f.root(), root);
  assert.equal(root.querySelector("[data-operator-draft]"), draft);
  assert.equal(draft.value, "unsaved operator text");
  assert.equal(f.frames.size, 1);
  await f.flushFrames();
  assert.deepEqual(values(f), ["191px", "22px"]);
  assert.equal(f.liveObservers().length, 1);
  assert.equal(f.listeners.size, 1);
});

test("permission removal and unmount cancel the pending frame and release geometry owners", async t => {
  const f = await fixture(t);
  assert.equal(f.frames.size, 1);
  await f.render({ canView: false });
  assert.equal(f.root(), null);
  assert.equal(f.frames.size, 0);
  assert.equal(f.liveObservers().length, 0);
  assert.equal(f.listeners.size, 0);
  await f.flushFrames();
  assert.deepEqual(f.events, []);
  await f.render({ canView: true });
  assert.equal(f.frames.size, 1);
  await f.unmount();
  assert.equal(f.frames.size, 0);
  assert.equal(f.liveObservers().length, 0);
  assert.equal(f.listeners.size, 0);
  await f.flushFrames();
  assert.deepEqual(f.events, []);
});

test("missing workspace keeps the original no-measurement fallback", async t => {
  const f = await fixture(t, { hasWorkspace: false });
  await f.flushFrames();
  assert.deepEqual(f.events, []);
  assert.deepEqual(values(f), ["", ""]);
});

test("missing ResizeObserver keeps the original no-measurement API fallback", async t => {
  const f = await fixture(t, {}, { noObserver: true });
  assert.equal(f.frames.size, 0);
  assert.equal(f.liveObservers().length, 0);
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(values(f), ["", ""]);
});
