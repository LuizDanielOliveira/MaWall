import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  keepPreviousData,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";

const source = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

test("returned-history loading preserves the snapshot that keeps the existing map mounted", async () => {
  assert.match(source, /placeholderData: keepPreviousData/);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const initial = {
    mapboxToken: "public-map-token",
    origin: { lat: -23.5, lng: -47.4 },
    deliveries: [],
  };
  const observer = new QueryObserver(client, {
    queryKey: ["delivery", "map-snapshot", false],
    queryFn: async () => initial,
    placeholderData: keepPreviousData,
  });
  const unsubscribe = observer.subscribe(() => {});
  let resolveHistory;
  try {
    await observer.refetch();
    const before = observer.getCurrentResult().data;
    observer.setOptions({
      queryKey: ["delivery", "map-snapshot", true],
      queryFn: () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
      placeholderData: keepPreviousData,
    });
    const loading = observer.getCurrentResult();
    assert.equal(loading.isFetching, true);
    assert.equal(loading.isPlaceholderData, true);
    assert.equal(
      loading.data,
      before,
      "map data must keep its identity during the request",
    );
    assert.equal(loading.data.origin, initial.origin);
    resolveHistory({ ...initial, deliveries: [{ id: "returned" }] });
    await observer.refetch({ cancelRefetch: false });
    assert.deepEqual(observer.getCurrentResult().data.deliveries, [
      { id: "returned" },
    ]);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("a pending initial snapshot cannot mount or download the Leaflet fallback", () => {
  // `let` desde 27/09/2026: "Tentar carregar o mapa" (MapEngineBoundary)
  // recria o `lazy` depois de um import rejeitado. Continua sob demanda.
  assert.match(source, /let LeafletDeliveryMap = lazy\(loadLeafletMap\);/);
  assert.match(
    source,
    /const loadLeafletMap = \(\) =>\s*import\("\.\/LeafletDeliveryMap"\)/,
  );
  assert.doesNotMatch(
    source,
    /import L from "leaflet"|import "leaflet\/dist\/leaflet.css"/,
  );
  const mapBranch = source.slice(
    source.indexOf("{usingMapbox && mapboxToken && data?.origin ? ("),
    source.indexOf("{/* F13(a): degradado"),
  );
  assert.match(mapBranch, /\) : leafletData\?\.origin \? \(/);
  assert.match(mapBranch, /<Suspense[\s\S]*<LeafletDeliveryMap/);
  assert.match(mapBranch, /\) : \(\s*<div className="rd-map"\s*\/>/);
});
