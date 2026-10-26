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
  productionQueueAuthority,
  platformConsoleDecision,
  isPlatformConsoleAllowed,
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

test("iFood management opens its workspace without granting Orders or missing menu authority", () => {
  for (const flag of [undefined, false, "true", true]) {
    const admin = context(
      ["settings.view", "settings.manage", "menu.manage", "product.view"],
      {
        releaseCapabilities: {
          IFOOD_MANAGEMENT_ENABLED: flag,
          IFOOD_ORDERS_ENABLED: false,
          INTEGRATION_WRITES_ENABLED: false,
        },
      },
    );
    assert.equal(
      sectionAllowsQuery("integrations", "integrations", admin),
      flag === true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "integration-manage", admin),
      flag === true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "catalog-publish", admin),
      flag === true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "integration-orders-prepare", admin),
      false,
    );
    assert.equal(
      sectionAllowsAction("integrations", "catalog-publish", {
        ...admin,
        permissions: ["settings.view", "settings.manage"],
      }),
      false,
    );
  }
});

test("integration readiness loads with settings.view while writes fail closed", async () => {
  for (const flag of [undefined, false, "true", true]) {
    const reader = context(["settings.view", "menu.manage", "product.view"], {
      releaseCapabilities: { INTEGRATION_WRITES_ENABLED: flag },
    });
    let loads = 0;
    await loadSectionModule("integrations", reader, async () => {
      loads += 1;
      return {};
    });
    assert.equal(loads, 1);
    assert.ok(authorizedDashboardSections(reader).includes("integrations"));
    assert.equal(
      sectionAllowsQuery("integrations", "integration-readiness", reader),
      true,
    );
    assert.equal(
      sectionAllowsQuery("integrations", "integrations", reader),
      false,
    );
    assert.equal(
      sectionAllowsAction("integrations", "integration-manage", reader),
      false,
    );
    assert.equal(
      sectionAllowsAction("integrations", "catalog-publish", reader),
      false,
    );
  }
});

test("integration management still requires a strict server write capability", () => {
  const permissions = [
    "settings.view",
    "settings.manage",
    "menu.manage",
    "product.view",
  ];
  for (const flag of [undefined, false, "true", true]) {
    const admin = context(permissions, {
      releaseCapabilities: { INTEGRATION_WRITES_ENABLED: flag },
    });
    assert.equal(
      sectionAllowsQuery("integrations", "integration-readiness", admin),
      true,
    );
    assert.equal(
      sectionAllowsQuery("integrations", "integrations", admin),
      flag === true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "integration-manage", admin),
      flag === true,
    );
    assert.equal(
      sectionAllowsAction("integrations", "catalog-publish", admin),
      flag === true,
    );
  }
});

test("integration lazy route and every resource deny users without settings.view", async () => {
  for (const permissions of [
    [],
    ["settings.manage", "menu.manage", "product.view"],
  ]) {
    const denied = context(permissions);
    let loads = 0;
    await assert.rejects(
      loadSectionModule("integrations", denied, async () => {
        loads += 1;
        return {};
      }),
      /Forbidden dashboard section/,
    );
    assert.equal(loads, 0);
    assert.equal(
      authorizedDashboardSections(denied).includes("integrations"),
      false,
    );
    for (const query of ["integration-readiness", "integrations"]) {
      assert.equal(sectionAllowsQuery("integrations", query, denied), false);
    }
    for (const action of ["integration-manage", "catalog-publish"]) {
      assert.equal(sectionAllowsAction("integrations", action, denied), false);
    }
  }
});

test("SECTION_ACCESS cobre exatamente as 22 rotas com contrato completo", () => {
  assert.deepEqual(Object.keys(SECTION_ACCESS), [...DASHBOARD_SECTION_IDS]);
  assert.equal(Object.keys(SECTION_ACCESS).length, 22);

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

test("Divulgação funciona sem IA e conserva as autoridades de catálogo e relatórios", async () => {
  const owner = context(["branch.manage", "product.view"], { releaseCapabilities: { AI_MODE: "off" } });
  assert.equal(sectionAccessDecision("marketing", owner).allowed, true);
  assert.ok(authorizedMobileSections(owner).includes("marketing"));
  assert.equal(sectionAllowsQuery("marketing", "results", owner), false);
  assert.equal(sectionAllowsAction("marketing", "catalog-import", owner), false);
  assert.equal(sectionAllowsAction("marketing", "campaign-manage", owner), true);
  for (const permissions of [[], ["settings.manage", "product.view"], ["branch.manage"], ["report.view"]]) {
    const denied = context(permissions);
    assert.equal(sectionAccessDecision("marketing", denied).allowed, false);
    await assert.rejects(loadSectionModule("marketing", denied), /Forbidden dashboard section/);
  }
  const full = context([...owner.permissions, "report.view", "product.manage"]);
  assert.equal(sectionAllowsQuery("marketing", "results", full), true);
  assert.equal(sectionAllowsAction("marketing", "catalog-import", full), true);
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

// --- KDS: as duas filas de producao derivam do manifesto ---------------------

test("productionQueueAuthority deriva cozinha e bar do manifesto, sem espelho a mao", () => {
  // O que o KDS media a mao ate 29/08/2026: `granted.includes("kitchen.item.start")`
  // e a mesma linha com prefixo `bar.`. Agora as duas saem daqui, e este teste
  // e a prova de que a derivacao continua dando a MESMA resposta.
  const cozinheiro = context([
    "kitchen.queue.view",
    "kitchen.item.start",
    "kitchen.item.ready",
  ]);
  assert.deepEqual(productionQueueAuthority("kitchen", cozinheiro), {
    canView: true,
    canStart: true,
    canReady: true,
    canDeliver: true,
    // Avisar o canal exige permissao PROPRIA: quem cozinha nao a tem por
    // tabela.
    canSignalReady: false,
  });

  // A mesma pessoa no monitor do BAR nao ve nada — as filas nao se emprestam.
  assert.deepEqual(productionQueueAuthority("bar", cozinheiro), {
    canView: false,
    canStart: false,
    canReady: false,
    canDeliver: false,
    canSignalReady: false,
  });
});

test("fila de producao sem a permissao de ver recusa tudo, inclusive o passe", () => {
  // `canView: false` nao pode conviver com `canReady: true`: seria um botao
  // funcionando numa tela que a pessoa nao tinha autoridade para montar.
  const semFila = context(["kitchen.item.ready", "order.notify_ready"]);
  assert.deepEqual(productionQueueAuthority("kitchen", semFila), {
    canView: false,
    canStart: false,
    canReady: false,
    canDeliver: false,
    canSignalReady: false,
  });
});

test("entregar no passe pesa o mesmo que declarar pronto", () => {
  // Nao existe permissao separada de "deliver" no backend (`*.item.ready`
  // cobre as duas transicoes). Se um dia existir, este teste e o lugar que
  // obriga a separar tambem no manifesto.
  const soStart = context(["bar.queue.view", "bar.item.start"]);
  const authority = productionQueueAuthority("bar", soStart);
  assert.equal(authority.canStart, true);
  assert.equal(authority.canReady, false);
  assert.equal(authority.canDeliver, authority.canReady);
});

test("avisar o canal exige order.notify_ready nas duas filas", () => {
  for (const queue of ["kitchen", "bar"]) {
    const base = [`${queue}.queue.view`, `${queue}.item.ready`];
    assert.equal(
      productionQueueAuthority(queue, context(base)).canSignalReady,
      false,
    );
    assert.equal(
      productionQueueAuthority(queue, context([...base, "order.notify_ready"]))
        .canSignalReady,
      true,
    );
  }
});

test("fila desconhecida no KDS recusa tudo (fail-closed)", () => {
  // `/kds?queue=sobremesa` nao pode cair na cozinha por descuido — era o que o
  // antigo `kind === "bar" ? "bar" : "kitchen"` fazia.
  const dono = context([
    "kitchen.queue.view",
    "kitchen.item.start",
    "kitchen.item.ready",
    "bar.queue.view",
    "order.notify_ready",
  ]);
  for (const desconhecida of ["sobremesa", "", "overview", "__proto__"]) {
    assert.deepEqual(productionQueueAuthority(desconhecida, dono), {
      canView: false,
      canStart: false,
      canReady: false,
      canDeliver: false,
      canSignalReady: false,
    });
  }
});

// --- Console de plataforma (/platform) --------------------------------------

test("o console cross-tenant so abre para isSuperAdmin estritamente true", () => {
  assert.equal(isPlatformConsoleAllowed({ isSuperAdmin: true }), true);
  assert.deepEqual(platformConsoleDecision({ isSuperAdmin: true }), {
    allowed: true,
    reason: null,
  });
});

test("o console recusa qualquer valor que nao seja o booleano true", () => {
  // ESTE e o teste que faltava. `Boolean(user?.isSuperAdmin)` — a forma que a
  // pagina usava — aprova TODOS os valores desta lista menos os tres ultimos.
  // O campo chega opcional do servidor (`isSuperAdmin?: boolean`) e atravessa
  // JSON; bastava voltar como texto para o console cross-tenant abrir.
  for (const impostor of ["false", "true", 1, "yes", {}, [], "0"]) {
    assert.equal(
      isPlatformConsoleAllowed({ isSuperAdmin: impostor }),
      false,
      `isSuperAdmin=${JSON.stringify(impostor)} nao pode abrir o console`,
    );
  }
  for (const vazio of [false, 0, null, undefined, ""]) {
    assert.equal(isPlatformConsoleAllowed({ isSuperAdmin: vazio }), false);
  }
});

test("sessao ausente recusa o console com motivo proprio", () => {
  for (const semSessao of [null, undefined]) {
    assert.deepEqual(platformConsoleDecision(semSessao), {
      allowed: false,
      reason: "no-session",
    });
  }
  // Usuario logado que nao e super-admin recebe motivo DIFERENTE: a tela
  // precisa saber distinguir "nao ha sessao" de "ha sessao sem autoridade".
  assert.deepEqual(platformConsoleDecision({ isSuperAdmin: false }), {
    allowed: false,
    reason: "not-super-admin",
  });
});

test("o manifesto recusa a carga se uma acao de fila sumir", async () => {
  // A verificacao de integridade das filas roda no import de
  // `section-access.js` — mesma disciplina da checagem das 21 secoes. Aqui a
  // prova e indireta e barata: as seis acoes citadas existem de fato, entao a
  // folha carregou; se alguma faltasse, este arquivo inteiro teria falhado no
  // import, que e exatamente o comportamento desejado.
  for (const [queue, actions] of [
    ["kitchen", ["kitchen-start", "kitchen-ready", "kitchen-notify"]],
    ["bar", ["bar-start", "bar-ready", "bar-notify"]],
  ]) {
    for (const actionId of actions) {
      assert.ok(
        SECTION_ACCESS[queue].actions.some(({ id }) => id === actionId),
        `${queue}.${actionId} precisa existir no manifesto`,
      );
    }
  }
});
