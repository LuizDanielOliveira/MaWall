import assert from "node:assert/strict";
import test from "node:test";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";
import {
  isSectionPermissionAllowed,
  sectionAccessDecision,
  sectionAllowsAction,
} from "./section-access.js";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A NAVEGACAO OPERACIONAL OBEDECE AS MESMAS PERMISSOES DA API — executada
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `operational-rbac-contract.test.mjs` provava isto procurando
 * `allOf: ["floor_map.view", "table.view"]` no texto do manifesto e
 * `return profile(` em cada ramo de cargo do `operational-shared.ts`. Aqui o
 * manifesto real decide (`sectionAccessDecision`/`sectionAllowsAction`) e o
 * `getOperationalProfile` real e chamado com cada cargo: o que se afirma e
 * quem entra e quem fica de fora.
 *
 * O que ainda depende da tela montada (o `OperationalDashboard` repassando
 * `sectionAllowsAction` ao mapa e ao balcao, e os botoes da Central de
 * Entregas atras de cada permissao) continua no contrato antigo.
 */

const context = (
  permissions,
  releaseCapabilities = { DELIVERY_ENABLED: true },
) => ({
  permissions,
  featureFlags: {},
  releaseCapabilities,
});

test("o Salao exige o mapa E as mesas, como as duas APIs que ele consome", () => {
  for (const permissions of [["floor_map.view"], ["table.view"], []]) {
    assert.deepEqual(
      sectionAccessDecision("floor", context(permissions)),
      { allowed: false, reason: "permission" },
      `Salao com so ${JSON.stringify(permissions)} seria porta pintada`,
    );
  }
  assert.equal(
    sectionAccessDecision("floor", context(["floor_map.view", "table.view"]))
      .allowed,
    true,
  );
});

test("editar o mapa e uma acao propria do Salao, atras de floor_map.edit", () => {
  const viewer = context(["floor_map.view", "table.view"]);
  assert.equal(sectionAllowsAction("floor", "floor-map-edit", viewer), false);
  assert.equal(
    sectionAllowsAction(
      "floor",
      "floor-map-edit",
      context(["floor_map.view", "table.view", "floor_map.edit"]),
    ),
    true,
  );
});

test("Entregas abre com delivery.view, sem pedir relatorio, e cada comando tem a sua permissao", () => {
  assert.equal(
    sectionAccessDecision("delivery", context(["delivery.view"])).allowed,
    true,
  );
  assert.equal(
    sectionAccessDecision("delivery", context(["report.view"])).allowed,
    false,
    "relatorio nao abre a Central",
  );
  const viewer = context(["delivery.view"]);
  for (const [action, permission] of [
    ["delivery-assign", "delivery.assign"],
    ["delivery-dispatch", "delivery.dispatch"],
    ["delivery-confirm", "delivery.deliver"],
    ["delivery-return", "delivery.return"],
    ["delivery-courier-manage", "delivery.courier.manage"],
  ]) {
    assert.equal(
      sectionAllowsAction("delivery", action, viewer),
      false,
      `${action} sem ${permission}`,
    );
    assert.equal(
      sectionAllowsAction(
        "delivery",
        action,
        context(["delivery.view", permission]),
      ),
      true,
      `${action} com ${permission}`,
    );
  }
});

test("o balcao so abre uma entrega com delivery.create e o catalogo", () => {
  const seller = context(["order.view", "order.create", "product.view"]);
  assert.equal(
    sectionAllowsAction("orders", "order-create-delivery", seller),
    false,
  );
  assert.equal(
    sectionAllowsAction(
      "orders",
      "order-create-delivery",
      context([
        "order.view",
        "order.create",
        "product.view",
        "delivery.create",
      ]),
    ),
    true,
  );
});

const { getOperationalProfile } = loadComponent("pages/operational-shared.ts", {
  "../ui/formatters": { formatCurrency: (value) => String(value) },
});
const t = (key) => key;
const ROLES = [
  "owner",
  "manager",
  "kitchen",
  "bar",
  "cashier",
  "waiter",
  "stock",
  "perfil-sob-medida",
];

test("o cargo escolhe so a apresentacao: as secoes saem das permissoes efetivas", () => {
  for (const permissions of [
    ["order.view"],
    ["cash_register.view", "bill.view"],
    ["floor_map.view", "table.view", "kitchen.view", "report.view"],
    [],
  ]) {
    const expected = DASHBOARD_SECTION_IDS.filter((section) =>
      isSectionPermissionAllowed(section, permissions),
    );
    for (const role of ROLES) {
      const profile = getOperationalProfile([role], permissions, t);
      assert.deepEqual(
        profile.sections,
        expected,
        `${role} com ${JSON.stringify(permissions)}: o nome do cargo nao concede nem tira secao`,
      );
      assert.ok(
        expected.length === 0
          ? profile.defaultSection === "overview"
          : expected.includes(profile.defaultSection),
        `${role}: a secao inicial precisa ser uma que a pessoa pode abrir`,
      );
    }
  }
});

test("dono sem permissao de caixa nao ve Caixa; garcom com permissao de caixa ve", () => {
  const owner = getOperationalProfile(["owner"], ["order.view"], t);
  assert.equal(owner.sections.includes("cash"), false);
  const waiter = getOperationalProfile(
    ["waiter"],
    ["order.view", "cash_register.view"],
    t,
  );
  assert.equal(waiter.sections.includes("cash"), true);
});

test("a Tela de Tudo e a tela inicial de quem gerencia e dos perfis sob medida", () => {
  const gestao = ["order.view", "floor_map.view", "table.view", "kitchen.queue.view", "report.view"];
  for (const role of ["owner", "manager", "perfil-sob-medida"]) {
    const profile = getOperationalProfile([role], gestao, t);
    assert.equal(profile.defaultSection, "tudo", `${role} abre na Tela de Tudo`);
  }
  // Os cargos focados continuam na tela do proprio trabalho.
  assert.equal(getOperationalProfile(["kitchen"], gestao, t).defaultSection, "kitchen");
  assert.equal(getOperationalProfile(["waiter"], gestao, t).defaultSection, "tables");
  // Sem ver pedidos nao ha Tela de Tudo: quem gerencia volta ao Mapa do salao,
  // e nao a Visao geral (que seria a primeira secao da lista).
  const semPedidos = ["system.access", "floor_map.view", "table.view"];
  for (const role of ["owner", "manager"]) {
    const profile = getOperationalProfile([role], semPedidos, t);
    assert.ok(profile.sections.includes("overview"), "a Visao geral esta disponivel");
    assert.equal(profile.defaultSection, "floor", `${role} sem order.view abre no Mapa do salao`);
  }
});
