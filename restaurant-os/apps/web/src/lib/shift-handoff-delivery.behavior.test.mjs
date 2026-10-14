import assert from "node:assert/strict";
import test from "node:test";
import { loadCentral, PERMISSIONS } from "./testing/central-dispatch-harness.mjs";
import { generateDeliverySnapshot } from "./testing/delivery-fixtures.mjs";
const { mount } = await loadCentral();
test("handoff focuses its delivery after the canonical snapshot loads, without opening an incident or sending a command", async t => {
  const snapshot = generateDeliverySnapshot("pequeno", 7, { now: new Date().toISOString() });
  const target = snapshot.deliveries.find(d => d.status === "PENDING") ?? snapshot.deliveries[0];
  const ui = await mount(t, { snapshot, permissions: PERMISSIONS, props: { focusedDeliveryId: target.id } });
  await ui.until(() => ui.$(`[data-delivery-id="${target.id}"][aria-pressed="true"]`), "exact delivery selected after load");
  assert.equal(ui.$("#rd-inspector"), null);
  assert.equal(ui.requests.filter(r => r.method !== "GET").length, 0);
  await ui.refetch();
  assert.ok(ui.$(`[data-delivery-id="${target.id}"][aria-pressed="true"]`));
  assert.equal(ui.requests.filter(r => r.method !== "GET").length, 0);
});
test("a delivery outside the current snapshot never falls back to another row or incident", async t => {
  const snapshot = generateDeliverySnapshot("pequeno", 7, { now: new Date().toISOString() });
  const ui = await mount(t, { snapshot, permissions: PERMISSIONS, props: { focusedDeliveryId: "missing-source" } });
  assert.equal(ui.$('[data-delivery-id][aria-pressed="true"]'), null);
  assert.equal(ui.$("#rd-inspector"), null);
  assert.equal(ui.requests.filter(r => r.method !== "GET").length, 0);
});
