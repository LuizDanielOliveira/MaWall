import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  loadCentral,
  PERMISSIONS,
  server,
} from "../apps/web/src/lib/testing/central-dispatch-harness.mjs";
import { generateDeliverySnapshot } from "../apps/web/src/lib/testing/delivery-fixtures.mjs";

// Observe the actual parent refs without substituting either panel or its
// lifecycle. All JSX, focus restoration and conditional mounts stay real.
const sourceUrl = new URL(
  "../apps/web/src/components/delivery/RoutesDeliveries.tsx",
  import.meta.url,
);
let source = readFileSync(sourceUrl, "utf8");
const anchor = "const inspectorTriggerRef = useRef<HTMLElement | null>(null);";
assert.equal(source.split(anchor).length, 2);
source = source.replace(
  anchor,
  `${anchor}\n globalThis.__deliveryFocusRefs = { inspector: inspectorTriggerRef, planner: plannerTriggerRef };`,
);
assert.equal(source.split("export const RoutesDeliveries =").length, 2);
source = `import { createElement as focusElement, StrictMode as FocusStrictMode } from 'react';\n${source.replace("export const RoutesDeliveries =", "const ObservedRoutesDeliveries =")}\nexport function RoutesDeliveries(props) { return focusElement(FocusStrictMode, null, focusElement(ObservedRoutesDeliveries, props)); }`;
const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const esbuild = createRequire(require.resolve("vite/package.json"))("esbuild");
const { React, mount } = await loadCentral({
  stubs: {
    "/components/delivery/RoutesDeliveries.tsx": esbuild.transformSync(source, {
      loader: "tsx",
      format: "esm",
      jsx: "automatic",
    }).code,
  },
});

async function setup(t) {
  t.after(() => delete globalThis.__deliveryFocusRefs);
  const snapshot = generateDeliverySnapshot("operacao", 7, {
    now: new Date().toISOString(),
  });
  snapshot.mapboxToken = "public-fixture-token";
  return mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: server(() => assert.fail("No dispatch in focus test")),
  });
}

test("inspector navigation preserves its trigger, closing restores focus and releases the parent reference", async (t) => {
  const view = await setup(t);
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(
    () => view.$$(".rd-run-more").length >= 2,
    "two run triggers",
  );
  const [first, second] = view.$$(".rd-run-more");
  await React.act(async () => first.focus());
  await view.click(first);
  await view.until(() => view.$("#rd-inspector"), "inspector");
  assert.ok(
    globalThis.__deliveryFocusRefs.inspector.current === first,
    "first trigger captured",
  );
  await React.act(async () => second.focus());
  await view.click(second);
  await view.flush();
  assert.ok(
    globalThis.__deliveryFocusRefs.inspector.current === second,
    "new trigger captured",
  );
  assert.ok(
    view.document.activeElement === view.$("#rd-inspector"),
    "navigation focuses inspector",
  );
  await view.key(view.$("#rd-inspector"), "Escape");
  assert.ok(
    view.document.activeElement === second,
    "closing restores trigger focus",
  );
  assert.equal(globalThis.__deliveryFocusRefs.inspector.current, null);
  await view.click(second);
  await view.until(() => view.$("#rd-inspector"), "inspector reopened");
  const native = view.window.requestAnimationFrame;
  const frames = [];
  view.window.requestAnimationFrame = (fn) => (frames.push(fn), frames.length);
  try {
    await view.key(view.$("#rd-inspector"), "Escape");
    // HTMLElement.click in jsdom does not perform the native pointer focus.
    await React.act(async () => second.focus());
    await view.click(second);
    await view.until(
      () => view.$("#rd-inspector"),
      "new inspector before old frame",
    );
    await React.act(async () => {
      for (const frame of frames.splice(0)) frame(0);
    });
    assert.ok(
      globalThis.__deliveryFocusRefs.inspector.current === second,
      "obsolete frame preserves new owner",
    );
    assert.ok(
      view.document.activeElement === view.$("#rd-inspector"),
      "obsolete frame cannot steal focus",
    );
  } finally {
    view.window.requestAnimationFrame = native;
  }
  // A removed trigger must not remain retained by the parent. The existing
  // close coordinator still selects a connected fallback in the dock.
  second.remove();
  await view.key(view.$("#rd-inspector"), "Escape");
  assert.equal(globalThis.__deliveryFocusRefs.inspector.current, null);
  assert.equal(view.document.activeElement.isConnected, true);
  assert.notEqual(view.document.activeElement, second);
  await view.click(view.$('.rd-tab[data-tone="pending"]'));
  assert.equal(second.isConnected, false);
  assert.equal(globalThis.__deliveryFocusRefs.inspector.current, null);
});

test("planner closing restores focus and releases its trigger; an obsolete frame does not clear a reopened panel", async (t) => {
  const view = await setup(t);
  const trigger = view.$(
    ".rd-row .rd-btn-act:not([aria-expanded]):not(:disabled)",
  );
  assert.ok(trigger);
  await React.act(async () => trigger.focus());
  await view.click(trigger);
  await view.until(() => view.$(".rd-route-planner"), "planner");
  assert.equal(globalThis.__deliveryFocusRefs.planner.current, trigger);
  await view.key(view.$(".rd-route-planner"), "Escape");
  assert.equal(globalThis.__deliveryFocusRefs.planner.current, null);
  assert.equal(view.document.activeElement, trigger);

  await view.click(trigger);
  await view.until(() => view.$(".rd-route-planner"), "reopened planner");
  const native = view.window.requestAnimationFrame;
  const frames = [];
  view.window.requestAnimationFrame = (fn) => (frames.push(fn), frames.length);
  try {
    await view.key(view.$(".rd-route-planner"), "Escape");
    await view.click(trigger);
    await view.until(
      () => view.$(".rd-route-planner"),
      "new planner before old frame",
    );
    await React.act(async () => {
      for (const frame of frames.splice(0)) frame(0);
    });
    assert.equal(globalThis.__deliveryFocusRefs.planner.current, trigger);
    assert.equal(view.document.activeElement, view.$(".rd-route-planner"));
  } finally {
    view.window.requestAnimationFrame = native;
  }
  await view.key(view.$(".rd-route-planner"), "Escape");
  assert.equal(globalThis.__deliveryFocusRefs.planner.current, null);
  assert.equal(view.document.activeElement, trigger);
});

test("cross-panel handoff keeps focus in the new panel", async (t) => {
 const view = await setup(t);
 await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
 await view.until(()=>view.$('.rd-run-more'),'run trigger');
 const oldTrigger=view.$('.rd-run-more');
 await React.act(async()=>oldTrigger.focus());
 await view.click(oldTrigger);
 await view.until(()=>view.$('#rd-inspector'),'inspector open');
 await view.click(view.$('.rd-tab[data-tone="pending"]'));
 const dispatch=view.$('.rd-row .rd-btn-act:not([aria-expanded]):not(:disabled)');
 assert.ok(dispatch, 'pending dispatch button exists while inspector open');
 assert.ok(view.$('#rd-inspector'), 'inspector remains open');
 await React.act(async()=>dispatch.focus());
 await view.click(dispatch);
 await view.until(()=>view.$('.rd-route-planner'),'new planner open');
 await view.flush();
 assert.ok(view.document.activeElement===view.$('.rd-route-planner'), 'inspector cleanup cannot steal planner focus');
 assert.equal(globalThis.__deliveryFocusRefs.inspector.current,null,'old inspector ref released');
});

