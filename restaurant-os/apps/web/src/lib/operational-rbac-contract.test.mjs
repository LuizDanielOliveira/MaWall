import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const [
  dashboardSource,
  profileSource,
  sectionAccessSource,
  deliverySource,
  courierSource,
  orderIntakeSource,
] = await Promise.all([
  readFile(
    new URL("../pages/OperationalDashboard.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../pages/operational-shared.ts", import.meta.url), "utf8"),
  readFile(new URL("./section-access.js", import.meta.url), "utf8"),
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
  const deliveryContract = sectionAccessSource.slice(
    sectionAccessSource.indexOf("  delivery: section({"),
    sectionAccessSource.indexOf("  ai: section({"),
  );
  assert.match(
    sectionAccessSource,
    /floor: section\(\{[\s\S]*?allOf: \["floor_map\.view", "table\.view"\]/,
  );
  assert.match(
    sectionAccessSource,
    /delivery: section\(\{[\s\S]*?allOf: \["delivery\.view"\]/,
  );
  assert.match(
    dashboardSource,
    /canEditMap=\{\s*tablesRemoteState === "ready" \|\|\s*tablesRemoteState === "ready-empty"\s*\? sectionAllowsAction\(\s*"floor",\s*"floor-map-edit",\s*sectionAccessContext,\s*\)\s*: false\s*\}/,
  );
  assert.doesNotMatch(deliveryContract, /report\.view/);
});

test("custom profiles derive all operational sections from explicit permissions", () => {
  assert.match(
    profileSource,
    /DASHBOARD_SECTION_IDS\.filter\(\(section\) =>\s*isSectionPermissionAllowed\(section, permissions\)/,
  );
  assert.doesNotMatch(profileSource, /SECTION_PERMISSIONS|sectionPermissions/);
  for (const role of [
    "owner",
    "kitchen",
    "bar",
    "cashier",
    "waiter",
    "stock",
  ]) {
    const start = profileSource.indexOf(`roles.includes("${role}")`);
    const nextBranch = profileSource.indexOf("\n  if (", start + 1);
    const branch = profileSource.slice(
      start,
      nextBranch === -1 ? profileSource.length : nextBranch,
    );
    assert.ok(start >= 0, `ramo de ${role} precisa existir`);
    assert.match(branch, /return profile\(/);
    assert.doesNotMatch(branch, /sections:\s*\[/);
  }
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
    /canCreateDelivery=\{sectionAllowsAction\(\s*"orders",\s*"order-create-delivery",\s*sectionAccessContext,\s*\)\}/,
  );
});
