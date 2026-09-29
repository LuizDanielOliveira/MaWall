import assert from "node:assert/strict";
import test from "node:test";
import { loadCentral } from "./testing/central-dispatch-harness.mjs";
import { generateDeliverySnapshot } from "./testing/delivery-fixtures.mjs";

// The coordinator and React Suspense boundary are real; only the delayed
// card chunk/map surface are controlled. No clock or business API is changed.
const { React, mount } = await loadCentral({
  stubs: {
    "/components/delivery/RunCard.tsx": `
      import React from 'react';
      await globalThis.__revealChunkGate;
      export function RunCard({ dock }) {
        if (globalThis.__revealRenderGate) throw globalThis.__revealRenderGate;
        return React.createElement('article', {
          className: 'rd-row rd-run-card', tabIndex: 0, 'data-run-id': dock.id
        }, dock.stops.map(stop => React.createElement('span', {
          key: stop.id, 'data-stop-id': stop.id
        }, stop.code)));
      }`,
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(props, ref) {
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        return React.createElement('button', {
          type: 'button', 'data-map-reveal': true,
          onClick: () => props.onSelect(globalThis.__revealStopId)
        }, 'Revelar parada');
      });`,
  },
});

test("map reveal waits for its card, but a newer gesture or removed target revokes focus and observer", async (t) => {
  let resolveChunk;
  globalThis.__revealChunkGate = new Promise((resolve) => {
    resolveChunk = resolve;
  });
  const snapshot = generateDeliverySnapshot("pequeno", 71, {
    now: new Date().toISOString(),
  });
  snapshot.mapboxToken = "public-fixture-token";
  const run = snapshot.runs.find((entry) => entry.phase === "ON_ROUTE");
  assert.ok(run);
  globalThis.__revealStopId = run.stopIds[0];
  t.after(() => {
    resolveChunk();
    delete globalThis.__revealChunkGate;
    delete globalThis.__revealRenderGate;
    delete globalThis.__revealStopId;
  });
  const view = await mount(t, { snapshot, permissions: ["delivery.view"] });
  const NativeObserver = globalThis.MutationObserver;
  const waitingObservers = new Set();
  globalThis.MutationObserver = class extends NativeObserver {
    observe(target, options) {
      if (target.classList?.contains("rd-panel")) waitingObservers.add(this);
      return super.observe(target, options);
    }
    disconnect() {
      waitingObservers.delete(this);
      return super.disconnect();
    }
  };
  // mount() owns and restores this global after unmounting the real route.
  await view.until(() => view.$("[data-map-reveal]"), "map surface");
  await view.click(view.$("[data-map-reveal]"));
  await view.until(
    () => waitingObservers.size === 1,
    "waiting for the delayed card",
  );
  assert.equal(view.$(`[data-run-id="${run.id}"]`), null);
  const input = view.$(".rd-triage-search input");
  assert.ok(input);
  await React.act(async () => {
    input.dispatchEvent(
      new view.window.Event("pointerdown", { bubbles: true }),
    );
    input.focus();
  });
  assert.equal(
    waitingObservers.size,
    0,
    "new pointer gesture must release the observer immediately",
  );
  await React.act(async () => resolveChunk());
  await view.until(
    () => view.$(`[data-run-id="${run.id}"]`),
    "card chunk resolved",
  );
  assert.equal(
    view.document.activeElement,
    input,
    "late chunk stole focus from the newer gesture",
  );

  // Positive control: a fresh, explicit map selection still reveals the card.
  await view.click(view.$("[data-map-reveal]"));
  assert.equal(
    view.document.activeElement,
    view.$(`[data-run-id="${run.id}"]`),
  );
  assert.equal(waitingObservers.size, 0);

  // A second delayed mount loses its target to a server snapshot while waiting.
  await view.click(view.$('.rd-tab[data-tone="pending"]'));
  let resolveRender;
  globalThis.__revealRenderGate = new Promise((resolve) => {
    resolveRender = resolve;
  });
  t.after(() => resolveRender());
  await view.click(view.$("[data-map-reveal]"));
  await view.until(() => waitingObservers.size === 1, "second suspended card");
  const removed = {
    ...snapshot,
    deliveries: snapshot.deliveries.filter(
      (entry) => !run.stopIds.includes(entry.id),
    ),
    runs: snapshot.runs.filter((entry) => entry.id !== run.id),
  };
  await React.act(async () =>
    view.client.setQueriesData(
      { queryKey: ["delivery", "map-snapshot"] },
      removed,
    ),
  );
  await view.flush();
  assert.equal(
    waitingObservers.size,
    0,
    "removed target retained its observer",
  );
  await React.act(async () => {
    delete globalThis.__revealRenderGate;
    resolveRender();
  });
  await view.flush();
  assert.equal(view.$(`[data-run-id="${run.id}"]`), null);
  assert.equal(waitingObservers.size, 0);
  assert.equal(
    view.requests.filter((request) => request.method !== "GET").length,
    0,
    "focus/navigation attempted a business mutation",
  );
});
