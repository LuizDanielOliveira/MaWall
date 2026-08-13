import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, "..");
const artifactPath = resolve(
  root,
  "packages",
  "help-catalog",
  "artifacts",
  "help-coverage.json",
);
const { HELP_CATALOG, buildHelpCoverageArtifact, canonicalJson } =
  await import("../packages/help-catalog/dist/index.js");

const args = new Set(process.argv.slice(2));
const catalogCanonical = canonicalJson(HELP_CATALOG);
const catalogHash = `sha256:${createHash("sha256")
  .update(catalogCanonical)
  .digest("hex")}`;
const artifact = buildHelpCoverageArtifact(HELP_CATALOG, catalogHash);
const output = canonicalJson(artifact);

const uiContracts = [
  {
    path: "apps/web/src/components/ui/Drawer.tsx",
    required: [
      "useDialogLifecycle",
      "createPortal",
      'role="dialog"',
      'aria-modal="true"',
    ],
  },
  {
    path: "apps/web/src/components/help/HelpDrawer.tsx",
    required: ['type="search"', 'aria-live="polite"', "HelpArticle"],
    forbidden: ["dangerouslySetInnerHTML"],
  },
  {
    path: "apps/web/src/components/help/HelpCenter.tsx",
    required: [
      'aria-labelledby="help-center-title"',
      "HelpArticle",
      "searchHelp",
      "useEffectiveFeatureFlags",
      'isEnabled("HELP_CENTER_ENABLED")',
    ],
    forbidden: [
      "dangerouslySetInnerHTML",
      "localStorage",
      "isHelpCenterEnabled",
    ],
  },
  {
    path: "apps/web/src/components/help/help-feature.ts",
    required: ["HELP_CENTER_FLAG", "enabledHelpFlags"],
    forbidden: [
      "localStorage",
      "mawall.features.help-center.enabled",
      "isHelpCenterEnabled",
    ],
  },
  {
    path: "apps/web/src/components/help/StandaloneHelpEntry.tsx",
    required: [
      "useEffectiveFeatureFlags",
      'isEnabled("HELP_CENTER_ENABLED")',
      'status === "ready"',
    ],
    forbidden: ["localStorage", "isHelpCenterEnabled"],
  },
  {
    path: "apps/web/src/lib/effective-feature-flags.js",
    required: [
      "AI_OPENAI_ENABLED",
      "AI_CONVERSATIONS_V2_ENABLED",
      "AI_CONTEXTUAL_DRAWER_ENABLED",
      "INTEGRATION_HUB_V2_ENABLED",
      "HELP_CENTER_ENABLED",
      "source[key] === true",
      "effectiveFeatureFlagsQueryKey",
    ],
    forbidden: ["localStorage", "sessionStorage"],
  },
  {
    path: "apps/web/src/app/feature-flags-context.tsx",
    required: [
      "api.effectiveFeatureFlags",
      "effectiveFeatureFlagsQueryKey",
      "enabled: authenticated",
      "staleTime: Infinity",
      "refetchOnReconnect: false",
      "resolveEffectiveFeatureFlagsState",
      'status === "ready"',
    ],
    forbidden: ["localStorage", "sessionStorage"],
  },
  {
    path: "apps/web/src/app/providers.tsx",
    required: ["EffectiveFeatureFlagsProvider", "<AuthProvider>"],
  },
  {
    path: "apps/web/src/app/App.tsx",
    required: [
      "useEffectiveFeatureFlags",
      'path === "/app/help"',
      "sectionRequiresCapability(dashboardRoute.section)",
      'effectiveFeatureFlags.status === "pending"',
    ],
  },
  {
    path: "apps/web/src/auth/LoginPage.tsx",
    forbidden: ["StandaloneHelpEntry", "auth-help-entry"],
  },
  {
    path: "apps/web/src/auth/SetPasswordPage.tsx",
    forbidden: ["StandaloneHelpEntry", "auth-help-entry"],
  },
  {
    path: "apps/web/src/components/layout/AppShell.tsx",
    required: ["onOpenHelp", "helpOpen", "HelpButton"],
  },
  {
    path: "apps/web/src/pages/OperationalDashboard.tsx",
    required: [
      'case "help"',
      "HelpDrawer",
      "enabledHelpFlags",
      "useEffectiveFeatureFlags",
    ],
    forbidden: ["isHelpCenterEnabled", "mawall.features.help-center.enabled"],
  },
];
const uiProblems = [];
for (const contract of uiContracts) {
  const source = await readFile(resolve(root, contract.path), "utf8");
  for (const marker of contract.required ?? []) {
    if (!source.includes(marker))
      uiProblems.push(`${contract.path}:missing:${marker}`);
  }
  for (const marker of contract.forbidden ?? []) {
    if (source.includes(marker))
      uiProblems.push(`${contract.path}:forbidden:${marker}`);
  }
}

if (args.has("--print")) process.stdout.write(output);

if (args.has("--write")) {
  await writeFile(artifactPath, output, "utf8");
  process.stdout.write(`help catalog artifact updated: ${artifactPath}\n`);
} else if (!args.has("--print")) {
  let current = "";
  try {
    current = await readFile(artifactPath, "utf8");
  } catch {
    // Reported below as stale/missing.
  }
  if (current.replaceAll("\r\n", "\n") !== output) {
    process.stderr.write(
      `help catalog artifact is missing or stale: ${artifactPath}\n` +
        "Run node scripts/check-help-catalog.mjs --write and review the diff.\n",
    );
    process.exitCode = 1;
  }
}

if (artifact.status === "INVALID") {
  process.stderr.write(`${output}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `help catalog: routes=${artifact.coverage.routes}% surfaces=${artifact.coverage.surfaces}% actions=${artifact.coverage.actions}% reviewed=${artifact.coverage.reviewedContent}% status=${artifact.status}\n`,
  );
}

if (uiProblems.length > 0) {
  process.stderr.write(`help UI contract failed:\n${uiProblems.join("\n")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `help UI contract: ${uiContracts.length} files passed\n`,
  );
}

if (args.has("--require-reviewed") && artifact.status !== "READY") {
  process.stderr.write(
    `help catalog is not release-ready; blockers=${artifact.blockers.join(",")}\n`,
  );
  process.exitCode = 1;
}
