import assert from "node:assert/strict";
import test from "node:test";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

const { useSurfacePresence, SURFACE_EXIT_MS } = loadComponent("ui/use-surface-presence.ts");
function Surface({ open }) {
  const presence = useSurfacePresence(open);
  return presence.present ? React.createElement("section", { ...presence.props, role: "dialog" }, React.createElement("button", null, "Action")) : null;
}
async function setup(t) {
  const previous = window.matchMedia;
  const listeners = new Set();
  const preference = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  window.matchMedia = () => preference;
  const app = await mount(Surface, { open: true });
  t.after(async () => { await app.unmount(); window.matchMedia = previous; });
  return { ...app, preference, listeners, node: () => app.element.querySelector("section"),
    async reduce() { await act(async () => { preference.matches = true; for (const fn of [...listeners]) fn(); }); },
    async wait() { await act(async () => new Promise(resolve => setTimeout(resolve, SURFACE_EXIT_MS + 20))); await flush(); } };
}
test("surface closes semantically immediately, keeps only an inert visual and then removes it", async t => {
  const ui = await setup(t);
  await ui.render({ open: false });
  assert.equal(ui.node().getAttribute("aria-hidden"), "true");
  assert.equal(ui.node().hasAttribute("inert"), true);
  assert.equal(ui.node().dataset.motionState, "closing");
  await ui.wait();
  assert.equal(ui.node(), null);
  assert.equal(ui.listeners.size, 0);
});
test("reopening cancels an old exit without losing the interactive surface", async t => {
  const ui = await setup(t);
  await ui.render({ open: false });
  await ui.render({ open: true });
  const node = ui.node();
  await ui.wait();
  assert.equal(ui.node(), node);
  assert.equal(node.hasAttribute("inert"), false);
  assert.equal(node.hasAttribute("aria-hidden"), false);
  assert.equal(node.dataset.motionState, "open");
  assert.equal(ui.listeners.size, 0);
});
test("enabling reduced motion during exit removes it immediately", async t => {
  const ui = await setup(t);
  await ui.render({ open: false });
  await ui.reduce();
  assert.equal(ui.node(), null);
  assert.equal(ui.listeners.size, 0);
});
test("reduced motion never retains a departing surface", async t => {
  const ui = await setup(t);
  ui.preference.matches = true;
  await ui.render({ open: false });
  assert.equal(ui.node(), null);
});
test("hiding the document cancels an exit rather than replaying it on return", async t => {
  const ui = await setup(t);
  const previous = Object.getOwnPropertyDescriptor(document, "hidden");
  t.after(() => { if (previous) Object.defineProperty(document, "hidden", previous); else delete document.hidden; });
  await ui.render({ open: false });
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
  assert.equal(ui.node(), null);
  assert.equal(ui.listeners.size, 0);
});
