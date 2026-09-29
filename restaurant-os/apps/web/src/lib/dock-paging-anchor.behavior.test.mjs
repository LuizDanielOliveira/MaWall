import assert from "node:assert/strict";
import test from "node:test";
import { loadCentral } from "./testing/central-dispatch-harness.mjs";
import { generateDeliverySnapshot } from "./testing/delivery-fixtures.mjs";

const { React, mount } = await loadCentral();

test("anchored page remains stable after earlier removals and still reaches every trailing row", async (t) => {
  const snapshot = generateDeliverySnapshot("pequeno", 83, {
    now: new Date().toISOString(),
  });
  snapshot.mapboxToken = "public-fixture-token";
  const template = snapshot.deliveries.find(
    (entry) => entry.status === "PENDING",
  );
  assert.ok(template);
  snapshot.deliveries = Array.from({ length: 60 }, (_, index) => ({
    ...structuredClone(template),
    id: `paging-stop-${String(index).padStart(2, "0")}`,
    code: String(50000 + index),
    customerName: `Cliente ${index}`,
    placedAt: new Date(Date.now() - (60 - index) * 60000).toISOString(),
  }));
  snapshot.runs = [];
  snapshot.stats = {
    ...snapshot.stats,
    pending: 60,
    assigned: 0,
    dispatched: 0,
  };
  const view = await mount(t, { snapshot, permissions: ["delivery.view"] });
  const rows = () => view.$$(".rd-row[data-delivery-id]");
  const ids = () => rows().map((row) => row.dataset.deliveryId);
  const next = () => view.$(".rd-dock-pages button:last-child");
  const previous = () => view.$(".rd-dock-pages button:first-child");
  await view.until(() => rows().length === 25, "first page");
  const firstPage = ids();
  await view.click(next());
  const secondPage = ids();
  assert.equal(secondPage.length, 25);
  await view.click(rows()[0]);
  await React.act(async () => rows()[0].focus());
  await view.flush();
  const focused = view.document.activeElement;

  // A realtime update removes ten rows before the focused page. The current
  // page must not move underneath the editor, and the tail must stay reachable.
  const removed = new Set(firstPage.slice(0, 10));
  snapshot.deliveries = snapshot.deliveries.filter(
    (entry) => !removed.has(entry.id),
  );
  snapshot.stats.pending = 50;
  await React.act(async () =>
    view.client.setQueriesData(
      { queryKey: ["delivery", "map-snapshot"] },
      structuredClone(snapshot),
    ),
  );
  await view.flush();
  assert.deepEqual(ids(), secondPage, "refetch shifted the anchored window");
  assert.equal(view.document.activeElement, focused);
  assert.equal(next().disabled, false, "ten remaining rows became unreachable");

  await view.click(next());
  const trailing = snapshot.deliveries
    .filter(
      (entry) =>
        !firstPage.includes(entry.id) && !secondPage.includes(entry.id),
    )
    .map((entry) => entry.id);
  assert.equal(trailing.length, 10);
  for (const id of trailing)
    assert.ok(ids().includes(id), `trailing row ${id} skipped`);
  assert.ok(rows().length <= 25);
  assert.equal(next().disabled, true);
  assert.equal(previous().disabled, false);
  assert.equal(
    view.document.activeElement,
    rows()[0],
    "page gesture did not focus its first row",
  );
  await view.click(previous());
  assert.ok(ids().some((id) => secondPage.includes(id)));
  assert.ok(rows().length <= 25);
  assert.equal(
    view.requests.filter((request) => request.method !== "GET").length,
    0,
  );
});
