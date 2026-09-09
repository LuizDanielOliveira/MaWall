import assert from "node:assert/strict";
import test from "node:test";
import {
  DASHBOARD_SECTION_IDS,
  DASHBOARD_REPORT_IDS,
  DASHBOARD_INTEGRATION_TABS,
  dashboardIntegrationPath,
  dashboardReportPath,
  dashboardSettingsPath,
  dashboardSectionPath,
  dashboardTablePath,
  parseDashboardRoute,
  reconcileDashboardTableSelection,
  resolveDashboardTableNavigationSelection,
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

test("gives every report a canonical, refresh-safe URL", () => {
  for (const report of DASHBOARD_REPORT_IDS) {
    const pathname = dashboardReportPath(report);
    assert.deepEqual(
      parseDashboardRoute(pathname),
      report === "day"
        ? { section: "reports", entity: null }
        : { section: "reports", entity: { type: "report", id: report } },
    );
  }
  assert.equal(dashboardReportPath("impact"), "/app/reports/impact");
  // A raiz e o recado do dia; a Visao geral tem URL propria desde 08/09/2026.
  assert.equal(dashboardReportPath("day"), "/app/reports");
  assert.equal(dashboardReportPath("overview"), "/app/reports/overview");
});

test("every settings panel is refresh-safe, not only subscription", () => {
  for (const panel of ["general", "stock", "print", "payment-account", "users"]) {
    assert.deepEqual(parseDashboardRoute(dashboardSettingsPath(panel)), {
      section: "settings",
      entity: { type: "settings", id: panel },
    });
  }
});

test("keeps the subscription settings panel refresh-safe", () => {
  const pathname = dashboardSettingsPath("subscription");
  assert.equal(pathname, "/app/settings/subscription");
  assert.deepEqual(parseDashboardRoute(pathname), {
    section: "settings",
    entity: { type: "settings", id: "subscription" },
  });
});

test("round-trips every Integration Hub tab without claiming malformed tabs", () => {
  for (const tab of DASHBOARD_INTEGRATION_TABS) {
    const pathname = dashboardIntegrationPath("ifood/store 01", tab);
    assert.deepEqual(parseDashboardRoute(pathname), {
      section: "integrations",
      entity: { type: "integration", id: "ifood/store 01", tab },
    });
  }

  assert.equal(
    dashboardIntegrationPath("ifood", "overview"),
    "/app/integrations/ifood/overview",
  );
  assert.equal(parseDashboardRoute("/app/integrations/ifood/unknown"), null);
});

test("does not claim app-level or malformed routes", () => {
  for (const pathname of [
    "/",
    "/app",
    "/waiter/tables",
    "/platform",
    "/app/unknown",
    "/app/ai/table/123",
    "/app/reports/not-a-report",
    "/app/settings/not-a-panel",
    "/app/floor/unknown/123",
    "/app/floor/table/%E0%A4%A",
    "/app/floor/table/123/extra",
  ]) {
    assert.equal(parseDashboardRoute(pathname), null);
  }
});

test("preserves a table deep link until the table response is authoritative", () => {
  const baseInput = {
    selectedTableId: "table-from-deep-link",
    availableTableIds: ["stale-cached-table"],
  };

  for (const queryState of [
    {
      label: "initial loading",
      isQuerySuccess: false,
      isQueryFetching: true,
      isQueryRefetchError: false,
    },
    {
      label: "initial error",
      isQuerySuccess: false,
      isQueryFetching: false,
      isQueryRefetchError: false,
    },
    {
      label: "background refetch",
      isQuerySuccess: true,
      isQueryFetching: true,
      isQueryRefetchError: false,
    },
    {
      label: "refetch error with cached data",
      isQuerySuccess: true,
      isQueryFetching: false,
      isQueryRefetchError: true,
    },
  ]) {
    assert.deepEqual(
      reconcileDashboardTableSelection({ ...baseInput, ...queryState }),
      { action: "preserve" },
      queryState.label,
    );
  }
});

test("reconciles table selection after a settled successful response", () => {
  const settledSuccess = {
    isQuerySuccess: true,
    isQueryFetching: false,
    isQueryRefetchError: false,
  };

  assert.deepEqual(
    reconcileDashboardTableSelection({
      selectedTableId: "known-table",
      availableTableIds: ["known-table", "other-table"],
      ...settledSuccess,
    }),
    { action: "preserve" },
  );

  assert.deepEqual(
    reconcileDashboardTableSelection({
      selectedTableId: "missing-table",
      availableTableIds: ["first-table", "other-table"],
      ...settledSuccess,
    }),
    { action: "replace", selectedTableId: "first-table" },
  );

  assert.deepEqual(
    reconcileDashboardTableSelection({
      selectedTableId: "missing-table",
      availableTableIds: [],
      ...settledSuccess,
    }),
    { action: "replace", selectedTableId: null },
  );
});

test("keeps a salon inspector closed across authoritative table refreshes", () => {
  const input = {
    availableTableIds: ["first-table", "other-table"],
    isQuerySuccess: true,
    isQueryFetching: false,
    isQueryRefetchError: false,
    autoSelectFirstTable: false,
  };

  // Opening the screen or closing its inspector must expose the whole map,
  // including the unselected Flow panel, without reopening the first table.
  assert.deepEqual(
    reconcileDashboardTableSelection({ ...input, selectedTableId: null }),
    { action: "preserve" },
  );
  assert.deepEqual(
    reconcileDashboardTableSelection({ ...input, selectedTableId: "other-table" }),
    { action: "preserve" },
  );
  assert.deepEqual(
    reconcileDashboardTableSelection({ ...input, selectedTableId: "removed-table" }),
    { action: "replace", selectedTableId: null },
  );

  // A pending refetch still cannot discard a selected table or deep link.
  assert.deepEqual(
    reconcileDashboardTableSelection({
      ...input,
      selectedTableId: "pending-table",
      isQueryFetching: true,
    }),
    { action: "preserve" },
  );

  // The separate Tables section retains its established automatic selection.
  assert.deepEqual(
    reconcileDashboardTableSelection({
      ...input,
      selectedTableId: null,
      autoSelectFirstTable: true,
    }),
    { action: "replace", selectedTableId: "first-table" },
  );
});

test("entering the salon clears the first table selected by the overview", () => {
  const query = {
    availableTableIds: ["first-table", "other-table"],
    isQuerySuccess: true,
    isQueryFetching: false,
    isQueryRefetchError: false,
  };
  const overview = reconcileDashboardTableSelection({ ...query, selectedTableId: null });
  assert.deepEqual(overview, { action: "replace", selectedTableId: "first-table" });
  const selectedTableId = resolveDashboardTableNavigationSelection({
    selectedTableId: overview.selectedTableId, currentSection: "overview", nextSection: "floor",
  });
  assert.equal(selectedTableId, null);
  assert.deepEqual(reconcileDashboardTableSelection({ ...query, selectedTableId, autoSelectFirstTable: false }), { action: "preserve" });
});

test("salon navigation preserves explicit focus actions and selections within the salon", () => {
  for (const currentSection of ["overview", "orders", "billing", "floor", "tables"]) {
    assert.equal(resolveDashboardTableNavigationSelection({
      selectedTableId: "first-table", currentSection, nextSection: "floor", tableId: "requested-table",
    }), "requested-table");
  }
  assert.equal(resolveDashboardTableNavigationSelection({
    selectedTableId: "clicked-table", currentSection: "floor", nextSection: "floor",
  }), "clicked-table");
  assert.equal(resolveDashboardTableNavigationSelection({
    selectedTableId: "clicked-table", currentSection: "floor", nextSection: "billing",
  }), "clicked-table");
});

test("browser history restores plain salon and explicit table routes separately", () => {
  for (const currentSection of ["overview", "floor", "tables"]) {
    const input = { selectedTableId: "previous-table", currentSection, nextSection: "floor", fromHistory: true };
    assert.equal(resolveDashboardTableNavigationSelection(input), null);
    assert.equal(resolveDashboardTableNavigationSelection({ ...input, tableId: "linked-table" }), "linked-table");
  }
  assert.equal(resolveDashboardTableNavigationSelection({
    selectedTableId: "selected-table", currentSection: "billing", nextSection: "tables", fromHistory: true,
  }), "selected-table");
});
