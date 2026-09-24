import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({ stubs: { "/i18n/index.ts": "export default { t: key => key };" } });
const state = await import("../components/reports/report-explorer-state.ts");
const { configureFormatting, clearFormatting } = await import("../ui/formatters.ts");

function regionalize(timeZone) {
  configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone });
}

test("report periods reject missing, normalized invalid, reversed and oversized dates", () => {
  for (const input of [{}, { from: "2026-09-23" }, { from: "", to: "2026-09-23" }]) {
    assert.deepEqual(state.validateReportRange(input), { valid: false, reason: "required" });
  }
  for (const from of ["2026-02-29", "2026-02-30", "2026-13-01", "2026-9-01", "2026-09-01T00:00Z", " 2026-09-01"]) {
    assert.deepEqual(state.validateReportRange({ from, to: "2026-09-23" }), { valid: false, reason: "invalid-date" });
  }
  assert.deepEqual(state.validateReportRange({ from: "2026-09-24", to: "2026-09-23" }), { valid: false, reason: "reversed" });
  assert.deepEqual(state.validateReportRange({ from: "2024-01-01", to: "2025-01-01" }), { valid: false, reason: "too-long" });
});

test("inclusive report ranges count leap days and accept the exact 366-day limit", () => {
  assert.deepEqual(state.validateReportRange({ from: "2024-02-29", to: "2024-02-29" }), {
    valid: true, days: 1, range: { from: "2024-02-29", to: "2024-02-29" },
  });
  assert.equal(state.validateReportRange({ from: "2024-01-01", to: "2024-12-31" }).days, 366);
  assert.equal(state.validateReportRange({ from: "2026-03-07", to: "2026-03-09" }).days, 3);
  assert.throws(() => state.validateReportRange({}, 0), RangeError);
});

test("presets use the configured branch day rather than the machine or UTC day", () => {
  regionalize("America/Sao_Paulo");
  const now = new Date("2026-09-24T01:00:00Z");
  assert.deepEqual(state.resolveReportPreset("today", {}, now), { from: "2026-09-23", to: "2026-09-23" });
  assert.deepEqual(state.resolveReportPreset("yesterday", {}, now), { from: "2026-09-22", to: "2026-09-22" });
  assert.deepEqual(state.resolveReportPreset("30d", {}, now), { from: "2026-08-25", to: "2026-09-23" });
  assert.deepEqual(state.resolveReportPreset("month", {}, now), { from: "2026-09-01", to: "2026-09-23" });
  clearFormatting();
  assert.throws(() => state.resolveReportPreset("today", {}, now), /BRANCH_REGIONALIZATION_NOT_CONFIGURED/);
});

test("presets span DST and leap/month/year boundaries without duration drift", () => {
  regionalize("America/New_York");
  assert.deepEqual(state.resolveReportPreset("7d", {}, new Date("2026-03-09T01:00:00Z")), { from: "2026-03-02", to: "2026-03-08" });
  assert.deepEqual(state.resolveReportPreset("lastMonth", {}, new Date("2024-03-01T15:00:00Z")), { from: "2024-02-01", to: "2024-02-29" });
  assert.deepEqual(state.resolveReportPreset("lastMonth", {}, new Date("2026-01-01T15:00:00Z")), { from: "2025-12-01", to: "2025-12-31" });
});

test("editing a preset preserves the other endpoint actually displayed", () => {
  regionalize("America/Sao_Paulo");
  const shown = state.resolveReportPreset("30d", {}, new Date("2026-09-23T12:00:00Z"));
  const edited = state.updateReportRangeEndpoint(shown, "to", "2026-09-21");
  assert.deepEqual(edited, { from: "2026-08-25", to: "2026-09-21" });
  assert.deepEqual(shown, { from: "2026-08-25", to: "2026-09-23" }, "does not mutate applied period");
  const cleared = state.updateReportRangeEndpoint(shown, "from", "");
  assert.equal(state.resolveReportPreset("custom", cleared).from, "", "cleared input remains invalid instead of reverting silently to today");
  assert.equal(state.validateReportRange(cleared).reason, "required");
});

test("comparison periods are equal length, adjacent and non-overlapping", () => {
  assert.deepEqual(state.previousReportPeriod({ from: "2026-09-23", to: "2026-09-23" }), { from: "2026-09-22", to: "2026-09-22" });
  assert.deepEqual(state.previousReportPeriod({ from: "2026-03-02", to: "2026-03-08" }), { from: "2026-02-23", to: "2026-03-01" });
  assert.deepEqual(state.previousReportPeriod({ from: "2024-03-01", to: "2024-03-31" }), { from: "2024-01-30", to: "2024-02-29" });
  assert.equal(state.previousReportPeriod({ from: "2026-02-30", to: "2026-03-01" }), null);
});

test("numeric comparisons preserve refunds and never invent a percentage from zero", () => {
  assert.deepEqual(state.compareReportValue(12000, 10000), { delta: 2000, percent: 20, direction: "up", baseline: "nonzero" });
  assert.deepEqual(state.compareReportValue(0, 10000), { delta: -10000, percent: -100, direction: "down", baseline: "nonzero" });
  assert.deepEqual(state.compareReportValue(-500, -1000), { delta: 500, percent: 50, direction: "up", baseline: "nonzero" });
  assert.deepEqual(state.compareReportValue(-100, 0), { delta: -100, percent: null, direction: "down", baseline: "zero" });
  assert.deepEqual(state.compareReportValue(0, 0), { delta: 0, percent: null, direction: "same", baseline: "zero" });
  assert.throws(() => state.compareReportValue(NaN, 1), RangeError);
  assert.throws(() => state.compareReportValue(1, Infinity), RangeError);
});

test("search ignores case, accents and repeated spaces and matches words across cells", () => {
  assert.equal(state.normalizeReportSearch("  AÇÃO   João  "), "acao joao");
  assert.equal(state.matchesReportSearch(["João Silva", "Cartão de crédito", 100], "  JOAO credito "), true);
  assert.equal(state.matchesReportSearch(["João Silva", "Pix"], "joao credito"), false);
  assert.equal(state.matchesReportSearch([null, undefined, ""], "  "), true);
});

test("numeric sorting handles cents, negatives and equal rows without mutating input", () => {
  const input = [{ id: "two", value: 2 }, { id: "ten", value: 10 }, { id: "refund", value: -100 }, { id: "same", value: 2 }];
  const ids = rows => rows.map(row => row.id);
  assert.deepEqual(ids(state.stableSortReportRows(input, row => row.value, "number")), ["refund", "two", "same", "ten"]);
  assert.deepEqual(ids(state.stableSortReportRows(input, row => row.value, "number", "desc")), ["ten", "two", "same", "refund"]);
  assert.deepEqual(ids(input), ["two", "ten", "refund", "same"]);
});

test("missing or nonnumeric values remain unknown and sort last in both directions", () => {
  const input = [null, 0, undefined, NaN, "R$ 99,00", -1];
  assert.deepEqual(state.stableSortReportRows(input, value => value, "number"), [-1, 0, null, undefined, NaN, "R$ 99,00"]);
  assert.deepEqual(state.stableSortReportRows(input, value => value, "number", "desc"), [0, -1, null, undefined, NaN, "R$ 99,00"]);
});

test("text sorting is numeric-aware and stable for locale-equivalent labels", () => {
  const input = ["Mesa 10", "Água", "agua", "Mesa 2"];
  assert.deepEqual(state.stableSortReportRows(input, value => value, "text", "asc", "pt-BR"), ["Água", "agua", "Mesa 2", "Mesa 10"]);
});

test("date sorting uses instants, with invalid or ambiguous calendar values last", () => {
  const input = ["2026-09-23T01:00:00Z", "2026-09-22T23:00:00-03:00", "2026-02-30", "23/09/2026", "2026-09-22"];
  assert.deepEqual(state.stableSortReportRows(input, value => value, "date"), ["2026-09-22", "2026-09-23T01:00:00Z", "2026-09-22T23:00:00-03:00", "2026-02-30", "23/09/2026"]);
  assert.deepEqual(state.stableSortReportRows([new Date("invalid"), new Date("2026-09-23T00:00Z"), new Date("2026-09-22T00:00Z")], value => value, "date", "desc").map(value => value.getTime()), [Date.parse("2026-09-23T00:00Z"), Date.parse("2026-09-22T00:00Z"), NaN]);
});
