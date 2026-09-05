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
const {
  DASHBOARD_SECTIONS,
  HELP_CATALOG,
  INTEGRATION_TABS,
  ONBOARDING_SURFACES,
  REPORT_IDS,
  buildHelpCoverageArtifact,
  canonicalJson,
} = await import("../packages/help-catalog/dist/index.js");

/*
 * Deriva de inventario: o catalogo declara as telas que a ajuda cobre, e o
 * painel declara as telas que existem. Enquanto ninguem comparava as duas
 * listas, o relatorio `gateway` e a aba `finance` das integracoes nasceram no
 * painel sem nenhuma pagina de ajuda — e o catalogo continuou dizendo 100% de
 * cobertura de rotas. A ancora de release estava 473 commits atras, entao nem
 * a data denunciava. Aqui a comparacao vira gate: a fonte da verdade e o
 * modulo de rotas do painel, e qualquer tela nova sem entrada no catalogo
 * reprova.
 */
const {
  DASHBOARD_INTEGRATION_TABS,
  DASHBOARD_REPORT_IDS,
  DASHBOARD_SECTION_IDS,
} = await import("../apps/web/src/lib/dashboard-route.js");
// A lista de passos do onboarding mora num modulo sem dependencia
// (`onboarding-steps.ts`) justamente para o portao le-la: o Node 22 le
// TypeScript sem tipos em runtime (type stripping), e o arquivo so tem uma
// constante `as const`. As nove superficies de onboarding batiam com o
// catalogo so porque alguem comparava a mao.
const { STANDARD_ONBOARDING_STEPS } = await import(
  "../services/api/src/onboarding/onboarding-steps.ts"
);
const ONBOARDING_STEP_KEYS = STANDARD_ONBOARDING_STEPS.map((step) => step.key);

const inventoryDrift = [];
for (const [label, catalogList, panelList] of [
  ["DASHBOARD_SECTIONS", DASHBOARD_SECTIONS, DASHBOARD_SECTION_IDS],
  ["REPORT_IDS", REPORT_IDS, DASHBOARD_REPORT_IDS],
  ["INTEGRATION_TABS", INTEGRATION_TABS, DASHBOARD_INTEGRATION_TABS],
  ["ONBOARDING_SURFACES", ONBOARDING_SURFACES, ONBOARDING_STEP_KEYS],
]) {
  for (const id of panelList) {
    if (!catalogList.includes(id))
      inventoryDrift.push(`${label}:no_painel_sem_ajuda:${id}`);
  }
  for (const id of catalogList) {
    if (!panelList.includes(id))
      inventoryDrift.push(`${label}:na_ajuda_sem_tela:${id}`);
  }
}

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
      "staleTime: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS",
      "refetchInterval: EFFECTIVE_FEATURE_FLAGS_FRESHNESS_MS",
      'refetchOnReconnect: "always"',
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

if (inventoryDrift.length > 0) {
  process.stderr.write(
    `help inventory drift (painel x catalogo):\n${inventoryDrift.join("\n")}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    "help inventory: secoes, relatorios, abas de integracao e passos de onboarding conferem com o painel\n",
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
