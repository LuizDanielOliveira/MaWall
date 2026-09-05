import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sectionPermissionSnapshot } from "./section-access.js";

const read = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const dashboard = read("../pages/OperationalDashboard.tsx");
const provider = read("../realtime/RealtimeProvider.tsx");

test("event diagnostics cannot subscribe the operational dashboard to every event", () => {
  const operation = dashboard.slice(
    dashboard.indexOf("export function OperationalDashboard()"),
  );
  assert.match(operation, /useRealtimeConnection\(\)/);
  assert.doesNotMatch(operation, /\buseRealtime\(\)/);
  assert.match(
    dashboard,
    /function RealtimeAppShell[\s\S]*?const \{ lastEventAt \} = useRealtime\(\);[\s\S]*?<AppShell \{\.\.\.props\} realtimeLastEventAt=\{lastEventAt\}/,
  );
  const connection = provider.slice(
    provider.indexOf("const connectionValue = useMemo"),
    provider.indexOf("const value = useMemo"),
  );
  assert.doesNotMatch(connection, /lastEventAt|eventsRef/);
  for (const field of ["status", "lastDisconnectReason", "transport", "reconnect"]) {
    assert.ok(connection.includes(field), `connection changes must include ${field}`);
  }
  assert.match(provider, /RealtimeConnectionContext\.Provider value=\{connectionValue\}/);
});

test("delivery permissions remain memoized against current authority", () => {
  assert.match(
    dashboard,
    /const deliveryPermissions = useMemo\([\s\S]*?sectionPermissionSnapshot\("delivery", sectionAccessContext\),\s*\[sectionAccessContext\]/,
  );
  assert.match(dashboard, /permissions=\{deliveryPermissions\}/);
  const allowed = {
    permissions: ["delivery.view", "delivery.dispatch"],
    releaseCapabilities: { DELIVERY_ENABLED: true },
  };
  assert.deepEqual(sectionPermissionSnapshot("delivery", allowed), allowed.permissions);
  assert.deepEqual(
    sectionPermissionSnapshot("delivery", { ...allowed, permissions: [] }),
    [],
  );
  assert.deepEqual(
    sectionPermissionSnapshot("delivery", {
      ...allowed,
      releaseCapabilities: { DELIVERY_ENABLED: false },
    }),
    [],
  );
  assert.match(provider, /emitAuthorizationInvalidated\(\)/);
});

test("dragging the map does not warm unrelated sections; navigation intent keeps its authority check", () => {
  const warming = dashboard.slice(
    dashboard.indexOf('if (activeSection === "delivery") return;'),
    dashboard.indexOf("const overviewActive"),
  );
  assert.ok(warming.startsWith('if (activeSection === "delivery") return;'));
  assert.match(warming, /warmOnFirstGesture\(window,/);
  assert.match(
    dashboard,
    /const handleSectionIntent = useCallback\([\s\S]*?warmSectionModule\(section, sectionAccessContext\)/,
  );
  assert.match(
    dashboard,
    /function warmSectionModule[\s\S]*?!sectionAccessDecision\(section, accessContext\)\.allowed/,
  );
});

test("navigation badges use summary outside overview with unchanged authority and polling", () => {
  const queries = dashboard.slice(
    dashboard.indexOf("const deliveryQuery = useQuery"),
    dashboard.indexOf("const alertSummaryQuery = useQuery"),
  );
  assert.match(queries, /enabled: Boolean\(token && canQueryDelivery && overviewActive\)/);
  assert.match(queries, /enabled: Boolean\(token && canQueryDelivery && !overviewActive\)/);
  assert.match(queries, /notifyOnChangeProps: overviewActive \? undefined : \[\]/);
  assert.equal((queries.match(/refetchInterval: connected \? 30_000 : 20_000/g) ?? []).length, 2);
  assert.match(dashboard, /deliverySummaryQuery\.data\?\.stats/);
  assert.match(dashboard, /deliverySummaryQuery\.data\?\.lateCount/);
  assert.match(dashboard, /deliveryOverview=\{deliveryOverview \?\? null\}/);
  assert.match(dashboard, /isLoading: deliveryQuery\.isLoading/);
  assert.match(dashboard, /isRemoteForbiddenError\(deliveryQuery\.error\)/);
});
