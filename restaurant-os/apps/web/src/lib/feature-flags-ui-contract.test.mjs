import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function source(path) {
  return readFile(resolve(srcRoot, path), "utf8");
}

test("effective flags provider is authenticated, identity-scoped and fail-closed", async () => {
  const provider = await source("app/feature-flags-context.tsx");

  for (const marker of [
    "api.effectiveFeatureFlags",
    "effectiveFeatureFlagsQueryKey",
    "tenantId: user.tenantId",
    "branchId: user.branchId",
    "userId: user.id",
    "enabled: authenticated",
    "staleTime: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS",
    "refetchInterval: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS",
    'refetchOnWindowFocus: "always"',
    'refetchOnReconnect: "always"',
    "resolveEffectiveFeatureFlagsState",
    'status === "ready"',
  ]) {
    assert.ok(
      provider.includes(marker),
      `missing provider contract: ${marker}`,
    );
  }
  assert.doesNotMatch(provider, /localStorage|sessionStorage/);
  assert.doesNotMatch(provider, /staleTime:\s*Infinity/);
});

test("Help surfaces no longer own a browser-local release switch", async () => {
  const paths = [
    "components/help/help-feature.ts",
    "components/help/StandaloneHelpEntry.tsx",
    "components/help/HelpCenter.tsx",
    "components/help/index.ts",
  ];

  for (const path of paths) {
    const value = await source(path);
    assert.doesNotMatch(
      value,
      /mawall\.features\.help-center\.enabled|localStorage|isHelpCenterEnabled/,
      path,
    );
  }
});

test("pre-authentication pages expose no Help entry point", async () => {
  for (const path of ["auth/LoginPage.tsx", "auth/SetPasswordPage.tsx"]) {
    const value = await source(path);
    assert.doesNotMatch(value, /StandaloneHelpEntry|auth-help-entry/, path);
  }
});

test("flag-routed Help and Integration surfaces wait for the server decision", async () => {
  const app = await source("app/App.tsx");
  const pendingGuard = app.indexOf(
    "sectionRequiresCapability(dashboardRoute.section)",
  );
  // The draft also checks access; identify authorization of the routed section.
  const authorizationGuard = app.search(
    /sectionAccessDecision\(\s*dashboardRoute\.section,\s*sectionAccessContext,?\s*\)/,
  );
  const dashboardMount = app.indexOf("loader={loadOperationalDashboard}");

  assert.ok(pendingGuard >= 0, "missing manifest capability pending guard");
  assert.ok(app.includes('effectiveFeatureFlags.status === "pending"'));
  assert.ok(
    pendingGuard < authorizationGuard && authorizationGuard < dashboardMount,
    "capability and authorization guards must run before the dashboard router mounts",
  );
});

test("mobile Help opens directly only for a ready server-authoritative flag", async () => {
  const app = await source("app/App.tsx");
  const pendingGuard = app.indexOf(
    "sectionRequiresCapability(dashboardRoute.section)",
  );
  // The draft also checks access; identify authorization of the routed section.
  const authorizationGuard = app.search(
    /sectionAccessDecision\(\s*dashboardRoute\.section,\s*sectionAccessContext,?\s*\)/,
  );
  const readyGuard = app.indexOf('effectiveFeatureFlags.status === "ready"');
  const flagGuard = app.indexOf(
    'effectiveFeatureFlags.isEnabled("HELP_CENTER_ENABLED")',
  );
  const directBranch = app.indexOf(
    "if (mobileHelpConsultation && helpEnabled)",
  );
  const viewportGate = app.indexOf("if (!access.allowed)");
  const dashboardMount = app.indexOf("loader={loadOperationalDashboard}");

  assert.ok(pendingGuard >= 0 && pendingGuard < authorizationGuard);
  assert.ok(authorizationGuard >= 0 && authorizationGuard < readyGuard);
  assert.ok(readyGuard >= 0 && readyGuard < directBranch);
  assert.ok(flagGuard >= 0 && flagGuard < directBranch);
  assert.ok(directBranch >= 0 && directBranch < viewportGate);
  assert.ok(viewportGate < dashboardMount);

  const mobileHelpBlock = app.slice(directBranch, viewportGate);
  assert.match(
    mobileHelpBlock,
    /<HelpCenter[\s\S]*permissions=\{sectionPermissionSnapshot\([\s\S]*"help"[\s\S]*sectionAccessContext[\s\S]*headingLevel="h1"/,
  );
  assert.doesNotMatch(
    mobileHelpBlock,
    /OperationalDashboard/,
    "mobile Help must not expose an operational fallback while flags are closed",
  );
});

test("the feature flag provider is nested inside authenticated query scope", async () => {
  const providers = await source("app/providers.tsx");
  const authOpen = providers.indexOf("<AuthProvider>");
  const flagsOpen = providers.indexOf("<EffectiveFeatureFlagsProvider>");
  const flagsClose = providers.indexOf("</EffectiveFeatureFlagsProvider>");
  const authClose = providers.indexOf("</AuthProvider>");

  assert.ok(authOpen >= 0 && flagsOpen > authOpen);
  assert.ok(flagsClose > flagsOpen && authClose > flagsClose);
});
