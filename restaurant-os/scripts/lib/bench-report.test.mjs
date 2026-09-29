import assert from "node:assert/strict";
import test from "node:test";
import {
  formatBytes,
  formatMs,
  markdownTable,
  parseFlags,
  parseInteger,
  parseList,
  percentile,
  percentiles,
} from "./bench-report.mjs";

test("percentil por interpolacao linear; sem amostra e null, nunca zero", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([Number.NaN, undefined], 50), null);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([1, 2, 3, 4, 5], 50), 3);
  assert.equal(percentile([1, 2, 3, 4, 5], 95), 4.8);
  assert.equal(percentile([5, 1, 3], 0), 1);
  assert.equal(percentile([5, 1, 3], 100), 5);
  const summary = percentiles([10, 20, 30, 40, 50]);
  assert.deepEqual(summary, {
    n: 5,
    min: 10,
    p50: 30,
    p95: 48,
    max: 50,
    mean: 30,
  });
  assert.deepEqual(percentiles([]), {
    n: 0,
    min: null,
    p50: null,
    p95: null,
    max: null,
    mean: null,
  });
});

test("formatadores: traco para ausencia, duas casas abaixo de 100 ms", () => {
  assert.equal(formatMs(null), "—");
  assert.equal(formatMs(0.1234), "0.12");
  assert.equal(formatMs(123.4), "123");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KiB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.0 MiB");
  assert.equal(formatBytes(-167_344), "-163.4 KiB");
});

test("tabela markdown escapa o pipe e preenche ausencia com traco", () => {
  const table = markdownTable(
    ["a", "b"],
    [
      ["x|y", null],
      [1, "z"],
    ],
  );
  assert.equal(table, "| a | b |\n| --- | --- |\n| x\\|y | — |\n| 1 | z |");
});

test("flags: --nome=valor, --flag, lista e inteiro; desconhecida e recusada", () => {
  const flags = parseFlags(
    ["--profiles=a,b,a", "--runs=3", "--headful", "positional"],
    ["profiles", "runs", "headful"],
  );
  assert.deepEqual(flags, { profiles: "a,b,a", runs: "3", headful: true });
  assert.deepEqual(parseList(flags.profiles), ["a", "b"]);
  assert.equal(parseList(undefined), null);
  assert.equal(parseInteger(flags.runs, 5, "runs"), 3);
  assert.equal(parseInteger(undefined, 5, "runs"), 5);
  assert.throws(() => parseInteger("x", 5, "runs"), /BENCH_INVALID_INTEGER/);
  assert.throws(
    () => parseFlags(["--profile=a"], ["profiles"]),
    /BENCH_UNKNOWN_FLAG/,
  );
});
