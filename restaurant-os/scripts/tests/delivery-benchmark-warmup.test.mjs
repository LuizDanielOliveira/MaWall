import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { parseFlags, parseInteger } from "../lib/bench-report.mjs";

// These tests exercise runner accounting, not product performance. The real
// browser measurements remain separate and retain the discarded warm-up data.
const source = readFileSync(
  process.env.MAWALL_WARMUP_SOURCE ||
    new URL("../bench-delivery-scenarios.mjs", import.meta.url),
  "utf8",
);
test("CLI accepts non-negative warm-up counts and defaults to the prior zero count", () => {
  const allowedText = source.match(
    /const flags = parseFlags\(process\.argv\.slice\(2\), (\[[\s\S]*?\])\);/,
  )?.[1];
  assert.ok(allowedText);
  const allowed = vm.runInNewContext(allowedText);
  const flags = parseFlags(["--warmup=1"], allowed);
  const start = source.indexOf("function parseWarmup(value) {");
  const end = source.indexOf("function parseQuality(value) {", start);
  assert.ok(start >= 0 && end > start);
  const parseWarmup = vm.runInNewContext(
    `${source.slice(start, end)}; parseWarmup`,
    { parseInteger },
  );
  assert.equal(parseWarmup(flags.warmup), 1);
  assert.equal(parseWarmup(undefined), 0);
  for (const invalid of ["-1", "1.5", "1invalid", true, "9007199254740992"]) {
    assert.throws(() => parseWarmup(invalid));
  }
});
function harness(functionName) {
  const start = source.indexOf(`async function ${functionName}(context) {`);
  const end = source.indexOf(
    "\n// ---------------------------------------------------------------------------",
    start,
  );
  assert.ok(start >= 0 && end > start);
  let opened = 0,
    closed = 0;
  const quiet = async () => {};
  const sandbox = {
    generateDeliverySnapshot: () => ({ deliveries: [{}] }),
    snapshotSummary: () => ({ deliveries: 1 }),
    openPage: async () => ({
      page: { id: ++opened },
      close: async () => {
        closed++;
      },
    }),
    bench: async () => [],
    delay: quiet,
    runtimeErrors: async () => [],
    measureDispatch: async (page) => ({ ok: true, id: page.id }),
    measureCollect: async (page) => ({ ok: true, id: page.id }),
    commandInventory: async () => ({ total: 9, enabled: 7 }),
    scrollDock: quiet,
    selectCards: quiet,
    typeSearch: quiet,
    panZoomMap: quiet,
    clearSearch: quiet,
    summarizeWindow: () => ({
      raf: { p95: 1 },
      longtasks: { count: 0, totalMs: 0 },
    }),
    formatMs: String,
    process: { stdout: { write() {} } },
  };
  const run = vm.runInNewContext(
    `${source.slice(start, end)};${functionName}`,
    sandbox,
  );
  return {
    run: (options) => run({ options }),
    counts: () => ({ opened, closed }),
  };
}
test("commands: one excluded warm-up per latency/movement cell preserves exactly five measured pages", async () => {
  const h = harness("scenarioCommands");
  const result = await h.run({
    runs: 5,
    warmup: 1,
    latencies: [0, 800, 3000],
    seed: 7,
    trace: null,
  });
  assert.equal(result.cells.length, 6);
  const measured = new Set(),
    discarded = new Set();
  for (const [index, cell] of result.cells.entries()) {
    assert.equal(cell.runs.length, 5);
    assert.equal(cell.warmups.length, 1);
    assert.equal(cell.warmups[0].dispatch.id, index * 6 + 1);
    discarded.add(cell.warmups[0].dispatch.id);
    for (const run of cell.runs) {
      assert.equal(run.dispatch.id, run.collect.id);
      measured.add(run.dispatch.id);
    }
  }
  assert.equal(measured.size, 30);
  assert.equal(discarded.size, 6);
  assert.ok([...discarded].every((id) => !measured.has(id)));
  assert.deepEqual(h.counts(), { opened: 36, closed: 36 });
});
test("commands: zero warm-up preserves the prior requested execution count", async () => {
  const h = harness("scenarioCommands");
  const result = await h.run({
    runs: 5,
    warmup: 0,
    latencies: [0],
    seed: 7,
    trace: null,
  });
  assert.ok(
    result.cells.every(
      (cell) => cell.runs.length === 5 && cell.warmups.length === 0,
    ),
  );
  assert.deepEqual(h.counts(), { opened: 10, closed: 10 });
});
test("quality: all three modes retain warm-up separately and measure five executions each", async () => {
  const h = harness("scenarioQuality");
  const result = await h.run({ runs: 5, warmup: 1, seed: 7, idleMs: 0 });
  assert.deepEqual(
    Array.from(result.modes, (mode) => mode.quality),
    ["full", "lite", "auto"],
  );
  assert.ok(
    result.modes.every(
      (mode) => mode.runs.length === 5 && mode.warmups.length === 1,
    ),
  );
  assert.deepEqual(h.counts(), { opened: 18, closed: 18 });
});
