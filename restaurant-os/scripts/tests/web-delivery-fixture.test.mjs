import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import {
  authenticatedQualityFixtureScript,
  waitForDeliveryMapReady,
} from "../check-web-browser-quality.mjs";

function fixtureClient({
  withReturned = false,
  pathname = "/app/delivery",
} = {}) {
  const context = createContext({
    URL,
    Response,
    navigator: Object.create({
      get onLine() {
        return false;
      },
    }),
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

test("successful API fixture declares online independently of the isolated runner", async () => {
  const client = fixtureClient();
  assert.equal(client.context.navigator.onLine, true);
  assert.equal((await client.get("/api/products")).status, 200);
  Object.defineProperty(client.context.navigator, "onLine", {
    configurable: true,
    value: false,
  });
  assert.equal(
    client.context.navigator.onLine,
    false,
    "dedicated offline scenarios can still override the fixture signal",
  );
});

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
  /*
   * RELATIVO, NAO ABSOLUTO (17/09/2026).
   *
   * Isto media 1 e 2 entregas cravadas. O assunto do teste, porem, e o
   * `includeReturned`: a entrega DEVOLVIDA e opcional, nao tem geometria e nao
   * mexe nas contagens. Prender o numero total ao fixture fazia o teste
   * reprovar toda vez que o fixture ganhava um caso novo — foi o que aconteceu
   * quando a Central passou a precisar de uma entrega ATRIBUIDA para auditar
   * "Trocar" e "Tirar". O que importa e a DIFERENCA de exatamente uma, e a
   * identidade de quem entra.
   */
  assert.ok(defaults.body.deliveries.length >= 1);
  assert.deepEqual(hidden.body, defaults.body);
  assert.equal(
    visible.body.deliveries.length,
    defaults.body.deliveries.length + 1,
    "`includeReturned=true` acrescenta a devolvida, e so ela",
  );
  const returned = visible.body.deliveries.find(
    (row) => row.id === "quality-returned-delivery",
  );
  assert.ok(returned, "a entrega devolvida sumiu do recorte que a pede");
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

function mapReadinessClient({
  loadAfter = 1,
  positions = [10],
  moving = false,
} = {}) {
  let loaded = false;
  let markerX = 10;
  let readinessSamples = 0;
  let geometrySamples = 0;
  const selectors = [];
  const rect = (x = 0) => ({ x, y: 0, width: 40, height: 40 });
  const marker = { getBoundingClientRect: () => rect(markerX) };
  const control = { getBoundingClientRect: () => rect() };
  const map = {
    classList: { contains: () => false },
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 876, height: 620 }),
    querySelectorAll: () => [marker, control, control],
  };
  const context = createContext({
    document: {
      title: "Delivery fixture",
      body: { innerText: "The page shell is already rendered" },
      querySelector(selector) {
        selectors.push(selector);
        if (selector === ".rd-page") return control;
        return loaded ? map : null;
      },
      querySelectorAll: () => [],
    },
    location: { href: "http://quality.invalid/app/delivery" },
  });
  return {
    selectors,
    get readinessSamples() {
      return readinessSamples;
    },
    get geometrySamples() {
      return geometrySamples;
    },
    async send(method, { expression }) {
      assert.equal(method, "Runtime.evaluate");
      if (expression.includes("const alvo =")) {
        readinessSamples += 1;
        loaded = readinessSamples >= loadAfter;
      }
      if (expression.includes("function browserDeliveryMapFingerprint")) {
        markerX = moving
          ? geometrySamples
          : positions[Math.min(geometrySamples, positions.length - 1)];
        geometrySamples += 1;
      }
      return { result: { value: runInContext(expression, context) } };
    },
  };
}

test("delivery readiness waits for the lazy engine and its populated controls after the shell renders", async () => {
  const client = mapReadinessClient({ loadAfter: 3 });
  await waitForDeliveryMapReady(client, 2_000);
  assert.equal(client.readinessSamples, 3);
  assert.equal(client.geometrySamples, 3);
  assert.ok(
    client.selectors.some(
      (selector) =>
        selector.includes(".leaflet-container") &&
        selector.includes(".leaflet-control-zoom-in") &&
        selector.includes(".leaflet-control-zoom-out") &&
        selector.includes(".rd-vehicle-marker"),
    ),
  );
});

test("delivery readiness waits for marker geometry to settle even when control counts stay constant", async () => {
  const client = mapReadinessClient({ positions: [10, 11, 12, 12, 12] });
  await waitForDeliveryMapReady(client, 2_000);
  assert.equal(client.geometrySamples, 5);
});

test("delivery readiness rejects a missing map with the existing per-route timeout", async () => {
  const client = mapReadinessClient({ loadAfter: Infinity });
  await assert.rejects(
    waitForDeliveryMapReady(client, 150),
    /WEB_READY_SELECTOR_TIMEOUT:.*leaflet-container/,
  );
  assert.equal(client.geometrySamples, 0);
});

test("delivery readiness rejects continuously changing map geometry instead of capturing it", async () => {
  const client = mapReadinessClient({ moving: true });
  await assert.rejects(
    waitForDeliveryMapReady(client, 150),
    /WEB_READY_SELECTOR_TIMEOUT:delivery-map-geometry/,
  );
  assert.ok(client.geometrySamples > 0);
});
