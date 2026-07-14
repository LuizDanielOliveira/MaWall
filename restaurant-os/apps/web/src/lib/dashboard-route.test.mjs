import assert from "node:assert/strict";
import test from "node:test";
import {
  DASHBOARD_SECTION_IDS,
  dashboardSectionPath,
  dashboardTablePath,
  parseDashboardRoute,
} from "./dashboard-route.js";

test("serializes and parses every dashboard section", () => {
  for (const section of DASHBOARD_SECTION_IDS) {
    const pathname = dashboardSectionPath(section);
    assert.deepEqual(parseDashboardRoute(pathname), { section, entity: null });
  }
});

test("round-trips encoded table identifiers", () => {
  const pathname = dashboardTablePath("floor", "mesa/área 12");
  assert.equal(pathname, "/app/floor/table/mesa%2F%C3%A1rea%2012");
  assert.deepEqual(parseDashboardRoute(pathname), {
    section: "floor",
    entity: { type: "table", id: "mesa/área 12" },
  });
});

test("does not claim app-level or malformed routes", () => {
  for (const pathname of [
    "/",
    "/app",
    "/waiter/tables",
    "/platform",
    "/app/unknown",
    "/app/ai/table/123",
    "/app/floor/unknown/123",
    "/app/floor/table/%E0%A4%A",
    "/app/floor/table/123/extra",
  ]) {
    assert.equal(parseDashboardRoute(pathname), null);
  }
});
