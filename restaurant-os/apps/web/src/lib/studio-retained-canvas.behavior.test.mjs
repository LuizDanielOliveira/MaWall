import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, act, deferred, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { loadSectionResourceModules } from "./test-support/section-portal-fixture.mjs";

const require = createRequire(import.meta.url);
const { createRoot: createDOMRoot } = require("react-dom/client");
// Hooks and owner/scope components, sharing one context (the bundle's shape).
const ownerModule = loadSectionResourceModules();
const { SectionResourceOwner, createSectionResourceManager } = ownerModule;
const SectionSwap = loadComponent("components/layout/SectionSwap.tsx", {
  "../../lib/section-resource-owner": ownerModule,
  "../../lib/section-resource-scope": ownerModule,
}).SectionSwap;

test("resource owner reuses a section lease and permanently disposes revoked/removed leases once", () => {
  const manager = createSectionResourceManager();
  const key = {};
  let connected = true;
  let disposed = 0;
  const resource = { connected: () => connected, dispose: () => { disposed += 1; } };
  assert.equal(manager.acquire("floor", key, () => resource), resource);
  assert.equal(manager.acquire("floor", key, () => assert.fail("same lease recreated")), resource);
  manager.reconcile(new Set(["floor"]));
  assert.equal(disposed, 0);
  manager.reconcile(new Set(["orders"]));
  assert.equal(disposed, 1);
  manager.release(key, resource);
  manager.dispose();
  assert.equal(disposed, 1);
  assert.throws(() => manager.acquire("floor", {}, () => resource), /disposed/);
  const other = createSectionResourceManager();
  other.acquire("floor", key, () => resource);
  connected = false;
  other.reconcile(new Set(["floor"]));
  assert.equal(disposed, 2, "native DOM removal also releases the resource");
});

// Real React/Activity on both sides of the root boundary. The Fiber transport
// is a deterministic adapter: these tests prove lifecycle/ownership, not WebGL,
// projection/latency, or the native 500ms R3F disposal. Browser matrix proves those.
async function fixture(t, { pendingRenderer = false, pendingScene = false } = {}) {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const previousRO = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
  const previousPointer = Object.getOwnPropertyDescriptor(globalThis, "PointerEvent");
  const observers = [];
  HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(8, 4, 640, 400);
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class {
    constructor(callback) { this.callback = callback; this.connected = false; observers.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  } });
  Object.defineProperty(globalThis, "PointerEvent", { configurable: true, value: class extends Event {
    constructor(type, options) { super(type, options); this.pointerId = options.pointerId; }
  } });
  t.after(() => {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    for (const [key, descriptor] of [["ResizeObserver", previousRO], ["PointerEvent", previousPointer]]) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  const RootContext = React.createContext(null);
  const Language = React.createContext({ i18n: { language: "pt" }, defaultNS: "salonStudio" });
  const roots = [];
  const rendererGate = deferred();
  const sceneGate = deferred();
  let sceneReady = !pendingScene;
  const renderer = { disposed: 0, lost: 0, dispose() { this.disposed += 1; }, forceContextLoss() { this.lost += 1; } };
  const gl = pendingRenderer ? () => rendererGate.promise : () => renderer;
  const api = {
    extend() {},
    events: () => ({}),
    useThree: selector => { const state = React.useContext(RootContext); return selector ? selector(state) : state; },
    createRoot(canvas) {
      const host = document.createElement("div");
      const reactRoot = createDOMRoot(host);
      const state = {
        camera: { pan: 0 }, size: null, gl: null, frameloop: "never", invalidates: 0,
        get: () => state,
        events: { enabled: false, connected: false, connect(target) { this.connected = target; }, disconnect() { this.connected = false; } },
        setEvents(next) { Object.assign(state.events, next); },
        setFrameloop(next) { state.frameloop = next; },
        invalidate() { state.invalidates += 1; },
      };
      const root = { canvas, host, state, unmounts: 0, renders: 0, configurations: [],
        async configure(next) {
          root.configurations.push(next);
          if (!state.gl) state.gl = await next.gl({ canvas });
          // Fiber's computeInitialSize merges the supplied size this way.
          state.size = { width: 0, height: 0, top: 0, left: 0, ...next.size };
          assert.deepEqual(state.size, { width: 640, height: 400, top: 4, left: 8 },
            "real DOMRect prototype getters must reach Fiber as enumerable dimensions");
          state.dpr = next.dpr;
          state.frameloop = next.frameloop;
          return root;
        },
        render(node) {
          root.renders += 1;
          reactRoot.render(React.createElement(RootContext.Provider, { value: state }, node));
          return { getState: () => state };
        },
        unmount() { root.unmounts += 1; queueMicrotask(() => reactRoot.unmount()); state.gl?.dispose(); },
      };
      roots.push(root);
      return root;
    },
  };
  const { StudioRetainedCanvas } = loadComponent("components/floor-map/StudioRetainedCanvas.tsx", {
    "@react-three/fiber": api,
    "../../lib/section-resource-owner": ownerModule,
    "../../lib/section-resource-scope": ownerModule,
    "react-i18next": {
      I18nContext: Language,
      useTranslation: () => React.useContext(Language),
      I18nextProvider: ({ i18n, defaultNS, children }) => React.createElement(Language.Provider, { value: { i18n, defaultNS } }, children),
    },
  });
  const effects = { mounts: 0, cleanups: 0, pulses: 0 };
  function Scene({ label }) {
    const language = React.useContext(Language);
    if (!sceneReady) throw sceneGate.promise;
    const [draft] = React.useState("operator-draft");
    React.useEffect(() => {
      effects.mounts += 1;
      const pulse = () => { effects.pulses += 1; };
      document.addEventListener("studio-test-pulse", pulse);
      return () => { effects.cleanups += 1; document.removeEventListener("studio-test-pulse", pulse); };
    }, []);
    return React.createElement("output", { "data-scene": label }, `${label}:${draft}:${language.i18n.language}:${language.defaultNS}`);
  }
  let change;
  function Host() {
    const [current, setCurrent] = React.useState({ identity: "scope-A", active: "floor",
      allowed: ["floor", "orders"], dpr: 1.5, label: "current", language: "pt" });
    change = update => setCurrent(value => ({ ...value, ...update }));
    const canvas = React.createElement(StudioRetainedCanvas, { gl, dpr: current.dpr, frameloop: "demand" },
      React.createElement(Scene, { label: current.label }));
    return React.createElement(Language.Provider, { value: { i18n: { language: current.language }, defaultNS: "salonStudio" } },
      React.createElement(SectionResourceOwner, { key: current.identity, sections: current.allowed, activeSection: current.active },
        React.createElement(React.Suspense, { fallback: React.createElement("p", { "data-outer-loading": true }, "loading") },
        React.createElement(SectionSwap, { activeKey: current.active, sections: current.allowed.map(key => ({ key,
          node: key === current.active ? key === "floor" ? canvas : React.createElement("div", null, "orders") : null })) }))));
  }
  const view = await mount(Host);
  if (!pendingRenderer && !pendingScene) await waitFor(() => roots[0]?.host.querySelector("[data-scene]"));
  return { ...view, roots, effects, observers, renderer, rendererGate,
    async resolveScene() { await act(async () => { sceneReady = true; sceneGate.resolve(); }); await flush(); },
    async change(update) { await act(async () => change(update)); await flush(); },
  };
}

test("real Activity retains canvas/root/camera, pauses effects, and reveals current DPR/data/language", async t => {
  const view = await fixture(t);
  try {
    const canvas = view.element.querySelector("canvas");
    const root = view.roots[0];
    root.state.camera.pan = 17;
    await view.change({ active: "orders" });
    assert.equal(root.unmounts, 0);
    assert.equal(root.state.frameloop, "never");
    assert.equal(root.state.events.enabled, false);
    assert.equal(root.state.events.connected, false);
    assert.equal(view.effects.cleanups, 1);
    document.dispatchEvent(new Event("studio-test-pulse"));
    assert.equal(view.effects.pulses, 0);
    const oldObserver = view.observers[0];
    assert.equal(oldObserver.connected, false);
    const oldRenders = root.renders;
    await act(async () => oldObserver.callback());
    assert.equal(root.renders, oldRenders, "queued observer callbacks cannot revive hidden scene");
    await view.change({ dpr: 1, label: "fresh-authority", language: "en" });
    assert.equal(root.state.dpr, 1.5, "hidden scene does not configure/render new data");
    await view.change({ active: "floor" });
    await waitFor(() => root.host.textContent.includes("fresh-authority:operator-draft:en:salonStudio"));
    assert.equal(view.element.querySelector("canvas"), canvas);
    assert.equal(view.roots.length, 1);
    assert.equal(root.state.camera.pan, 17);
    assert.equal(root.state.dpr, 1);
    assert.equal(root.state.frameloop, "demand");
    assert.equal(root.state.events.enabled, true);
    assert.equal(view.effects.mounts, 2);
    assert.ok(root.state.invalidates > 0);
    await view.change({ active: "orders" });
    await view.change({ dpr: 1.5 });
    await view.change({ active: "floor" });
    assert.equal(view.roots.length, 1);
    assert.equal(root.state.dpr, 1.5);
  } finally { await view.unmount(); await flush(); }
});

test("eviction disposes a hidden root and identity replacement never inherits it", async t => {
  const view = await fixture(t);
  try {
    const original = view.roots[0];
    await view.change({ active: "orders" });
    await view.change({ allowed: ["orders"] });
    assert.equal(original.unmounts, 1);
    assert.equal(view.element.querySelector("canvas"), null);
    await view.change({ identity: "scope-B", active: "floor", allowed: ["floor", "orders"] });
    await waitFor(() => view.roots[1]?.host.querySelector("[data-scene]"));
    assert.notEqual(view.roots[1].canvas, original.canvas);
    assert.equal(original.unmounts, 1);
  } finally { await view.unmount(); await flush(); }
  assert.ok(view.roots.every(root => root.unmounts === 1));
});

test("late async renderer after identity disposal cannot render/reconnect and is released", async t => {
  const view = await fixture(t, { pendingRenderer: true });
  const root = view.roots[0];
  await view.unmount();
  await flush();
  await act(async () => view.rendererGate.resolve(view.renderer));
  await flush();
  assert.equal(root.unmounts, 1);
  assert.equal(root.renders, 0);
  assert.equal(root.state.events.connected, false);
  assert.equal(view.renderer.disposed, 1);
  assert.equal(view.renderer.lost, 1);
});

test("a genuinely suspended scene pauses the renderer without destroying its own loading signal", async t => {
  const view = await fixture(t, { pendingScene: true });
  try {
    await waitFor(() => view.element.querySelector("[data-outer-loading]"));
    const root = view.roots[0];
    const renders = root.renders;
    await flush(); await flush();
    assert.equal(root.renders, renders, "pending child must not cause repeated hide/reveal renders");
    assert.equal(root.state.frameloop, "never");
    assert.equal(root.state.events.enabled, false);
    assert.equal(root.unmounts, 0);
    await view.change({ active: "orders" });
    assert.equal(root.state.frameloop, "never");
    await view.resolveScene();
    assert.equal(root.state.frameloop, "never", "resolution while inactive cannot draw the hidden scene");
    await view.change({ active: "floor", label: "current-after-suspense" });
    await waitFor(() => root.host.textContent.includes("current-after-suspense"));
    assert.equal(view.roots.length, 1);
    assert.equal(root.state.frameloop, "demand");
    assert.equal(view.element.querySelector("[data-outer-loading]"), null);
  } finally { await view.unmount(); await flush(); }
});

test("hiding cancels an active pointer on both native canvas and event container", async t => {
  const view = await fixture(t);
  try {
    const root = view.roots[0];
    const canvas = root.canvas;
    const container = canvas.parentElement;
    const seen = [];
    canvas.addEventListener("pointercancel", event => seen.push(`canvas:${event.pointerId}`));
    container.addEventListener("pointercancel", event => seen.push(`container:${event.pointerId}`));
    canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 31, bubbles: true }));
    await view.change({ active: "orders" });
    assert.deepEqual(seen, ["canvas:31", "container:31"]);
    await view.change({ active: "floor" });
    await view.change({ active: "orders" });
    assert.equal(seen.length, 2, "an ended gesture is not replayed on the next hide");
  } finally { await view.unmount(); await flush(); }
});

test("a pending child resolving in the active section releases outer Suspense and resumes drawing", async t => {
  const view = await fixture(t, { pendingScene: true });
  try {
    await waitFor(() => view.element.querySelector("[data-outer-loading]"));
    const root = view.roots[0];
    await view.resolveScene();
    await waitFor(() => root.host.querySelector("[data-scene]") &&
      !view.element.querySelector("[data-outer-loading]") && root.state.frameloop === "demand");
    assert.equal(view.roots.length, 1);
    assert.equal(view.element.querySelector("canvas"), root.canvas);
    assert.equal(root.unmounts, 0);
    assert.equal(root.state.events.enabled, true);
    assert.ok(root.state.invalidates > 0);
  } finally { await view.unmount(); await flush(); }
});

test("CameraFit reconnect preserves operator pose, while a real fit request still executes", async () => {
  const ts = require("typescript");
  const source = readFileSync(new URL("../components/floor-map/SalonStudioScene.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("SalonStudioScene.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "CameraFit");
  assert.ok(declaration, "execute the real CameraFit function");
  const THREE = require("three");
  const camera = new THREE.OrthographicCamera();
  const state = { camera, size: { width: 640, height: 400 }, invalidate() {} };
  const body = ts.transpileModule(`${declaration.getText(ast)}\nexports.CameraFit = CameraFit;`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  // Test only: `body` is CameraFit from this repository's source, transpiled just above.
  // nosemgrep: mawall.javascript.no-dynamic-code-evaluation
  new Function("exports", "useEffect", "useRef", "useThree", "Vector3", body)(exports,
    React.useEffect, React.useRef, selector => selector(state), THREE.Vector3);
  let change;
  const room = { id: "room", width: 900, depth: 600 };
  function Host() {
    const [current, setCurrent] = React.useState({ visible: true, fitKey: 0 });
    change = next => setCurrent(value => ({ ...value, ...next }));
    return React.createElement(React.Activity, { mode: current.visible ? "visible" : "hidden" },
      React.createElement(exports.CameraFit, { room, zoom: 1, fitKey: current.fitKey }));
  }
  const view = await mount(Host);
  try {
    camera.position.set(70, 50, 40); camera.zoom = 37;
    await act(async () => change({ visible: false }));
    await act(async () => change({ visible: true }));
    assert.deepEqual(camera.position.toArray(), [70, 50, 40]);
    assert.equal(camera.zoom, 37);
    await act(async () => change({ fitKey: 1 }));
    assert.notDeepEqual(camera.position.toArray(), [70, 50, 40]);
    assert.notEqual(camera.zoom, 37);
  } finally { await view.unmount(); }
});
