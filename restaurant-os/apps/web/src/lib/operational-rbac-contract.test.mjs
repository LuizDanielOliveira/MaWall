import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [
  dashboardSource,
  profileSource,
  deliverySource,
  courierSource,
  orderIntakeSource,
] = await Promise.all([
  readFile(
    new URL("../pages/OperationalDashboard.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../pages/operational-shared.ts", import.meta.url), "utf8"),
  readFile(
    new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL(
      "../components/delivery/CourierOperationsModal.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
  readFile(
    new URL("../components/orders/NewOrderIntakeModal.tsx", import.meta.url),
    "utf8",
  ),
]);

test("dashboard navigation uses the same floor and delivery permissions as the API", () => {
  assert.match(dashboardSource, /delivery: \["delivery\.view"\]/);
  assert.match(
    dashboardSource,
    /canEditMap=\{permissions\.includes\("floor_map\.edit"\)\}/,
  );
  assert.doesNotMatch(dashboardSource, /delivery: \["report\.view"\]/);
  assert.doesNotMatch(
    dashboardSource,
    /canEditMap=\{permissions\.includes\("table\.manage"\)\}/,
  );
});

test("custom profiles derive all operational sections from explicit permissions", () => {
  for (const permission of [
    "kitchen.queue.view",
    "bar.queue.view",
    "product.view",
    "customer.view",
    "alert.view",
    "delivery.view",
  ]) {
    assert.match(profileSource, new RegExp(permission.replaceAll(".", "\\.")));
  }
  assert.match(profileSource, /\["delivery", \["delivery\.view"\]\]/);
});

test("delivery commands are rendered only behind their granular permissions", () => {
  for (const permission of [
    "delivery.assign",
    "delivery.dispatch",
    "delivery.deliver",
    "delivery.return",
    "delivery.courier.manage",
  ]) {
    assert.match(deliverySource, new RegExp(permission.replaceAll(".", "\\.")));
  }
  assert.match(deliverySource, /canAssign &&/);
  assert.match(deliverySource, /canDispatch && d\.status === "ASSIGNED"/);
  assert.match(deliverySource, /canDeliver && d\.status === "DISPATCHED"/);
  assert.match(deliverySource, /canConfirmReturn && d\.status === "DELIVERED"/);
  assert.match(courierSource, /tab === ["']team["']\s*&&\s*canManage/);
  assert.match(orderIntakeSource, /canOpenDelivery &&/);
  assert.match(
    dashboardSource,
    /canCreateDelivery=\{permissions\.includes\("delivery\.create"\)\}/,
  );
});
