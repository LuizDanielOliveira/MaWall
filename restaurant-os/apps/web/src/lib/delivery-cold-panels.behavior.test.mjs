import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  loadCentral,
  PERMISSIONS,
  json,
} from "./testing/central-dispatch-harness.mjs";
import { generateDeliverySnapshot } from "./testing/delivery-fixtures.mjs";

const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve("vite/package.json"))("esbuild");
const compile = (name, prefix = "") =>
  esbuild.transformSync(
    prefix +
      readFileSync(
        new URL(`../components/delivery/${name}.tsx`, import.meta.url),
        "utf8",
      ),
    { loader: "tsx", format: "esm", jsx: "automatic" },
  ).code;
const observedRoute = readFileSync(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);
const refDeclaration =
  "const inspectorTriggerRef = useRef<HTMLElement | null>(null);";
assert.equal(observedRoute.split(refDeclaration).length, 2);
// The panel implementations stay real. Only module evaluation is delayed,
// reproducing the first download rather than a network request after mount.
const { React, mount } = await loadCentral({
  stubs: {
    "/components/delivery/RoutesDeliveries.tsx": esbuild.transformSync(
      observedRoute.replace(
        refDeclaration,
        `${refDeclaration}\n globalThis.__coldInspectorRef = inspectorTriggerRef;`,
      ),
      { loader: "tsx", format: "esm", jsx: "automatic" },
    ).code,
    "/components/delivery/RunInspector.tsx": compile(
      "RunInspector",
      "await globalThis.__coldInspector;\n",
    ),
    "/components/delivery/RouteSimulationPanel.tsx": compile(
      "RouteSimulationPanel",
      "await globalThis.__coldSimulation;\n",
    ),
  },
});

async function setup(t, route) {
  t.after(() => delete globalThis.__coldInspectorRef);
  const snapshot = generateDeliverySnapshot("pequeno", 7, {
    now: new Date().toISOString(),
  });
  snapshot.mapboxToken = "public-fixture-token";
  snapshot.stats.openIncidents = 1;
  return mount(t, {
    route,
    snapshot,
    permissions: [...PERMISSIONS, "delivery.create"],
  });
}

test("cold inspector announces loading, closes with pointer or Escape, and a late chunk cannot reopen it", async (t) => {
  let resolveChunk;
  globalThis.__coldInspector = new Promise((resolve) => {
    resolveChunk = resolve;
  });
  t.after(() => {
    resolveChunk();
    delete globalThis.__coldInspector;
  });
  const view = await setup(t);
  await view.click(view.$('.rd-tab[data-tone="collect"]'));
  const trigger = view.$(".rd-band-history");
  await React.act(async () => trigger.focus());
  await view.click(trigger);
  await view.until(
    () => view.$('.rd-inspector[data-loading="true"]'),
    "cold inspector placeholder",
  );
  const loading = view.$('.rd-inspector[data-loading="true"]');
  assert.match(loading.textContent, /carregando/i);
  assert.ok(loading.querySelector('[role="status"]'));
  assert.equal(
    loading.id,
    "rd-inspector",
    "aria-controls keeps a live target while loading",
  );
  assert.equal(
    loading.querySelector('[role="status"]').closest('[aria-busy="true"]'),
    null,
  );
  assert.ok(view.document.activeElement === loading);
  await view.click(loading.querySelector("button"));
  assert.equal(view.$(".rd-inspector"), null);
  assert.ok(view.document.activeElement === trigger);
  assert.equal(
    globalThis.__coldInspectorRef.current,
    null,
    "cancel releases the parent trigger",
  );
  await view.click(trigger);
  await view.until(() => view.$(".rd-inspector"), "placeholder reopened");
  await view.key(view.$(".rd-inspector"), "Escape");
  assert.equal(view.$(".rd-inspector"), null);
  assert.ok(view.document.activeElement === trigger);
  assert.equal(globalThis.__coldInspectorRef.current, null);
  await view.click(trigger);
  await view.until(
    () => view.$(".rd-inspector[data-loading]"),
    "pending history",
  );
  const second = view.$(".rd-dock-incidents");
  await React.act(async () => second.focus());
  await view.click(second);
  await view.click(view.$(".rd-inspector button"));
  assert.ok(
    globalThis.__coldInspectorRef.current === null,
    "changed intent releases its new trigger",
  );
  assert.ok(
    view.document.activeElement === second,
    "cancel returns to the latest inspector trigger",
  );
  await React.act(async () => resolveChunk());
  await view.flush();
  assert.equal(
    view.$(".rd-inspector"),
    null,
    "late module cannot resurrect closed intent",
  );
  await view.click(trigger);
  await view.until(() => view.$("#rd-inspector"), "real inspector");
  assert.ok(view.document.activeElement === view.$("#rd-inspector"));
  assert.equal(view.dispatches().length, 0);
});

test("cold simulation can be cancelled and hands focus to its resolved panel without creating a delivery", async (t) => {
  let resolveChunk;
  globalThis.__coldSimulation = new Promise((resolve) => {
    resolveChunk = resolve;
  });
  t.after(() => {
    resolveChunk();
    delete globalThis.__coldSimulation;
  });
  const query = "rua nova 200";
  const candidate = {
    id: "cold-address",
    label: "Rua Nova, 200",
    fullLabel: "Rua Nova, 200, Centro",
    lat: -23.5,
    lng: -47.4,
  };
  const otherCandidate = {
    ...candidate,
    id: "cold-address-two",
    label: "Rua Nova, 300",
    fullLabel: "Rua Nova, 300, Centro",
  };
  const view = await setup(t, (request) => {
    if (request.path === "/delivery/address/search")
      return json({
        originConfigured: false,
        candidates: [candidate, otherCandidate],
      });
    if (request.path === "/delivery/quote")
      return json({
        originConfigured: false,
        estimated: true,
        courierPay: null,
      });
    return null;
  });
  await React.act(async () => {
    const input = view.$(".rd-triage-search input");
    const setter = Object.getOwnPropertyDescriptor(
      view.window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(input, query);
    input.dispatchEvent(new view.window.Event("input", { bubbles: true }));
  });
  await view.until(() => view.$(".rd-island-opt"), "address candidate");
  const trigger = view.$(".rd-island-opt");
  await React.act(async () => trigger.focus());
  await view.click(trigger);
  await view.until(
    () => view.$('.rd-sim-panel[data-loading="true"]'),
    "cold simulation placeholder",
  );
  assert.match(view.$(".rd-sim-panel").textContent, /carregando/i);
  await view.key(view.$(".rd-sim-panel"), "Escape");
  assert.equal(view.$(".rd-sim-panel"), null);
  assert.ok(view.document.activeElement === trigger);
  await view.click(trigger);
  await view.until(
    () => view.$('.rd-sim-panel[data-loading="true"]'),
    "placeholder reopened",
  );
  const second = view.$$(".rd-island-opt")[1];
  const samePlaceholder = view.$(".rd-sim-panel");
  await React.act(async () => second.focus());
  await view.click(second);
  assert.ok(
    view.$(".rd-sim-panel") === samePlaceholder,
    "changing candidate keeps the loading surface",
  );
  const close = view.$(".rd-sim-panel button");
  await React.act(async () => close.focus());
  await view.click(close);
  assert.ok(
    view.document.activeElement === second,
    "cancel returns to the latest candidate",
  );
  await view.click(second);
  await React.act(async () => resolveChunk());
  await view.until(
    () => view.$(".rd-sim-panel:not([data-loading])"),
    "real simulation panel",
  );
  await view.flush();
  assert.ok(
    view.document.activeElement === view.$(".rd-sim-panel"),
    "chunk handoff keeps keyboard context",
  );
  assert.equal(view.dispatches().length, 0);
  assert.equal(
    view.requests.some(
      (request) =>
        request.method === "POST" &&
        /^\/delivery(?:\/[^/]+\/dispatch)?$/.test(request.path),
    ),
    false,
  );
});
