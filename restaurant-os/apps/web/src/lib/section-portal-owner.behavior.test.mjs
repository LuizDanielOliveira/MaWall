import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { sectionPortalSource as source, loadSectionPortalModules as modules } from "./test-support/section-portal-fixture.mjs";
import vm from "node:vm";
import { React, act, click, deferred, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

const require = createRequire(new URL("../../package.json", import.meta.url));
const { createPortal } = require("react-dom");
const { renderToString } = require("react-dom/server");
const ts = require("typescript");
const h = React.createElement;
function excluded(node) {
  if (!node?.isConnected) return true;
  for (let el = node; el; el = el.parentElement) if (window.getComputedStyle(el).display === "none") return true;
  return false;
}
function noOwnedHosts() {
  assert.equal(document.querySelectorAll("[data-section-portal-host]").length, 0, "React owner cleanup must remove its own targets");
}

for (const strict of [false, true]) {
  test(`owner first-sibling layout connects target before refs/layout/autofocus; StrictMode=${strict}`, async () => {
    noOwnedHosts();
    const { SectionPortalScope, useSectionPortalTarget } = modules();
    const facts = [];
    function Leaf() {
      const target = useSectionPortalTarget();
      const input = React.useRef(null);
      React.useLayoutEffect(() => {
        facts.push({ phase: "layout", connected: target.isConnected, active: target.dataset.sectionPortalActive,
          focused: document.activeElement === input.current });
      }, [target]);
      return createPortal(h("input", { autoFocus: true, "data-owner-input": true,
        ref: node => { input.current = node; if (node) facts.push({ phase: "ref", connected: node.isConnected }); } }), target);
    }
    function Host({ active = true }) {
      return h(SectionPortalScope, { section: "orders", active },
        h(React.Activity, { mode: active ? "visible" : "hidden" }, h("section", null, h(Leaf))));
    }
    const view = await mount(Host, {}, node => strict ? h(React.StrictMode, null, node) : node);
    try {
      assert.ok(facts.some(row => row.phase === "ref"));
      assert.ok(facts.some(row => row.phase === "layout"));
      assert.ok(facts.every(row => row.connected), JSON.stringify(facts));
      assert.ok(facts.filter(row => row.phase === "layout").every(row => row.active === "true" && row.focused), JSON.stringify(facts));
      const target = document.querySelector("[data-section-portal-host]");
      const input = document.querySelector("[data-owner-input]");
      await view.render({ active: false });
      assert.equal(document.querySelector("[data-section-portal-host]"), target);
      assert.ok(excluded(input));
      assert.equal(target.hasAttribute("inert"), true);
      assert.equal(target.getAttribute("aria-hidden"), "true");
      await view.render({ active: true });
      assert.equal(document.querySelector("[data-owner-input]"), input);
      assert.equal(target.style.display, "contents");
      assert.equal(target.hasAttribute("inert"), false);
      assert.equal(target.hasAttribute("aria-hidden"), false);
    } finally { await view.unmount(); }
    noOwnedHosts();
  });
}

test("context updates and React events cross the real native portal without rebinding the target", async () => {
  const { SectionPortalScope, useSectionPortalTarget } = modules();
  const Value = React.createContext("unset");
  let bubbles = 0, leaves = 0;
  function Leaf() {
    const target = useSectionPortalTarget(), value = React.useContext(Value);
    return createPortal(h("button", { "data-context-button": true, onClick: () => leaves++ }, value), target);
  }
  function Host({ value }) {
    return h(Value.Provider, { value }, h(SectionPortalScope, { section: "orders", active: true },
      h("section", { onClick: () => bubbles++ }, h(Leaf))));
  }
  const view = await mount(Host, { value: "first" });
  try {
    const target = document.querySelector("[data-section-portal-host]");
    await click(document.querySelector("[data-context-button]"));
    assert.equal(leaves, 1); assert.equal(bubbles, 1);
    await view.render({ value: "current" });
    assert.equal(document.querySelector("[data-context-button]").textContent, "current");
    assert.equal(document.querySelector("[data-section-portal-host]"), target);
  } finally { await view.unmount(); }
  noOwnedHosts();
});

test("a suspended uncommitted destination attaches no body target, even after its abandoned promise resolves", async () => {
  const { SectionPortalScope, useSectionPortalTarget } = modules();
  const gate = deferred();
  let ready = false, go;
  function Waiting() {
    useSectionPortalTarget();
    if (!ready) throw gate.promise;
    return h("p", { "data-suspended-child": true }, "ready");
  }
  function Host() {
    const [show, set] = React.useState(false); go = set;
    return h(React.Suspense, { fallback: h("p", null, "fallback") }, show ?
      h(SectionPortalScope, { section: "orders", active: true }, h(Waiting)) : h("p", { "data-original-page": true }, "original"));
  }
  const view = await mount(Host);
  try {
    await act(async () => React.startTransition(() => go(true)));
    assert.ok(view.element.querySelector("[data-original-page]"));
    noOwnedHosts();
    await act(async () => go(false));
    await act(async () => { ready = true; gate.resolve(); });
    await flush();
    assert.ok(view.element.querySelector("[data-original-page]"));
    assert.equal(view.element.querySelector("[data-suspended-child]"), null);
    noOwnedHosts();
  } finally { await view.unmount(); }
});

test("identity destruction removes active and hidden hosts without touching an unrelated body layer", async () => {
  const { SectionPortalScope, useSectionPortalTarget } = modules();
  const external = document.createElement("div"); external.dataset.unrelated = "true"; document.body.append(external);
  function Leaf({ id }) { return createPortal(h("p", { "data-identity-leaf": id }, id), useSectionPortalTarget()); }
  function Host({ identity }) {
    return h(React.Fragment, { key: identity }, ...[true, false].map((active, i) =>
      h(SectionPortalScope, { key: i, section: `section${i}`, active }, h(React.Activity,
        { mode: active ? "visible" : "hidden" }, h(Leaf, { id: `${identity}:${i}` })))));
  }
  const view = await mount(Host, { identity: "old" });
  try {
    const old = [...document.querySelectorAll("[data-section-portal-host]")]; assert.equal(old.length, 2);
    await view.render({ identity: "new" });
    assert.ok(old.every(node => !node.isConnected));
    assert.equal(document.querySelectorAll("[data-section-portal-host]").length, 2);
    assert.equal(external.isConnected, true);
  } finally { await view.unmount(); external.remove(); }
  noOwnedHosts();
});

test("active host detector ignores empty/hidden owners and shell layers but sees an active owned app layer", async () => {
  const { SectionPortalScope, useSectionPortalTarget, keep } = modules();
  function Leaf({ shellLayer }) {
    return createPortal(h("div", { "data-ui-scope": "portal", className: shellLayer ? "cmdp-root" : "dialog" }), useSectionPortalTarget());
  }
  function Host({ open, active, shellLayer }) {
    return h(SectionPortalScope, { section: "orders", active }, open ? h(Leaf, { shellLayer }) : null);
  }
  const view = await mount(Host, { open: false, active: true });
  try {
    assert.equal(keep.hasOpenSectionLayer(), false);
    await view.render({ open: true, active: true, shellLayer: true }); assert.equal(keep.hasOpenSectionLayer(), false);
    await view.render({ open: true, active: true, shellLayer: false }); assert.equal(keep.hasOpenSectionLayer(), true);
    await view.render({ open: true, active: false, shellLayer: false }); assert.equal(keep.hasOpenSectionLayer(), false);
  } finally { await view.unmount(); }
  noOwnedHosts();
});

test("the real shared Modal opens on its first commit, and body bypass preserves the original target", async () => {
  const api = modules();
  const { SectionPortalScope, SectionPortalBodyScope } = api;
  const lifecycle = loadComponent(source("ui/dialog-lifecycle.ts"));
  const observed = [];
  const { Modal } = loadComponent(source("ui/components/Modal.tsx"), {
    "../../lib/section-portals": api, "../dialog-lifecycle": lifecycle,
    "../press-origin": { applyPressOrigin: el => observed.push(el.isConnected) },
  });
  const previousStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, value: window.getComputedStyle.bind(window) });
  const gutter = document.documentElement.style.scrollbarGutter;
  document.documentElement.style.scrollbarGutter = "stable";
  function Host({ bypass }) {
    const modal = h(Modal, { title: "actual modal", onClose() {} }, h("input", { autoFocus: true, "data-real-modal-input": true }));
    return h(SectionPortalScope, { section: "floor", active: true }, bypass ? h(SectionPortalBodyScope, null, modal) : modal);
  }
  let view;
  try {
    view = await mount(Host, { bypass: false });
    const target = document.querySelector("[data-section-portal-host]");
    assert.equal(document.querySelector(".ds-modal-backdrop").parentElement, target);
    assert.ok(observed.length > 0 && observed.every(Boolean), "real Modal layout saw an already connected dialog");
    assert.equal(document.activeElement, document.querySelector("[data-real-modal-input]"));
    assert.equal(document.body.style.overflow, "hidden", "real useDialogLifecycle acquired its first-commit lock");
    await view.render({ bypass: true });
    assert.equal(document.querySelectorAll(".ds-modal-backdrop").length, 1);
    assert.equal(document.querySelector(".ds-modal-backdrop").parentElement, document.body);
  } finally {
    if (view) await view.unmount();
    document.documentElement.style.scrollbarGutter = gutter;
    if (previousStyle) Object.defineProperty(globalThis, "getComputedStyle", previousStyle); else delete globalThis.getComputedStyle;
  }
  assert.equal(document.querySelector(".ds-modal-backdrop"), null);
  assert.notEqual(document.body.style.overflow, "hidden");
  noOwnedHosts();
});

test("server scope has no DOM side effects and exposes a null portal target while preserving ordinary children", () => {
  const { SectionPortalScope, useSectionPortalTarget } = modules();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  const observed = [];
  function Child() { observed.push(useSectionPortalTarget()); return h("p", null, "ordinary SSR child"); }
  try {
    delete globalThis.document;
    const html = renderToString(h(SectionPortalScope, { section: "orders", active: true }, h(Child)));
    assert.equal(html, "<p>ordinary SSR child</p>"); assert.deepEqual(observed, [null]);
  } finally { Object.defineProperty(globalThis, "document", descriptor); }
  noOwnedHosts();
});

test("StrictMode real Modal preserves the original body-target focus chronology and close restoration", async () => {
  const api = modules();
  const lifecycle = loadComponent(source("ui/dialog-lifecycle.ts"));
  const previousStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, value: window.getComputedStyle.bind(window) });
  const gutter = document.documentElement.style.scrollbarGutter;
  document.documentElement.style.scrollbarGutter = "stable";
  async function observe(owned) {
    const facts = [];
    const actualFile = source("ui/components/Modal.tsx");
    const { Modal } = loadComponent(actualFile, {
      "../../lib/section-portals": api, "../dialog-lifecycle": lifecycle,
      "../press-origin": { applyPressOrigin: el => facts.push({ connected: el.isConnected, focused: el.contains(document.activeElement) }) },
    });
    function Host() {
      const [open, setOpen] = React.useState(false);
      const modal = h(Modal, { title: "real StrictMode dialog", onClose: () => setOpen(false) },
        h("input", { autoFocus: true, "data-autofocus": true, "data-strict-real-input": true }));
      return h(React.Fragment, null, h("button", { "data-real-launcher": true, onClick: () => setOpen(true) }, "launch"),
        open ? (owned ? h(api.SectionPortalScope, { section: "orders", active: true }, modal) : modal) : null);
    }
    const view = await mount(Host, {}, node => h(React.StrictMode, null, node));
    try {
      const launcher = view.element.querySelector("[data-real-launcher]"); launcher.focus();
      await click(launcher);
      assert.ok(facts.length >= 2, "StrictMode actually replayed the real Modal's layout");
      assert.ok(facts.every(row => row.connected), JSON.stringify(facts));
      assert.equal(facts[0].focused, true, "intrinsic autofocus succeeds in the first committed layout");
      await waitFor(() => document.activeElement === document.querySelector("[data-strict-real-input]"),
        "the canonical lifecycle's real RAF restores dialog focus after its StrictMode replay");
      await click(document.querySelector(".ds-modal-close"));
      assert.equal(document.activeElement, launcher, "normal close retains canonical launcher restoration");
      assert.equal(document.querySelector(".ds-modal-backdrop"), null);
      return facts;
    } finally { await view.unmount(); }
  }
  try {
    const original = await observe(false), candidate = await observe(true);
    assert.deepEqual(candidate, original, "the container must preserve the original modal's replay semantics");
  } finally {
    document.documentElement.style.scrollbarGutter = gutter;
    if (previousStyle) Object.defineProperty(globalThis, "getComputedStyle", previousStyle); else delete globalThis.getComputedStyle;
  }
  noOwnedHosts();
});

test("StrictMode host reconnection never steals focus deliberately moved outside its container", async () => {
  const { SectionPortalScope, useSectionPortalTarget } = modules();
  const external = document.createElement("button"); external.textContent = "external"; document.body.append(external);
  function Leaf() { return createPortal(h("input", { autoFocus: true }), useSectionPortalTarget()); }
  function Competitor() {
    React.useLayoutEffect(() => () => external.focus(), []);
    return null;
  }
  function Host() {
    return h(React.Fragment, null,
      h(SectionPortalScope, { section: "orders", active: true }, h(Leaf)), h(Competitor));
  }
  const view = await mount(Host, {}, node => h(React.StrictMode, null, node));
  try { assert.equal(document.activeElement, external); }
  finally { await view.unmount(); external.remove(); }
  noOwnedHosts();
});

test("production Routes keeps Settlement Suspense outside host elements; Dashboard explicitly bypasses table operation", () => {
  function jsxAncestors(file, name) {
    const ast = ts.createSourceFile(file, readFileSync(source(file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found = [];
    function walk(node) {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === name) {
        const chain = [];
        for (let p = node.parent; p; p = p.parent) {
          if (ts.isJsxElement(p)) chain.push(p.openingElement.tagName.getText(ast));
          if (ts.isJsxFragment(p)) chain.push("Fragment");
          if (ts.isReturnStatement(p)) break;
        }
        found.push(chain);
      }
      ts.forEachChild(node, walk);
    }
    walk(ast); return found;
  }
  assert.deepEqual(jsxAncestors("components/delivery/RoutesDeliveries.tsx", "DeliverySettlementModal"), [["Suspense", "DialogPresence", "Fragment"]]);
  assert.deepEqual(jsxAncestors("pages/OperationalDashboard.tsx", "TableOperationModal"), [["SectionPortalBodyScope"]]);
  const path = source("components/delivery/DeliverySettlementModal.tsx");
  const ast = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const targets = [];
  function portalTargets(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "createPortal") targets.push(node.arguments[1].getText(ast));
    ts.forEachChild(node, portalTargets);
  }
  portalTargets(ast);
  assert.deepEqual(targets, ["document.body"], "financial modal retains its native body target");
});

test("the actual Dashboard table-operation branch keeps body target, props, mount and close callbacks", async () => {
  const api = modules();
  function compileBoundary() {
    const path = source("pages/OperationalDashboard.tsx");
    const text = readFileSync(path, "utf8");
    const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const matches = [];
    function walk(node) {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === "TableOperationModal") {
        let branch = node.parent;
        while (branch && !ts.isIfStatement(branch)) branch = branch.parent;
        assert.ok(branch); matches.push(branch.getText(ast));
      }
      ts.forEachChild(node, walk);
    }
    walk(ast); assert.equal(matches.length, 1);
    // Compile the real branch, including its condition, props and callbacks.
    // Only the financial leaf and external setters are isolated below.
    const wrapper = `function Boundary({ values }) {
      const { tableServiceOpen, tableServiceAuthorized, selectedTable, token, products,
        tableServiceSection, sectionAccessContext, sectionPermissionSnapshot,
        tableServiceAiDecisionId, setTableServiceOpen, setTableServiceAiDecisionId,
        navigateDashboard, activeSection, refreshOperationalData } = values;
      ${matches[0]}
      return null;
    }`;
    const compiled = ts.transpileModule(wrapper, { fileName: "actual-dashboard-boundary.tsx", compilerOptions: {
      jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    } }).outputText;
    return vm.runInThisContext(`(React, SectionPortalBodyScope, TableOperationModal) => { ${compiled}; return Boundary; }`);
  }
  async function observe(original) {
    const calls = [], mounts = [], captured = [];
    function FinancialLeaf(props) {
      captured.push(props);
      React.useEffect(() => { mounts.push("mount"); return () => mounts.push("unmount"); }, []);
      return createPortal(h("div", { "data-table-leaf": true },
        h("button", { "data-table-refresh": true, onClick: props.onRefresh }, "refresh"),
        h("button", { "data-table-close": true, onClick: props.onClose }, "close")), api.useSectionPortalTarget());
    }
    const Boundary = compileBoundary()(React, api.SectionPortalBodyScope, FinancialLeaf);
    const table = { id: "synthetic-table" }, products = [{ id: "synthetic-product" }], access = { permissions: ["table.view"] };
    function Host() {
      const [open, setOpen] = React.useState(true);
      const values = { tableServiceOpen: open, tableServiceAuthorized: true, selectedTable: table,
        token: "synthetic", products, tableServiceSection: "floor", sectionAccessContext: access,
        sectionPermissionSnapshot(section, context) { assert.equal(section, "floor"); assert.equal(context, access); return context.permissions; },
        tableServiceAiDecisionId: "synthetic-decision", setTableServiceOpen(value) { calls.push(["setOpen", value]); setOpen(value); },
        setTableServiceAiDecisionId(value) { calls.push(["setDecision", value]); },
        navigateDashboard(...args) { calls.push(["navigate", ...args]); }, activeSection: "floor",
        refreshOperationalData() { calls.push(["refresh"]); } };
      const branch = h(Boundary, { values });
      return original ? branch : h(api.SectionPortalScope, { section: "floor", active: true }, branch);
    }
    const view = await mount(Host);
    try {
      assert.equal(document.querySelector("[data-table-leaf]").parentElement, document.body);
      assert.equal(captured[0].table, table); assert.equal(captured[0].products, products);
      assert.deepEqual(captured[0].permissions, ["table.view"]);
      assert.equal(captured[0].aiDecisionId, "synthetic-decision"); assert.equal(captured[0].token, "synthetic");
      await click(document.querySelector("[data-table-refresh]"));
      await click(document.querySelector("[data-table-close]"));
      assert.equal(document.querySelector("[data-table-leaf]"), null);
      assert.deepEqual(mounts, ["mount", "unmount"]);
      assert.deepEqual(calls, [["refresh"], ["setOpen", false], ["setDecision", null],
        ["navigate", "floor", { replace: true }]], "the actual close handler preserves each canonical action and its order");
      return { calls, mounts };
    } finally { await view.unmount(); }
  }
  assert.deepEqual(await observe(false), await observe(true));
  noOwnedHosts();
});
