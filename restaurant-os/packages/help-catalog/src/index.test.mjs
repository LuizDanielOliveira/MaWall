import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const {
  HELP_ACTION_INVENTORY,
  HELP_CATALOG,
  HELP_CENTER_FLAG,
  buildHelpCoverageArtifact,
  canAccessHelpAction,
  canAccessHelpPage,
  canonicalJson,
  getHelpAction,
  matchHelpPage,
  searchHelp,
  validateHelpCatalog,
} = await import("../dist/index.js");

function catalogHash() {
  return `sha256:${createHash("sha256").update(canonicalJson(HELP_CATALOG)).digest("hex")}`;
}

function catalogWithReviewedPage(pageId) {
  return {
    ...HELP_CATALOG,
    pages: HELP_CATALOG.pages.map((page) =>
      page.pageId === pageId
        ? {
            ...page,
            contentStatus: "REVIEWED",
            owner: "TEST_CONTENT_OWNER",
            reviewedAt: "2026-08-13T00:00:00.000Z",
            procedures: page.procedures.map((procedure) => ({
              ...procedure,
              contentStatus: "REVIEWED",
            })),
            surfaces: page.surfaces.map((surface) => ({
              ...surface,
              actions: surface.actions.map((action) => ({
                ...action,
                contentStatus: "REVIEWED",
              })),
            })),
          }
        : page,
    ),
  };
}

test("the canonical catalog is structurally valid and contains no arbitrary HTML", () => {
  assert.deepEqual(validateHelpCatalog(HELP_CATALOG), []);
  assert.equal(canonicalJson(HELP_CATALOG).includes("<script"), false);
});

test('marketing help matches permission conjunction and keeps its two procedures unreviewed', () => {
  const page=matchHelpPage('/app/marketing');
  assert.equal(page.title['pt-BR'],'Divulgação');
  assert.equal(page.permissionMode,'all');
  assert.deepEqual(page.requiredPermissions,['branch.manage','product.view']);
  assert.deepEqual(page.procedures.map(row=>row.procedureId),['marketing.prepare-and-download','marketing.import-review-activate']);
  assert.ok(page.procedures.every(row=>row.contentStatus==='STRUCTURAL_ONLY'));
  assert.equal(page.contentStatus,'STRUCTURAL_ONLY');assert.equal(page.reviewedAt,null);
  const reviewed=catalogWithReviewedPage('dashboard.marketing');const reviewedPage=matchHelpPage('/app/marketing',reviewed);
  assert.equal(canAccessHelpPage(reviewedPage,{audience:'authenticated',permissions:['branch.manage']}),false);
  assert.equal(canAccessHelpPage(reviewedPage,{audience:'authenticated',permissions:['branch.manage','product.view']}),true);
  const action=getHelpAction('marketing.import-menu',reviewed).action;
  assert.equal(canAccessHelpAction(action,{permissions:['branch.manage','product.view']}),false);
  assert.equal(canAccessHelpAction(action,{permissions:['branch.manage','product.view','product.manage']}),true);
  assert.match(page.procedures[1].outcome['pt-BR'],/ativação explícita/);
  assert.match(page.procedures[0].outcome['en-US'],/do not prove payment/);
});

test("the coverage artifact distinguishes structural coverage from human review", () => {
  const artifact = buildHelpCoverageArtifact(HELP_CATALOG, catalogHash());
  assert.equal(artifact.status, "STRUCTURALLY_COMPLETE_CONTENT_BLOCKED");
  assert.deepEqual(artifact.coverage, {
    routes: 100,
    surfaces: 100,
    actions: 100,
    reviewedContent: 0,
  });
  assert.deepEqual(artifact.missing, {
    routePatterns: [],
    surfaceIds: [],
    actionIds: [],
  });
  assert.ok(
    artifact.blockers.includes("HELP_CONTENT_OWNER_AND_REVIEW_REQUIRED"),
  );
});

test("every audited action id resolves to one typed page and surface", () => {
  for (const actionId of HELP_ACTION_INVENTORY) {
    const match = getHelpAction(actionId);
    assert.ok(match, actionId);
    assert.equal(match.action.actionId, actionId);
    assert.equal(match.action.surfaceId, match.surface.surfaceId);
  }
});

test("the stable waiter payment help ID now requires authority to send the bill to cashier", () => {
  const match = getHelpAction("waiter.register-payment");
  assert.equal(match.page.pageId, "waiter.checkout");
  assert.equal(match.action.label["pt-BR"], "Encerrar consumo e enviar ao caixa");
  assert.equal(match.action.label["en-US"], "Request bill");
  const action = { ...match.action, contentStatus: "REVIEWED" };
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.view"] }), false);
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.request_payment"] }), false);
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.view", "bill.payment.register", "bill.close"] }), false);
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.view", "bill.request_payment"] }), true);
  assert.deepEqual(getHelpAction("waiter.request-bill").action.requiredPermissions, ["bill.view", "bill.request_payment"]);
});

test("bill readers keep waiter help and balance guidance without permission to request or collect payment", () => {
  const catalog = catalogWithReviewedPage("waiter.checkout");
  const page = matchHelpPage("/waiter/tables/table-01/checkout", catalog);
  const context = { audience: "waiter", permissions: ["bill.view"] };
  assert.equal(page.pageId, "waiter.checkout");
  assert.equal(page.title["pt-BR"], "Conta para o caixa");
  assert.equal(canAccessHelpPage(page, context), true);
  assert.deepEqual(page.procedures.find((row) => row.procedureId === "waiter.follow-bill").requiredPermissions, ["bill.view"]);
  assert.equal(canAccessHelpAction(getHelpAction("waiter.view-bill", catalog).action, context), true);
  for (const [locale, query] of [["pt-BR", "Acompanhar conta"], ["en-US", "View bill status"]]) {
    const hits = searchHelp(query, { locale, context, catalog });
    assert.ok(hits.some((hit) => hit.action?.actionId === "waiter.view-bill"));
    assert.equal(hits.some((hit) => hit.action?.actionId === "waiter.register-payment"), false);
  }
});

test("waiter procedures describe confirmed handoff and cashier completion, while financial guidance stays in cashier pages", () => {
  const page = matchHelpPage("/waiter/tables/table-01/checkout");
  assert.deepEqual(page.procedures.map((row) => row.procedureId), ["waiter.follow-bill", "waiter.send-bill-to-cashier", "waiter.declare-receipt"]);
  assert.deepEqual(page.procedures[1].requiredPermissions, ["bill.view", "bill.request_payment"]);
  for (const waiterPage of HELP_CATALOG.pages.filter((row) => row.audiences.includes("waiter"))) {
    assert.equal(waiterPage.procedures.some((row) => row.procedureId === "floor.charge-and-close"), false);
    for (const locale of ["pt-BR", "en-US"]) {
      assert.equal(waiterPage.surfaces.some((surface) => surface.actions.some((action) => /^(Registrar pagamento|Register payment)$/i.test(action.label[locale]))), false);
      assert.equal(waiterPage.procedures.some((procedure) => procedure.steps.some((step) => /^(Registre cada pagamento|Record each payment)/i.test(step.action[locale]))), false);
    }
  }
  const cashier = matchHelpPage("/app/billing").procedures.find((row) => row.procedureId === "floor.charge-and-close");
  assert.deepEqual(cashier.requiredPermissions, ["bill.view", "bill.payment.register", "bill.close"]);
  const release = getHelpAction("waiter.release-table");
  assert.equal(release.page.pageId, "waiter.table-detail");
  assert.deepEqual(release.action.requiredPermissions, ["bill.view", "table.session.close"]);
});

test("receipt declaration and cashier review keep separate authority and financial meaning", () => {
  const declaration = getHelpAction("waiter.declare-receipt");
  assert.equal(declaration.action.label["pt-BR"], "Informar recebimento");
  assert.equal(declaration.action.label["en-US"], "Declare receipt");
  const action = { ...declaration.action, contentStatus: "REVIEWED" };
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.view"] }), false);
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.view", "bill.request_payment"] }), true);
  assert.equal(canAccessHelpAction(action, { permissions: ["bill.view", "bill.payment.register"] }), false);
  const procedure = declaration.page.procedures.find((row) => row.procedureId === "waiter.declare-receipt");
  assert.deepEqual(procedure.requiredPermissions, ["bill.view", "bill.request_payment"]);
  assert.match(procedure.outcome["pt-BR"], /pendente de conferência/);
  assert.match(procedure.outcome["en-US"], /Only cashier confirmation/);
  assert.match(JSON.stringify(procedure.steps), /não quita a conta nem libera a mesa/);
  assert.match(JSON.stringify(procedure.troubleshooting), /sem cobrar o cliente novamente/);
  for (const id of ["billing.confirm-receipt", "billing.reject-receipt"]) {
    const review = getHelpAction(id);
    assert.equal(review.page.pageId, "dashboard.billing");
    assert.deepEqual(review.action.requiredPermissions, ["bill.view", "bill.payment.register"]);
    const reviewed = { ...review.action, contentStatus: "REVIEWED" };
    assert.equal(canAccessHelpAction(reviewed, { permissions: ["bill.view", "bill.request_payment"] }), false);
    assert.equal(canAccessHelpAction(reviewed, { permissions: ["bill.view", "bill.payment.register"] }), true);
  }
  const review = matchHelpPage("/app/billing").procedures.find((row) => row.procedureId === "billing.review-receipt");
  assert.match(JSON.stringify(review.steps), /rejeição não registra pagamento/);
  assert.match(JSON.stringify(review.troubleshooting), /Não registre um pagamento manual/);
});

test("Orders and the Everything screen teach the New order modal; the floor table panel promises no local queue", () => {
  // Pedidos e a Tela de Tudo abrem o mesmo "Novo pedido": nenhuma das duas
  // ensina o painel da mesa, cujo "nao lance de novo" contradiz o modal.
  for (const path of ["/app/orders", "/app/tudo"]) {
    const ids = matchHelpPage(path).procedures.map((row) => row.procedureId);
    assert.ok(ids.includes("orders.new-order"), `${path} ensina o Novo pedido`);
    assert.equal(ids.includes("floor.send-order"), false, `${path} nao ensina o painel da mesa`);
  }
  const newOrder = matchHelpPage("/app/tudo").procedures.find((row) => row.procedureId === "orders.new-order");
  assert.match(newOrder.steps[0].action["pt-BR"], /Em Pedidos ou na Tela de Tudo/);
  assert.match(JSON.stringify(newOrder.troubleshooting), /Tentar de novo/);
  // O painel da mesa do Salao nao tem fila local (so o app do garcom e o KDS
  // tem): a ajuda dele nao promete envio sozinho quando a rede volta.
  const sendOrder = matchHelpPage("/app/floor").procedures.find((row) => row.procedureId === "floor.send-order");
  for (const locale of ["pt-BR", "en-US"]) {
    const answers = sendOrder.troubleshooting.map((row) => row.resolution[locale]).join(" ");
    assert.doesNotMatch(answers, /fila local|enviado sozinho|local queue|sent by itself/i);
  }
  assert.match(JSON.stringify(sendOrder.troubleshooting), /Repetir/);
});

test("search is deterministic, accent-insensitive and permission-aware", () => {
  const aiCatalog = catalogWithReviewedPage("dashboard.ai");
  const aiPage = aiCatalog.pages.find((page) => page.pageId === "dashboard.ai");
  assert.ok(aiPage);
  for (const locale of ["pt-BR", "en-US"]) {
    assert.equal(aiPage.title[locale], "ALI");
    for (const query of ["ALI", "Sinapse"]) {
      const results = searchHelp(query, {
        locale,
        catalog: aiCatalog,
        context: {
          audience: "authenticated",
          permissions: aiCatalog.permissions,
          flags: aiPage.requiredFlags,
        },
      });
      assert.equal(results[0]?.page.pageId, "dashboard.ai");
      assert.equal(results[0]?.page.title[locale], "ALI");
    }
  }

  const withdrawalMatch = getHelpAction("cash.withdraw");
  assert.ok(withdrawalMatch);
  const withdrawal = withdrawalMatch.action;
  const reviewedWithdrawal = { ...withdrawal, contentStatus: "REVIEWED" };
  const reviewedCatalog = catalogWithReviewedPage(withdrawalMatch.page.pageId);
  assert.equal(
    canAccessHelpAction(reviewedWithdrawal, {
      permissions: ["cash_register.view"],
    }),
    false,
  );
  assert.equal(
    canAccessHelpAction(reviewedWithdrawal, {
      permissions: ["cash_register.view", "cash_register.withdraw"],
    }),
    true,
  );
  assert.equal(
    canAccessHelpAction(withdrawal, {
      permissions: ["cash_register.view", "cash_register.withdraw"],
    }),
    false,
  );

  const allowed = searchHelp("sangria", {
    locale: "pt-BR",
    catalog: reviewedCatalog,
    context: {
      audience: "authenticated",
      permissions: ["cash_register.view", "cash_register.withdraw"],
      flags: [HELP_CENTER_FLAG],
    },
  });
  assert.equal(allowed[0]?.action?.actionId, "cash.withdraw");
  assert.deepEqual(
    searchHelp("sangria", {
      locale: "pt-BR",
      catalog: reviewedCatalog,
      context: {
        audience: "authenticated",
        permissions: ["cash_register.view", "cash_register.withdraw"],
        flags: [HELP_CENTER_FLAG],
      },
    }).map((hit) => [
      hit.page.pageId,
      hit.surface?.surfaceId,
      hit.action?.actionId,
    ]),
    allowed.map((hit) => [
      hit.page.pageId,
      hit.surface?.surfaceId,
      hit.action?.actionId,
    ]),
  );

  const denied = searchHelp("sangria", {
    locale: "pt-BR",
    catalog: reviewedCatalog,
    context: {
      audience: "authenticated",
      permissions: ["cash_register.view"],
      flags: [HELP_CENTER_FLAG],
    },
  });
  assert.equal(
    denied.some((hit) => hit.action?.actionId === "cash.withdraw"),
    false,
  );
});

test("STRUCTURAL_ONLY catalog content stays hidden even with flag and permissions", () => {
  const results = searchHelp("", {
    locale: "pt-BR",
    limit: 100,
    context: {
      audience: "authenticated",
      permissions: HELP_CATALOG.permissions,
      flags: [HELP_CENTER_FLAG],
    },
  });

  assert.deepEqual(results, []);
});

test("route matching handles dynamic segments and keeps the help flag explicit", () => {
  assert.equal(
    matchHelpPage("/waiter/tables/table-01/order")?.pageId,
    "waiter.order",
  );
  assert.equal(
    matchHelpPage("/app/integrations/ifood/health?source=help")?.pageId,
    "dashboard.integrations",
  );

  const defaultResults = searchHelp("Central de Ajuda", {
    locale: "pt-BR",
    context: { audience: "authenticated", permissions: [] },
  });
  assert.equal(
    defaultResults.some((hit) => hit.page.pageId === "dashboard.help"),
    false,
  );
  const enabledResults = searchHelp("Central de Ajuda", {
    locale: "pt-BR",
    context: {
      audience: "authenticated",
      permissions: [],
      flags: [HELP_CENTER_FLAG],
    },
  });
  assert.equal(
    enabledResults.some((hit) => hit.page.pageId === "dashboard.help"),
    false,
  );
  const reviewedResults = searchHelp("Central de Ajuda", {
    locale: "pt-BR",
    catalog: catalogWithReviewedPage("dashboard.help"),
    context: {
      audience: "authenticated",
      permissions: [],
      flags: [HELP_CENTER_FLAG],
    },
  });
  assert.equal(
    reviewedResults.some((hit) => hit.page.pageId === "dashboard.help"),
    true,
  );
});
