import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  carlaVoltando,
  dispatchSnapshot,
  loadCentral,
} from "./testing/central-dispatch-harness.mjs";

let releaseChunk;
globalThis.__plannerChunk = new Promise((resolve) => {
  releaseChunk = resolve;
});
const { React, mount } = await loadCentral({
  stubs: {
    "/components/delivery/RoutePlannerPanel.tsx": `
    import React from 'react';
    await globalThis.__plannerChunk;
    export function RoutePlannerPanel(props) {
      return React.createElement('aside', { className: 'rd-route-planner', 'data-loaded': true },
        React.createElement('button', { onClick: props.onClose }, 'Close loaded planner'));
    }`,
  },
});

test("planner chunk loads only after a gesture; cancellation retains the queue and never dispatches", async (t) => {
  t.after(() => delete globalThis.__plannerChunk);
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: carlaVoltando,
    permissions: PERMISSIONS,
  });
  assert.equal(view.$(".rd-route-planner"), null);
  const trigger = view.$('[data-delivery-id="s5"] .rd-btn-act');
  await React.act(async () => trigger.focus());
  await view.click(trigger);
  await view.until(
    () => view.$('.rd-route-planner[data-loading="true"]'),
    "cancellable loading panel",
  );
  assert.ok(view.$(".rd-panel"), "queue remains mounted");
  assert.equal(view.document.activeElement, view.$(".rd-route-planner"));
  assert.equal(view.dispatches().length, 0);
  await view.key(view.$(".rd-route-planner"), "Escape");
  assert.equal(view.$(".rd-route-planner"), null);
  assert.equal(view.document.activeElement, trigger);
  await React.act(async () => {
    releaseChunk();
    await globalThis.__plannerChunk;
  });
  await view.flush();
  assert.equal(
    view.$(".rd-route-planner"),
    null,
    "late module does not reopen a cancelled planner",
  );
  assert.equal(view.dispatches().length, 0);
  await view.click(trigger);
  await view.until(
    () => view.$('.rd-route-planner[data-loaded="true"]'),
    "explicit reopening uses the loaded chunk",
  );
  assert.equal(view.dispatches().length, 0);
});
