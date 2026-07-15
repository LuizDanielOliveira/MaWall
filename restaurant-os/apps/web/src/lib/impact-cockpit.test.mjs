import assert from "node:assert/strict";
import test from "node:test";
import { csvRow, impactMetricRows, sanitizeCsvCell } from "./impact-cockpit.js";

test("neutralizes spreadsheet formulas, including whitespace-prefixed payloads", () => {
  for (const payload of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "  =HYPERLINK(x)"]) {
    assert.equal(sanitizeCsvCell(payload), `'${payload}`);
  }
  assert.equal(sanitizeCsvCell("Taxa + custo"), "Taxa + custo");
  assert.equal(csvRow(['a"b', "=1+1"]), '"a""b";"\'=1+1"');
});

test("exports the impact audit contract rather than flattening opaque arrays", () => {
  const rows = impactMetricRows({
    metrics: [
      {
        label: "Atraso",
        value: 12.5,
        unit: "percent",
        baseline: { value: 20 },
        comparison: { direction: "IMPROVED" },
        sampleSize: 40,
        coverage: 0.95,
        quality: { grade: "GOOD", score: 87 },
        formulaVersion: "delay.v1",
        attributionMethod: "DIRECT_OPERATIONAL_OBSERVATION",
      },
    ],
  });
  assert.deepEqual(rows[0], [
    "Atraso",
    12.5,
    "percent",
    20,
    "IMPROVED",
    40,
    95,
    "GOOD",
    87,
    "delay.v1",
    "DIRECT_OPERATIONAL_OBSERVATION",
  ]);
});
