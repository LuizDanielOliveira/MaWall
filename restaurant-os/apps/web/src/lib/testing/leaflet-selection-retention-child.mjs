import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { mountLeafletEngine } from "./leaflet-engine-harness.mjs";

// Each variant runs in a fresh V8 process. The positive control restores the
// former listeners in the real mounted component, not an invented leak.
const positive = process.argv.includes("--positive-control");
const sourceUrl = new URL(
  "../../components/delivery/LeafletDeliveryMap.tsx",
  import.meta.url,
);
const stubs = {};
if (positive) {
  let source = readFileSync(sourceUrl, "utf8");
  const replacement = /selectDelivery\(onSelectRef, (d\.id|id)\)/g;
  let count = 0;
  source = source.replace(replacement, (_, id) => {
    count += 1;
    return `() => onSelectRef.current(${id})`;
  });
  assert.equal(
    count,
    3,
    "positive control must restore all three former listeners",
  );
  const require = createRequire(import.meta.url);
  const esbuild = createRequire(require.resolve("vite/package.json"))(
    "esbuild",
  );
  stubs["/components/delivery/LeafletDeliveryMap.tsx"] = esbuild.transformSync(
    source,
    {
      loader: "tsx",
      format: "esm",
      jsx: "automatic",
      sourcefile: fileURLToPath(sourceUrl),
    },
  ).code;
}

const cleanup = [];
const engine = await mountLeafletEngine(
  { after: (fn) => cleanup.push(fn) },
  { profile: "pico", seed: 7, stubs },
);
const weakModels = [];
let generation = 0;
const originalSet = Map.prototype.set;
Map.prototype.set = function (key, value) {
  // Observe the actual ephemeral map model without retaining it or changing
  // the component. No heap snapshot / DevTools handles become extra roots.
  if (
    value &&
    typeof value === "object" &&
    Object.hasOwn(value, "waitingLong") &&
    Object.hasOwn(value, "aria") &&
    Object.hasOwn(value, "tooltip") &&
    Object.hasOwn(value, "signature")
  ) {
    weakModels.push({ generation, ref: new WeakRef(value) });
  }
  return originalSet.call(this, key, value);
};

try {
  let currentData;
  for (generation = 0; generation < 8; generation += 1) {
    currentData = {
      ...engine.data,
      deliveries: engine.data.deliveries.map((delivery) => ({
        ...delivery,
        version: delivery.version + generation,
        customerName: `Snapshot ${generation} - ${delivery.customerName}`,
      })),
    };
    await engine.render({ data: currentData });
    await engine.settle();
  }
  Map.prototype.set = originalSet;
  assert.equal(engine.maps.length, 1);
  assert.ok(weakModels.length >= 8 * engine.data.deliveries.length);
  for (let round = 0; round < 5; round += 1) {
    await setImmediate();
    global.gc();
  }
  await setImmediate();
  const retained = Array.from({ length: 8 }, () => 0);
  for (const entry of weakModels)
    if (entry.ref.deref()) retained[entry.generation] += 1;
  const obsolete = retained.slice(0, -2).reduce((sum, count) => sum + count, 0);

  // Old marker instances must keep selecting through the latest callback.
  const calls = [];
  await engine.render({ data: currentData, onSelect: (id) => calls.push(id) });
  engine.maps[0].eachLayer((layer) => {
    if (
      layer._events?.click?.length &&
      (layer instanceof engine.L.Marker ||
        layer instanceof engine.L.CircleMarker)
    )
      layer.fire("click");
  });
  const ids = new Set(currentData.deliveries.map((delivery) => delivery.id));
  assert.ok(calls.length >= currentData.deliveries.length);
  assert.ok(
    calls.every((id) => ids.has(id)),
    "all old listeners read the current selection ref",
  );
  console.log(
    JSON.stringify({
      positive,
      retained,
      obsolete,
      modelsObserved: weakModels.length,
      selections: calls.length,
    }),
  );
  if (positive)
    assert.ok(
      obsolete > 0,
      "the former handlers must reproduce snapshot retention",
    );
  else
    assert.equal(
      obsolete,
      0,
      "older generations must be collectible while markers stay mounted",
    );
} finally {
  Map.prototype.set = originalSet;
  for (const fn of cleanup.reverse()) await fn();
}
