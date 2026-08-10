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
  assert.ok(artifact.blockers.includes("HELP_CONTENT_OWNER_AND_REVIEW_REQUIRED"));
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
  const withdrawal = getHelpAction("cash.withdraw")?.action;
  assert.ok(withdrawal);
  assert.equal(
    canAccessHelpAction(withdrawal, { permissions: ["cash_register.view"] }),
    false,
  );
  assert.equal(
    canAccessHelpAction(withdrawal, {
      permissions: ["cash_register.view", "cash_register.withdraw"],
    }),
    true,
  );

  const allowed = searchHelp("sangria", {
    locale: "pt-BR",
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
      context: {
        audience: "authenticated",
        permissions: ["cash_register.view", "cash_register.withdraw"],
        flags: [HELP_CENTER_FLAG],
      },
    }).map((hit) => [hit.page.pageId, hit.surface?.surfaceId, hit.action?.actionId]),
    allowed.map((hit) => [hit.page.pageId, hit.surface?.surfaceId, hit.action?.actionId]),
  );

  const denied = searchHelp("sangria", {
    locale: "pt-BR",
    context: {
      audience: "authenticated",
      permissions: ["cash_register.view"],
      flags: [HELP_CENTER_FLAG],
    },
  });
  assert.equal(denied.some((hit) => hit.action?.actionId === "cash.withdraw"), false);
});

test("route matching handles dynamic segments and keeps the help flag explicit", () => {
  assert.equal(matchHelpPage("/waiter/tables/table-01/order")?.pageId, "waiter.order");
  assert.equal(
    matchHelpPage("/app/integrations/ifood/health?source=help")?.pageId,
    "dashboard.integrations",
  );

  const defaultResults = searchHelp("Central de Ajuda", {
    locale: "pt-BR",
    context: { audience: "authenticated", permissions: [] },
  });
  assert.equal(defaultResults.some((hit) => hit.page.pageId === "dashboard.help"), false);
  const enabledResults = searchHelp("Central de Ajuda", {
    locale: "pt-BR",
    context: {
      audience: "authenticated",
      permissions: [],
      flags: [HELP_CENTER_FLAG],
    },
  });
  assert.equal(enabledResults.some((hit) => hit.page.pageId === "dashboard.help"), true);
});
