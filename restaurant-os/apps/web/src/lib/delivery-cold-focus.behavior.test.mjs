import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  loadCentral,
  PERMISSIONS,
} from "./testing/central-dispatch-harness.mjs";
import { generateDeliverySnapshot } from "./testing/delivery-fixtures.mjs";

const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve("vite/package.json"))("esbuild");
const source = readFileSync(
  new URL("../components/delivery/RunInspector.tsx", import.meta.url),
  "utf8",
);
const { React, mount } = await loadCentral({
  stubs: {
    "/components/delivery/RunInspector.tsx": esbuild.transformSync(
      "await globalThis.__coldFocusChunk;\n" + source,
      { loader: "tsx", format: "esm", jsx: "automatic" },
    ).code,
  },
});

test("a newer field focus during the inspector download survives the chunk resolving", async (t) => {
  let resolveChunk;
  globalThis.__coldFocusChunk = new Promise((resolve) => {
    resolveChunk = resolve;
  });
  t.after(() => {
    resolveChunk();
    delete globalThis.__coldFocusChunk;
  });
  const snapshot = generateDeliverySnapshot("pequeno", 7, {
    now: new Date().toISOString(),
  });
  snapshot.mapboxToken = "public-fixture-token";
  const view = await mount(t, { snapshot, permissions: PERMISSIONS });
  await view.click(view.$('.rd-tab[data-tone="collect"]'));
  const trigger = view.$(".rd-band-history");
  await React.act(async () => trigger.focus());
  await view.click(trigger);
  await view.until(
    () => view.$(".rd-inspector[data-loading]"),
    "loading inspector",
  );
  const input = view.$(".rd-triage-search input");
  await React.act(async () => input.focus());
  await React.act(async () => resolveChunk());
  await view.until(() => view.$("#rd-inspector"), "resolved inspector");
  await view.flush();
  assert.ok(
    view.document.activeElement === input,
    "late inspector stole newer field focus",
  );
  assert.equal(view.dispatches().length, 0);
});
