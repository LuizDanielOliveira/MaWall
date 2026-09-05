import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import { authenticatedQualityFixtureScript } from "../check-web-browser-quality.mjs";

function fixtureClient({
  withReturned = false,
  pathname = "/app/delivery",
} = {}) {
  const context = createContext({
    URL,
    Response,
    location: {
      pathname,
      href: `http://quality.invalid${pathname}`,
      origin: "http://quality.invalid",
      hash: "",
    },
    fetch() {
      throw new Error("Unexpected network request in deterministic fixture");
    },
  });
  let fixture = authenticatedQualityFixtureScript();
  if (withReturned) {
    // Só este teste amplia os dados; o cenário visual original fica idêntico.
    fixture = fixture.replace(
      "const waiterFixtures =",
      `fixtures["/api/delivery/map-snapshot"].deliveries.push({
        ...fixtures["/api/delivery/map-snapshot"].deliveries[0],
        id: "quality-returned-delivery",
        status: "DELIVERED",
        deliveredAt: "2026-07-14T11:40:00.000Z",
        returnedAt: "2026-07-14T11:55:00.000Z"
      });
      const waiterFixtures =`,
    );
  }
  runInContext(fixture, context);
  return {
    async get(path) {
      const response = await context.fetch(path);
      return { status: response.status, body: await response.json() };
    },
    context,
  };
}

test("map snapshot preserves the current visual fixture for default, false and true query values", async () => {
  const client = fixtureClient();
  const overview = await client.get("/api/delivery/overview");
  assert.equal(overview.status, 200);
  for (const query of ["", "?includeReturned=false", "?includeReturned=true"]) {
    const snapshot = await client.get(`/api/delivery/map-snapshot${query}`);
    assert.equal(snapshot.status, 200);
    assert.deepEqual(snapshot.body, overview.body);
  }
  assert.equal(overview.body.deliveries[0].id, "quality-delivery-1");
  assert.equal(
    overview.body.mapboxToken,
    null,
    "keep the existing visual map engine",
  );
});

test("returned deliveries are opt-in, have no route geometry, and do not change aggregate stats", async () => {
  const client = fixtureClient({ withReturned: true });
  const defaults = await client.get("/api/delivery/map-snapshot");
  const hidden = await client.get(
    "/api/delivery/map-snapshot?includeReturned=false",
  );
  const visible = await client.get(
    "/api/delivery/map-snapshot?includeReturned=true",
  );
  assert.equal(defaults.body.deliveries.length, 1);
  assert.deepEqual(hidden.body, defaults.body);
  assert.equal(visible.body.deliveries.length, 2);
  const returned = visible.body.deliveries.find(
    (row) => row.id === "quality-returned-delivery",
  );
  assert.equal(returned.routeGeometry, null);
  assert.deepEqual(visible.body.stats, hidden.body.stats);
  assert.ok(visible.body.deliveries[0].routeGeometry.length > 0);
});

test("summary serves identical operational badge counts without customer or route payloads", async () => {
  // Firefox reuses this same fixture on floor/orders/integrations as well.
  for (const pathname of [
    "/app/delivery",
    "/app/floor",
    "/app/orders",
    "/app/integrations",
  ]) {
    const client = fixtureClient({ pathname });
    const overview = await client.get("/api/delivery/overview");
    const summary = await client.get("/api/delivery/summary");
    assert.equal(summary.status, 200);
    assert.deepEqual(summary.body, {
      stats: overview.body.stats,
      lateCount: overview.body.intel.late.length,
    });
    assert.deepEqual(Object.keys(summary.body).sort(), ["lateCount", "stats"]);
  }
});

test("fixture enforces snapshot query validation and still fails for unknown endpoints", async () => {
  const client = fixtureClient();
  for (const value of ["yes", "1", "TRUE", ""]) {
    const response = await client.get(
      `/api/delivery/map-snapshot?includeReturned=${value}`,
    );
    assert.equal(response.status, 400);
    assert.equal(response.body.statusCode, 400);
  }
  const unknown = await client.get("/api/delivery/not-a-real-endpoint");
  assert.equal(unknown.status, 503);
  assert.equal(unknown.body.code, "QUALITY_FIXTURE_NOT_IMPLEMENTED");
});
