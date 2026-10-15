import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

const {
  HELP_ACTION_INVENTORY,
  HELP_CATALOG,
  HELP_CENTER_FLAG,
  buildHelpCoverageArtifact,
  canAccessHelpAction,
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
