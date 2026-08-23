import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";
import {
  SECTION_ACCESS,
  authorizedDashboardSections,
  authorizedMobileSections,
  isSectionPermissionAllowed,
  loadSectionModule,
  sectionAccessDecision,
  sectionAllowsAction,
  sectionAllowsQuery,
} from "./section-access.js";

const enabledCapabilities = Object.freeze({
  featureFlags: Object.freeze({ HELP_CENTER_ENABLED: true }),
  releaseCapabilities: Object.freeze({
    AI_MODE: "read-only",
    DELIVERY_ENABLED: true,
    INTEGRATION_WRITES_ENABLED: true,
  }),
});

const context = (permissions, overrides = {}) => ({
  permissions,
  ...enabledCapabilities,
  ...overrides,
});

test("SECTION_ACCESS cobre exatamente as 21 rotas com contrato completo", () => {
  assert.deepEqual(Object.keys(SECTION_ACCESS), [...DASHBOARD_SECTION_IDS]);
  assert.equal(Object.keys(SECTION_ACCESS).length, 21);

  for (const section of DASHBOARD_SECTION_IDS) {
    const definition = SECTION_ACCESS[section];
    assert.equal(definition.id, section);
    assert.equal(definition.route, `/app/${section}`);
    assert.ok(Array.isArray(definition.allOf));
    assert.ok(Array.isArray(definition.anyOf));
    assert.ok("capability" in definition);
    assert.ok(["allow", "block", "direct"].includes(definition.mobile));
    assert.equal(typeof definition.loader, "function");
    assert.ok(Array.isArray(definition.queries));
    assert.ok(Array.isArray(definition.actions));
    assert.equal(definition.telemetry, `dashboard.section.${section}`);
  }
});

test("category.view sem product.view não monta Cardápio nem suas queries", () => {
  const categoryOnly = context(["system.access", "category.view"]);
  assert.equal(sectionAccessDecision("menu", categoryOnly).allowed, false);
  assert.equal(sectionAllowsQuery("menu", "products", categoryOnly), false);
  assert.equal(
    sectionAccessDecision("menu", context(["system.access", "product.view"]))
      .allowed,
    true,
  );
});

test("ingredient.view sem inventory.view fecha; inventory.view sozinho abre o contrato real", () => {
  const ingredientOnly = context(["system.access", "ingredient.view"]);
  assert.equal(
    sectionAccessDecision("inventory", ingredientOnly).allowed,
    false,
  );
  assert.equal(
    sectionAllowsQuery("inventory", "inventory", ingredientOnly),
    false,
  );

  const inventoryOnly = context(["system.access", "inventory.view"]);
  assert.equal(sectionAccessDecision("inventory", inventoryOnly).allowed, true);
  assert.equal(
    sectionAllowsQuery("inventory", "inventory", inventoryOnly),
    true,
  );
  assert.equal(
    sectionAllowsAction("inventory", "inventory-manage", inventoryOnly),
    false,
  );
});

test("reservas e fila são subfontes independentes e reservation.view não inventa autoridade", () => {
  const viewOnly = context(["system.access", "reservation.view"]);
  assert.equal(sectionAccessDecision("reservations", viewOnly).allowed, false);

  const reservations = context(["system.access", "reservation.manage"]);
  assert.equal(
    sectionAccessDecision("reservations", reservations).allowed,
    true,
  );
  assert.equal(
    sectionAllowsQuery("reservations", "reservations", reservations),
    true,
  );
  assert.equal(
    sectionAllowsQuery("reservations", "waitlist", reservations),
    false,
  );

  const waitlist = context(["system.access", "waitlist.manage"]);
  assert.equal(sectionAccessDecision("reservations", waitlist).allowed, true);
  assert.equal(
    sectionAllowsQuery("reservations", "reservations", waitlist),
    false,
  );
  assert.equal(sectionAllowsQuery("reservations", "waitlist", waitlist), true);

  const both = context([
    "system.access",
    "reservation.manage",
    "waitlist.manage",
    "table.view",
  ]);
  assert.equal(sectionAllowsQuery("reservations", "reservations", both), true);
  assert.equal(sectionAllowsQuery("reservations", "waitlist", both), true);
  assert.equal(sectionAllowsQuery("reservations", "tables", both), true);
});

test("report.view não liga IA quando AI_MODE está off", () => {
  const reportOnly = context(["system.access", "report.view"], {
    releaseCapabilities: {
      ...enabledCapabilities.releaseCapabilities,
      AI_MODE: "off",
    },
  });
  assert.equal(sectionAccessDecision("reports", reportOnly).allowed, true);
  assert.deepEqual(sectionAccessDecision("ai", reportOnly), {
    allowed: false,
    reason: "capability",
  });
});

test("order.create no celular exige o catálogo; com product.view Vender é a única operação liberada", () => {
  const commandOnly = context(["system.access", "order.create"]);
  assert.equal(sectionAccessDecision("sell", commandOnly).allowed, false);
  assert.ok(!authorizedMobileSections(commandOnly).includes("sell"));

  const seller = context(["system.access", "order.create", "product.view"]);
  assert.equal(sectionAccessDecision("sell", seller).allowed, true);
  assert.ok(authorizedMobileSections(seller).includes("sell"));
  for (const dense of ["orders", "billing", "cash", "menu", "inventory"]) {
    assert.ok(!authorizedMobileSections(seller).includes(dense));
  }
});

test("papel customizado deriva acesso das permissões e não herda Cozinha pelo nome", () => {
  const custom = context(["system.access", "order.view", "report.view"], {
    releaseCapabilities: {
      ...enabledCapabilities.releaseCapabilities,
      AI_MODE: "off",
    },
  });
  const allowed = authorizedDashboardSections(custom);
  assert.ok(allowed.includes("overview"));
  assert.ok(allowed.includes("orders"));
  assert.ok(allowed.includes("reports"));
  assert.ok(!allowed.includes("kitchen"));
  assert.ok(!allowed.includes("ai"));
});

test("URL profunda usa a mesma decisão e falha sem carregar módulo ou query", async () => {
  const denied = context(["system.access", "order.view"]);
  assert.deepEqual(sectionAccessDecision("cash", denied), {
    allowed: false,
    reason: "permission",
  });
  assert.equal(sectionAllowsQuery("cash", "cash-current", denied), false);

  let loaded = false;
  const instrumentedLoader = async () => {
    loaded = true;
    return {};
  };
  await assert.rejects(
    loadSectionModule("cash", denied, instrumentedLoader),
    /Forbidden dashboard section/,
  );
  assert.equal(loaded, false);
});

test("mudança de permissão revoga seção, query e ação na recomputação seguinte", () => {
  const before = context([
    "system.access",
    "cash_register.view",
    "cash_register.manage",
  ]);
  assert.equal(sectionAccessDecision("cash", before).allowed, true);
  assert.equal(sectionAllowsQuery("cash", "cash-current", before), true);
  assert.equal(sectionAllowsAction("cash", "cash-manage", before), true);

  const after = context(["system.access"]);
  assert.equal(sectionAccessDecision("cash", after).allowed, false);
  assert.equal(sectionAllowsQuery("cash", "cash-current", after), false);
  assert.equal(sectionAllowsAction("cash", "cash-manage", after), false);
});

test("matriz do frontend espelha os controllers nos pontos antes contraditórios", async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const categories = await read(
    "../../../../services/api/src/categories/categories.controller.ts",
  );
  const ingredients = await read(
    "../../../../services/api/src/inventory/ingredients.controller.ts",
  );
  const reservations = await read(
    "../../../../services/api/src/reservations/reservations.controller.ts",
  );
  const waitlist = await read(
    "../../../../services/api/src/waitlist/waitlist.controller.ts",
  );
  const channelOrders = await read(
    "../../../../services/api/src/integrations/channel-orders.controller.ts",
  );

  assert.match(categories, /@RequirePermissions\('product\.view'\)/);
  assert.match(ingredients, /@RequirePermissions\('inventory\.view'\)/);
  assert.match(reservations, /@RequirePermissions\('reservation\.manage'\)/);
  assert.match(waitlist, /@RequirePermissions\('waitlist\.manage'\)/);
  assert.match(
    channelOrders,
    /@Post\(':id\/verify-delivery-code'\)[\s\S]*@RequirePermissions\('delivery\.deliver'\)/,
  );

  assert.equal(isSectionPermissionAllowed("menu", ["category.view"]), false);
  assert.equal(
    isSectionPermissionAllowed("inventory", ["ingredient.view"]),
    false,
  );
  assert.equal(
    isSectionPermissionAllowed("reservations", ["reservation.view"]),
    false,
  );
  assert.equal(
    sectionAllowsAction(
      "orders",
      "channel-delivery-confirm",
      context(["order.view"]),
    ),
    false,
  );
  assert.equal(
    sectionAllowsAction(
      "orders",
      "channel-delivery-confirm",
      context(["order.view", "delivery.deliver"]),
    ),
    true,
  );
  // "Saiu para entrega" do pedido do iFood: a permissao do despacho, nunca a
  // de leitura nem a de confirmar entrega.
  assert.equal(
    sectionAllowsAction(
      "orders",
      "channel-dispatch",
      context(["order.view", "delivery.deliver"]),
    ),
    false,
  );
  assert.equal(
    sectionAllowsAction(
      "orders",
      "channel-dispatch",
      context(["order.view", "delivery.dispatch"]),
    ),
    true,
  );
});
