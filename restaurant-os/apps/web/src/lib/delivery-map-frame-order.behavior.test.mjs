import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import { JSDOM } from "jsdom";
import { React, act, deferred, flush, mount } from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const sourcePath = new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url);
const source = readFileSync(sourcePath, "utf8");
const ast = ts.createSourceFile(sourcePath.pathname, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function declares(node, name) {
  return ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
    ts.isIdentifier(declaration.name) && declaration.name.text === name);
}
const declaration = ast.statements.find(node => declares(node, "RoutesDeliveries"))
  ?.declarationList.declarations.find(node => node.name.getText(ast) === "RoutesDeliveries");
assert.ok(declaration?.initializer && ts.isCallExpression(declaration.initializer));
const component = declaration.initializer.arguments.find(node => ts.isFunctionExpression(node));
assert.ok(component?.body, "real memoized RoutesDeliveries function must exist");
const names = ["panelRef", "pageRef", "hasToken", "mapFrame"];
const body = [...component.body.statements];
for (const name of names)
  assert.equal(body.filter(node => declares(node, name)).length, 1, `one real ${name} declaration`);
const isGutterEffect = node => ts.isExpressionStatement(node) &&
  ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === "useLayoutEffect" &&
  node.getText(ast).includes("root.dataset.rdPage");
assert.equal(body.filter(isGutterEffect).length, 1, "one real gutter layout effect");
const setup = body.filter(node => names.some(name => declares(node, name)) || isGutterEffect(node));
const tokenGuard = body.find(node => ts.isIfStatement(node) && node.getText(ast) === "if (!token) return null;");
assert.ok(tokenGuard, "preserve the real missing-token render guard");
const helperNames = ["INSPECTOR_RESERVE_PX", "MAP_FRAME_WIDE", "MAP_FRAME_TABLET", "MAP_FRAME_NARROW", "MAP_FRAME_QUERIES"];
const helpers = ast.statements.filter(node => helperNames.some(name => declares(node, name)) ||
  (ts.isFunctionDeclaration(node) && ["readMapFrame", "useMapFrame"].includes(node.name?.text)));
assert.equal(helpers.length, helperNames.length + 2, "all real geometry helpers are present");
// Execute the actual refs, effects and map-frame hook in their ORIGINAL source order.
// Reordering setup here would conceal the regression. Only the surrounding JSX
// and operational/API hooks are omitted; this test does not certify native timing.
const adapter = ts.transpileModule(`
const { useRef, useState, useLayoutEffect } = React;
${helpers.map(node => node.getText(ast)).join("\n")}
function GeometryProbe({ token, dockOpen = false, inspector = null }) {
  ${setup.map(node => node.getText(ast)).join("\n")}
  ${tokenGuard.getText(ast)}
  return React.createElement("div", { className: "rd-page", ref: pageRef },
    React.createElement("aside", { className: "rd-panel", ref: panelRef },
      React.createElement("input", { defaultValue: "retained draft" })),
    React.createElement("output", null, JSON.stringify(mapFrame)));
}
module.exports = { GeometryProbe };
`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const loaded = { exports: {} };
vm.runInThisContext(`(function(React,module){\n${adapter}\n})`, { filename: sourcePath.pathname })(React, loaded);
const { GeometryProbe } = loaded.exports;

async function fixture(t, initial = {}, { noObserver = false } = {}) {
  const dom = new JSDOM("<html><body></body></html>", {
    url: "https://mawall.test/app/delivery", pretendToBeVisual: true,
  });
  const env = dom.window;
  const reads = [], observers = [], resizeListeners = new Set(), queries = new Map();
  const nativeRect = env.HTMLElement.prototype.getBoundingClientRect;
  env.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.matches(".rd-page, .rd-panel")) reads.push({
      node: this, gutterReady: env.document.documentElement.hasAttribute("data-rd-page"),
      connected: this.isConnected,
    });
    return nativeRect.call(this);
  };
  env.matchMedia = media => {
    if (!queries.has(media)) queries.set(media, {
      media, matches: false, listeners: new Set(),
      addEventListener(type, listener) { if (type === "change") this.listeners.add(listener); },
      removeEventListener(type, listener) { if (type === "change") this.listeners.delete(listener); },
    });
    return queries.get(media);
  };
  const nativeAdd = env.addEventListener.bind(env), nativeRemove = env.removeEventListener.bind(env);
  env.addEventListener = (type, listener, options) => {
    if (type === "resize") resizeListeners.add(listener);
    return nativeAdd(type, listener, options);
  };
  env.removeEventListener = (type, listener, options) => {
    if (type === "resize") resizeListeners.delete(listener);
    return nativeRemove(type, listener, options);
  };
  class Observer {
    constructor(callback) { this.callback = callback; this.targets = new Set(); this.disconnected = false; observers.push(this); }
    observe(node) { this.targets.add(node); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
    notify() { if (!this.disconnected) this.callback([]); }
  }
  const globals = { window: env, document: env.document, navigator: env.navigator,
    HTMLElement: env.HTMLElement, ResizeObserver: noObserver ? undefined : Observer };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const gate = deferred();
  let gateResolved = false, view, unmounted = false;
  let props = { token: "synthetic-auth", hidden: false, blocked: false, ui2: true, ...initial };
  function Gate({ blocked }) { if (blocked && !gateResolved) throw gate.promise; return null; }
  function Host(current) {
    return React.createElement("main", { "data-ui-version": current.ui2 ? "2" : "1" },
      React.createElement(React.Activity, { mode: current.hidden ? "hidden" : "visible" },
        React.createElement(React.Suspense, { fallback: React.createElement("p", { "data-fallback": true }, "Waiting") },
          React.createElement(GeometryProbe, current), React.createElement(Gate, current))));
  }
  async function unmount() { if (!unmounted && view) { unmounted = true; await view.unmount(); } }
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
  return {
    env, view, reads, observers, resizeListeners, queries, unmount,
    page: () => view.element.querySelector(".rd-page"),
    panel: () => view.element.querySelector(".rd-panel"),
    gutterReady: () => env.document.documentElement.hasAttribute("data-rd-page"),
    liveObservers: () => observers.filter(observer => !observer.disconnected),
    mediaListenerCount: () => [...queries.values()].reduce((sum, query) => sum + query.listeners.size, 0),
    clearReads() { reads.length = 0; },
    async render(delta) { props = { ...props, ...delta }; await view.render(props); },
    async notifyResize() { await act(async () => { for (const observer of observers) observer.notify(); }); await flush(); },
    async windowResize() { await act(async () => env.dispatchEvent(new env.Event("resize"))); await flush(); },
    async resolveGate() { await act(async () => { gateResolved = true; gate.resolve(); await gate.promise; }); await flush(); },
  };
}

function assertReadyReads(f) {
  assert.ok(f.reads.length >= 2, "real useMapFrame must synchronously read the attached panel and page");
  assert.deepEqual(f.reads.slice(0, 2).map(read => read.node), [f.panel(), f.page()]);
  assert.ok(f.reads.every(read => read.gutterReady && read.connected), "gutter flag precedes EVERY BCR read");
}
function assertClean(f) {
  assert.equal(f.gutterReady(), false);
  assert.equal(f.liveObservers().length, 0);
  assert.equal(f.resizeListeners.size, 0);
  assert.equal(f.mediaListenerCount(), 0);
}

test("gutter flag is installed before the first real map-frame measurement and removed on unmount", async t => {
  const f = await fixture(t);
  assertReadyReads(f);
  assert.equal(f.liveObservers().length, 1);
  assert.deepEqual([...f.liveObservers()[0].targets], [f.panel(), f.page()]);
  assert.equal(f.resizeListeners.size, 1);
  assert.equal(f.mediaListenerCount(), 2);
  f.clearReads();
  await f.notifyResize();
  assertReadyReads(f);
  await f.unmount();
  assertClean(f);
});

test("Activity hidden/reveal cleans subscriptions and measures retained nodes after restoring the gutter", async t => {
  const f = await fixture(t);
  const page = f.page(), panel = f.panel(), input = panel.querySelector("input");
  input.value = "operator draft";
  await f.render({ hidden: true });
  assertClean(f);
  f.clearReads();
  await f.notifyResize();
  await f.windowResize();
  assert.deepEqual(f.reads, [], "hidden page has no subscribed geometry work");
  await f.render({ hidden: false });
  assert.equal(f.page(), page);
  assert.equal(f.panel(), panel);
  assert.equal(panel.querySelector("input").value, "operator draft");
  assertReadyReads(f);
  assert.equal(f.liveObservers().length, 1);
  assert.equal(f.resizeListeners.size, 1);
  assert.equal(f.mediaListenerCount(), 2);
});

test("Suspense fallback cleans the layout effects and reveal restores the gutter before measurement", async t => {
  const f = await fixture(t);
  const page = f.page();
  await f.render({ blocked: true });
  assert.ok(f.view.element.querySelector("[data-fallback]"));
  assertClean(f);
  f.clearReads();
  await f.windowResize();
  assert.deepEqual(f.reads, []);
  await f.resolveGate();
  assert.equal(f.view.element.querySelector("[data-fallback]"), null);
  assert.equal(f.page(), page);
  assertReadyReads(f);
  assert.equal(f.liveObservers().length, 1);
});

test("missing auth token disables refs and effects; token restoration preserves setup order", async t => {
  const f = await fixture(t, { token: null });
  assert.equal(f.page(), null);
  assert.deepEqual(f.reads, []);
  assertClean(f);
  await f.render({ token: "first-auth" });
  assertReadyReads(f);
  const page = f.page(), observer = f.liveObservers()[0];
  f.clearReads();
  await f.render({ token: "rotated-auth" });
  assert.equal(f.page(), page);
  assert.equal(f.liveObservers()[0], observer);
  assert.deepEqual(f.reads, [], "truthy auth rotation does not repeat geometry setup");
  await f.render({ token: null });
  assertClean(f);
  assert.equal(f.page(), null);
  await f.render({ token: "restored-auth" });
  assertReadyReads(f);
});

test("outside UI2 the existing gutter guard remains", async t => {
  const outside = await fixture(t, { ui2: false });
  assert.equal(outside.gutterReady(), false);
  assert.ok(outside.reads.length >= 2);
  assert.ok(outside.reads.every(read => !read.gutterReady && read.connected));
  await outside.unmount();
  assertClean(outside);
});

test("without ResizeObserver, initial and window-resize reads still see the same gutter policy", async t => {
  const f = await fixture(t, {}, { noObserver: true });
  assertReadyReads(f);
  assert.equal(f.liveObservers().length, 0);
  assert.equal(f.resizeListeners.size, 1);
  f.clearReads();
  await f.windowResize();
  assertReadyReads(f);
  await f.render({ hidden: true });
  assertClean(f);
});

test("delivery keeps its conditional gutter override and the shell keeps the stable default", () => {
  const deliveryCss = readFileSync(new URL("../components/delivery/delivery-v2.css", import.meta.url), "utf8");
  const shellCss = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(deliveryCss, /html\[data-rd-page\]\s*\{\s*scrollbar-gutter:\s*auto;\s*\}/);
  assert.match(shellCss, /(?:^|\n)html\s*\{[^}]*scrollbar-gutter:\s*stable;/);
});
