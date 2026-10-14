import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  carlaVoltando,
  dispatchSnapshot,
  loadCentral,
} from "./testing/central-dispatch-harness.mjs";

const { mount } = await loadCentral({
  stubs: {
    "/components/delivery/RoutePlannerPanel.tsx":
      "throw new Error('Failed to fetch dynamically imported module: RoutePlannerPanel');",
    "/lib/client-error-telemetry.ts":
      "export function reportClientError(error, surface) { globalThis.__plannerErrors.push({ message: error.message, surface }); }",
  },
});

test("planner chunk failure and explicit retry keep the central usable and never dispatch", async (t) => {
  globalThis.__plannerErrors = [];
  t.after(() => delete globalThis.__plannerErrors);
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: carlaVoltando,
    permissions: PERMISSIONS,
  });
  await view.click(view.$('[data-delivery-id="s5"] .rd-btn-act'));
  await view.until(
    () => view.$('.rd-route-planner [role="alert"]'),
    "planner error",
  );
  assert.ok(view.$(".rd-page"));
  assert.ok(view.$(".rd-panel"));
  assert.equal(view.dispatches().length, 0);
  const retry = () => view.$(".rd-route-planner button:not([aria-label])");
  assert.equal(retry().textContent.trim(), "Tentar de novo");
  await view.click(retry());
  await view.until(
    () => /Recarregar/.test(retry()?.textContent ?? ""),
    "explicit reload after cached module rejection",
  );
  assert.equal(globalThis.__plannerErrors.length, 2);
  assert.ok(
    globalThis.__plannerErrors.every(
      ({ surface }) => surface === "delivery-planner",
    ),
  );
  assert.equal(view.dispatches().length, 0);
  assert.ok(view.$(".rd-panel"));
  await view.key(view.$(".rd-route-planner"), "Escape");
  assert.equal(view.$(".rd-route-planner"), null);
  assert.ok(view.$(".rd-page"));
  assert.equal(view.dispatches().length, 0);
});
