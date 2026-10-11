#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  candidateIdentityProblems,
  parseExpectedToolchain,
  parseGitStatus,
  sanitizeEvidenceText,
  strictVersionIdentityProblems,
  toolchainProblems,
  worktreeProblems,
  writeJsonAtomic,
} from "./lib/release-candidate.mjs";
import {
  CommandFailure,
  MigrationPolicyFailure,
  candidateMigrationFiles,
  createGitRunner,
  pnpmInvocation,
  pnpmVersion,
  runCaptured,
  verifyCandidateMigrationPolicy,
  verifyVersionedCandidateManifest,
} from "./lib/release-runner.mjs";
import {
  createHermeticViteBuildEnvironment,
  validateHermeticViteArtifacts,
} from "./lib/hermetic-vite-build.mjs";
import { createHermeticPrismaGenerateEnvironment } from "./lib/hermetic-prisma-generate.mjs";
import { REL00_REQUIRED_PHASES } from "./lib/release-rehearsal.mjs";
import { summarizeScopeContext } from "./lib/release-scope.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");
const git = createGitRunner({ cwd: repositoryRoot });
const frontendArtifacts = Object.freeze([
  {
    id: "admin",
    service: "restaurant-os-web",
    manifest: "apps/web/dist/version.json",
  },
  {
    id: "storefront",
    service: "restaurant-os-menu",
    manifest: "apps/menu/dist/version.json",
  },
]);

const candidateSha = flagValue("--candidate-sha");
const candidateBranch = flagValue("--candidate-branch");

if (!/^[0-9a-f]{40}$/u.test(String(candidateSha ?? ""))) {
  console.error(
    "[release:verify] ERRO: informe --candidate-sha=<SHA completo de 40 hex>. " +
      "Sem identidade valida nao existe diretorio de evidencia confiavel.",
  );
  process.exit(2);
}
if (!String(candidateBranch ?? "").trim()) {
  console.error(
    "[release:verify] ERRO: informe --candidate-branch=<branch exata>.",
  );
  process.exit(2);
}

const evidencePath = resolve(
  projectRoot,
  "artifacts",
  "release",
  candidateSha,
  "evidence.json",
);
const evidence = {
  schemaVersion: 2,
  releaseId: null,
  gate: "REL-00-candidate-verification",
  candidate: {
    sha: candidateSha,
    branch: candidateBranch,
    migrationPolicyBaseSha: null,
    schema: null,
    railwayInventory: null,
  },
  validationScope: "LOCAL_CANDIDATE_VERIFICATION",
  promotion: null,
  startedAt: new Date().toISOString(),
  finishedAt: null,
  result: "RUNNING",
  programTruthDigest: null,
  runtimePrerequisites: null,
  failedPhase: null,
  runner: {
    node: process.versions.node,
    pnpm: null,
    platform: process.platform,
    arch: process.arch,
  },
  worktreeAllowlist: ["restaurant-os/.claude/settings.local.json"],
  manifest: "docs/releases/rel-00-beta-candidate.json",
  phases: [],
  coverage: {
    included: [
      "candidate branch/SHA binding",
      "exact Node/pnpm",
      "clean worktree with one explicit local allowlist entry",
      "versioned beta/rollback snapshot",
      "strict Prisma schema identity",
      "canonical backend release-capability keys",
      "frozen lockfile installation",
      "Program Truth gate",
      "tenant, integration-registration, recovery, deployment and operations contracts",
      "API lint, typecheck, build, unit, integration and end-to-end suites",
      "database-backed MONEY-01 coverage through the canonical integration suite",
      "JOB-01 process canaries with disposable PostgreSQL/Redis/Redpanda state",
      "fresh-account gate: a tenant provisioned from zero through the production route, then read and mutated over HTTP",
      "admin lint, typecheck and complete contract suite",
      "storefront typecheck and complete pure/DOM contract suite",
      "hermetic encrypted-backup and restore contracts",
      "synthetic storefront transaction contract",
      "external watchdog contract (default-inert, no cloud write)",
      "Prometheus, Alertmanager, dashboard and component configuration validation",
      "versioned Railway deployment contract",
      "backup, watchdog and synthetic production image builds",
      "candidate migration destructive-policy scan",
      "candidate-stamped admin/storefront builds",
      "admin Chromium/Firefox/journey gates and storefront Chromium gate",
      "strict non-null artifact identity",
      "existing fixture and frontend secret scans",
    ],
    deferred: [
      "deploy/promotion",
      "remaining Railway scope IDs/timestamp and operational rollback proof",
      "backup freshness and restore drill",
      "credentialed staging/production smoke",
      "full REL-01 release and rollback rehearsal",
    ],
    excluded: [
      "SITE-01 and site deployment, deferred by the owner to a separate effort",
    ],
  },
};
let phaseCursor = 0;

try {
  const actualSha = (await git(["rev-parse", "HEAD"])).trim();
  const actualBranch = (await git(["branch", "--show-current"])).trim();
  await phase("candidate-identity", async () => {
    assertNoProblems(
      candidateIdentityProblems({
        candidateSha,
        candidateBranch,
        actualSha,
        actualBranch,
      }),
    );
    return { sha: actualSha, branch: actualBranch };
  });

  const packageJson = JSON.parse(
    await readFile(resolve(projectRoot, "package.json"), "utf8"),
  );
  const expectedToolchain = parseExpectedToolchain(packageJson);
  await phase("exact-toolchain", async () => {
    const actualPnpm = await pnpmVersion({ cwd: projectRoot });
    evidence.runner.pnpm = actualPnpm;
    assertNoProblems(
      toolchainProblems({
        expected: expectedToolchain,
        actual: { node: process.versions.node, pnpm: actualPnpm },
      }),
    );
    return { expected: expectedToolchain, actual: evidence.runner };
  });

  await phase("clean-worktree", async () => {
    const raw = await git([
      "-c",
      "core.quotePath=false",
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
    ]);
    const entries = parseGitStatus(raw);
    assertNoProblems(worktreeProblems(entries));
    return {
      dirtyEntries: entries.length,
      allowlistedEntries: entries.map((entry) => ({
        status: entry.status,
        path: entry.paths[0],
      })),
    };
  });

  let candidateManifest;
  let migrationConvergence;
  await phase("versioned-candidate-manifest", async () => {
    // Validacao completa compartilhada com o release:preflight — snapshot
    // versionado no proprio SHA, ancestralidade, schema e chaves canonicas.
    const verified = await verifyVersionedCandidateManifest({
      candidateSha,
      candidateBranch,
      git,
      projectRoot,
    });
    candidateManifest = verified.candidateManifest;
    migrationConvergence = verified.migrationConvergence;
    const actualSchema = verified.actualSchema;
    evidence.releaseId = candidateManifest.releaseId;
    evidence.runtimePrerequisites = candidateManifest.runtimePrerequisites;
    evidence.candidate.migrationPolicyBaseSha =
      candidateManifest.migrationPolicy.baseSha;
    evidence.candidate.schema = actualSchema;
    evidence.candidate.railwayInventory = {
      state: verified.railwayInventory.state,
      repositoryHead: verified.railwayInventory.repositoryHead,
      sha256: candidateManifest.railwayInventoryBinding.sha256,
    };
    evidence.promotion = {
      decision: candidateManifest.promotion.decision,
      promotionEligible: candidateManifest.promotion.promotionEligible,
      blockerCodes: candidateManifest.promotion.blockerCodes,
    };
    return {
      releaseId: candidateManifest.releaseId,
      schema: actualSchema,
      betaFlags: Object.keys(candidateManifest.betaProfile).length,
      fullCapabilitySandbox: {
        status: verified.sandboxProfile.status,
        decision: verified.sandboxProfile.decision,
        blockingAdapters: verified.sandboxProfile.blockingAdapters,
      },
      railwayInventory: evidence.candidate.railwayInventory,
      promotion: evidence.promotion,
      rollbackTargets: Object.keys(candidateManifest.services).length,
      releaseScope: summarizeScopeContext(verified.scopeContext),
    };
  });

  // Rejeite migrations destrutivas antes de instalar, gerar clientes, criar
  // bancos descartaveis ou construir imagens do candidato.
  await phase("candidate-migration-policy", async () => {
    const files = await candidateMigrationFiles({
      baseSha: candidateManifest.migrationPolicy.baseSha,
      headSha: candidateSha,
      git,
    });
    return verifyCandidateMigrationPolicy(files, migrationConvergence);
  });

  await pnpmPhase("frozen-lockfile-install", ["install", "--frozen-lockfile"]);
  await pnpmPhase("money-core-build", [
    "--filter",
    "@restaurant-os/money-core",
    "build",
  ]);
  await pnpmPhase(
    "prisma-client-generate",
    ["--filter", "api", "db:generate"],
    {
      env: createHermeticPrismaGenerateEnvironment(process.env),
    },
  );

  await commandPhase("program-truth", process.execPath, [
    "scripts/check-program-truth.mjs",
  ]);
  await phase("program-truth-attestation", async () => {
    const files = [
      "docs/program/current-state.md",
      "docs/program/README.md",
      "docs/program/blockers.md",
    ];
    const hash = createHash("sha256");
    for (const path of files) {
      hash.update(path);
      hash.update("\0");
      hash.update(await readFile(resolve(projectRoot, path)));
      hash.update("\0");
    }
    evidence.programTruthDigest = `sha256:${hash.digest("hex")}`;
    return { digest: evidence.programTruthDigest, files };
  });
  await commandPhase("tenant-isolation-contract", process.execPath, [
    "scripts/check-tenant-isolation.mjs",
  ]);
  await commandPhase("tenant-query-scoping-contract", process.execPath, [
    "scripts/check-tenant-query-scoping.mjs",
  ]);
  await commandPhase("public-store-isolation-contract", process.execPath, [
    "scripts/check-public-store-isolation.mjs",
  ]);
  await commandPhase("integration-registration-contract", process.execPath, [
    "scripts/check-integration-specs-registered.mjs",
  ]);
  await commandPhase("operations-contract", process.execPath, [
    "scripts/check-operations-contract.mjs",
  ]);
  await commandPhase("recovery-coverage-contract", process.execPath, [
    "scripts/check-recovery-readiness.mjs",
    "--coverage-only",
  ]);
  await pnpmPhase("recovery-contract-tests", ["check:recovery-contract"]);
  await pnpmPhase("api-lint", ["--filter", "api", "lint"]);
  await pnpmPhase("api-typecheck", ["--filter", "api", "typecheck"]);
  await pnpmPhase("api-build", ["--filter", "api", "build"]);
  await pnpmPhase("api-unit", ["--filter", "api", "test:unit"]);
  await pnpmPhase("admin-lint", ["--filter", "@restaurant-os/web", "lint"]);
  await pnpmPhase("admin-typecheck", [
    "--filter",
    "@restaurant-os/web",
    "typecheck",
  ]);
  await pnpmPhase("admin-contract-tests", [
    "--filter",
    "@restaurant-os/web",
    "test",
  ]);
  await pnpmPhase("storefront-typecheck", [
    "--filter",
    "@restaurant-os/menu",
    "typecheck",
  ]);
  await pnpmPhase("storefront-contract-tests", [
    "--filter",
    "@restaurant-os/menu",
    "test",
  ]);
  // Estas suites criam bancos descartaveis. O runner exige TEST_DATABASE_URL
  // explicitamente e nunca usa DATABASE_URL como fallback; ausencia de infra e
  // NO_GO, nao skip silencioso.
  await pnpmPhase("api-postgres-integration", [
    "--filter",
    "api",
    "test:integration",
  ]);
  await pnpmPhase("api-postgres-e2e", ["--filter", "api", "test:e2e"]);
  await pnpmPhase("job01-process-canary", ["test:job01:canary"]);
  // A jornada da conta RECEM-PROVISIONADA. As demais suites rodam sobre o
  // tenant demo cheio de dados; esta cria um tenant do zero pelo caminho real
  // de producao e exercita as superficies principais pela rota HTTP.
  await pnpmPhase("fresh-account-gate", ["test:fresh-account:gate"]);
  // A lista precisa acompanhar `test:db-backup` do package.json. Ate 15/08/2026
  // ela ficara para tras: storage-budget e verify existiam e nenhum gate os
  // rodava, que e a mesma coisa que nao existirem.
  //
  // E ficou para tras DE NOVO. Em 29/08/2026 outras cinco suites de
  // `services/db-backup/test/` estavam na mesma situacao — entre elas
  // `ops-backup-001.test.mjs`, que e a prova da capability OPS-BACKUP-001, e
  // `restore-guards.test.mjs`, que guarda as travas do restore. Elas rodavam
  // por `pnpm gate:local` e por nenhum gate OBRIGATORIO, o que quer dizer que
  // um PR podia apagar a trava do restore e ficar verde. A lista abaixo passou
  // a ser a pasta INTEIRA (menos `integration/`, que exige Postgres, e os
  // `.mjs` que nao sao teste): custo medido de +1,06 s.
  await commandPhase("backup-contract", process.execPath, [
    "--test",
    "services/db-backup/test/alert-delivery.test.mjs",
    "services/db-backup/test/backup-restore.test.mjs",
    "services/db-backup/test/deployment-contract.test.mjs",
    "services/db-backup/test/drill-mode.test.mjs",
    "services/db-backup/test/failure-diagnostics.test.mjs",
    "services/db-backup/test/ops-backup-001.test.mjs",
    "services/db-backup/test/restore-evidence.test.mjs",
    "services/db-backup/test/restore-guards.test.mjs",
    "services/db-backup/test/storage-budget.test.mjs",
    "services/db-backup/test/verify.test.mjs",
    "services/db-backup/test/watchdog-config.test.mjs",
  ]);
  await commandPhase("synthetic-monitor-contract", process.execPath, [
    "--test",
    "services/synthetic-monitor/test/synthetic-monitor.test.mjs",
  ]);
  await commandPhase("external-watchdog-config", process.execPath, [
    "services/external-watchdog/scripts/check-config.mjs",
  ]);
  // Mesma historia do `backup-contract` acima, e com as duas provas que mais
  // doem de faltar: `alert-chain.test.mjs` (a corrente que leva um alerta real
  // ate o Discord — a capability OPS-ALERT) e `rel-sha-001-release-window.test.mjs`
  // (a janela de release do REL-SHA-001). As duas rodavam so por
  // `pnpm gate:local` ate 29/08/2026, ou seja: a prova de que o dono FICA
  // SABENDO quando algo quebra nao era exigida por nenhum gate obrigatorio.
  // Suites `.runtime.test.mjs` continuam fora — elas tem fase propria
  // (`external-watchdog-runtime`) porque precisam do runtime do Worker.
  // Custo medido da inclusao: +0,28 s.
  await commandPhase("external-watchdog-contract", process.execPath, [
    "--test",
    "services/external-watchdog/test/alert-chain.test.mjs",
    "services/external-watchdog/test/config.test.mjs",
    "services/external-watchdog/test/cron.test.mjs",
    "services/external-watchdog/test/delivery.test.mjs",
    "services/external-watchdog/test/false-alarms.test.mjs",
    "services/external-watchdog/test/heartbeat-authority-contract.test.mjs",
    "services/external-watchdog/test/ingest.test.mjs",
    "services/external-watchdog/test/message.test.mjs",
    "services/external-watchdog/test/metrics.test.mjs",
    "services/external-watchdog/test/ops-backup-001-r2.test.mjs",
    "services/external-watchdog/test/probes.test.mjs",
    "services/external-watchdog/test/readonly-r2-s3.test.mjs",
    "services/external-watchdog/test/rel-sha-001-release-window.test.mjs",
    "services/external-watchdog/test/scheduled.test.mjs",
  ]);
  await pnpmPhase("external-watchdog-runtime", [
    "--filter",
    "@restaurant-os/external-watchdog",
    "test:runtime",
  ]);
  await commandPhase("observability-drill-contract", process.execPath, [
    "--test",
    "scripts/tests/observability-drill.test.mjs",
  ]);
  await commandPhase("deploy-contract", process.execPath, [
    "scripts/check-deploy-contract.mjs",
  ]);
  await pnpmPhase("observability-config-validation", [
    "observability:validate",
  ]);
  await pnpmPhase("production-observability-contract", [
    "check:production-observability",
  ]);
  await commandPhase("build-backup-image", "docker", [
    "build",
    "--file",
    "deploy/railway/db-backup/Dockerfile",
    "--tag",
    `restaurant-os-db-backup:release-${candidateSha}`,
    ".",
  ]);
  await commandPhase("build-backup-watchdog-image", "docker", [
    "build",
    "--file",
    "deploy/railway/db-backup-watchdog/Dockerfile",
    "--tag",
    `restaurant-os-db-backup-watchdog:release-${candidateSha}`,
    ".",
  ]);
  await commandPhase("build-synthetic-monitor-image", "docker", [
    "build",
    "--file",
    "deploy/railway/synthetic-monitor/Dockerfile",
    "--tag",
    `restaurant-os-synthetic-monitor:release-${candidateSha}`,
    ".",
  ]);

  await commandPhase(
    "caddy-config-validation",
    process.execPath,
    ["scripts/lib/caddy-config-validation.mjs"],
    { phaseTool: { name: "caddy", version: "2.11.4" } },
  );

  const buildEnvironment = createHermeticViteBuildEnvironment({
    parentEnv: process.env,
    candidateSha,
  });
  await pnpmPhase("build-admin", ["--filter", "@restaurant-os/web", "build"], {
    env: buildEnvironment,
  });
  await pnpmPhase(
    "build-storefront",
    ["--filter", "@restaurant-os/menu", "build"],
    { env: buildEnvironment },
  );
  await commandPhase(
    "storefront-artifact-budget",
    process.execPath,
    ["--test", "apps/menu/performance-budget.test.mjs"],
    {
      env: { ...buildEnvironment, MENU_ARTIFACT_REQUIRED: "1" },
    },
  );
  const browserEnvironment = { ...buildEnvironment };
  for (const name of [
    "CHROME_BIN",
    "EDGE_BIN",
    "FIREFOX_BIN",
    "WEB_FIREFOX_SMOKE",
    "WEB_QUALITY_ENFORCE",
  ]) {
    if (process.env[name] !== undefined) {
      browserEnvironment[name] = process.env[name];
    }
  }
  await pnpmPhase("admin-browser-quality", ["check:web:quality"], {
    env: browserEnvironment,
  });
  await pnpmPhase("storefront-browser-quality", ["check:menu:browser"], {
    env: browserEnvironment,
  });

  await commandPhase("release-identity-format", process.execPath, [
    "scripts/check-release-identity.mjs",
  ]);
  await phase("release-identity-strict", async () => {
    const hermeticArtifacts = await validateHermeticViteArtifacts({
      projectRoot,
    });
    const inspected = [];
    for (const artifact of frontendArtifacts) {
      const manifest = JSON.parse(
        await readFile(resolve(projectRoot, artifact.manifest), "utf8"),
      );
      const problems = strictVersionIdentityProblems(manifest, {
        expectedService: artifact.service,
        expectedCommit: candidateSha,
      });
      if (problems.length > 0) {
        throw new Error(`${artifact.id}: ${problems.join("; ")}`);
      }
      inspected.push({
        id: artifact.id,
        service: artifact.service,
        commit: manifest.commit,
        configFingerprint: manifest.configFingerprint,
      });
    }
    return { artifacts: inspected, hermeticArtifacts };
  });

  await pnpmPhase("fixture-secret-scan", ["check:fixture-credentials"]);
  await pnpmPhase("frontend-secret-scan", ["check:web:secrets"]);

  if (phaseCursor !== REL00_REQUIRED_PHASES.length) {
    throw new Error(
      `catalogo REL-00 incompleto: executadas=${phaseCursor} requeridas=${REL00_REQUIRED_PHASES.length}`,
    );
  }

  evidence.result = "PASS";
  evidence.finishedAt = new Date().toISOString();
  await persistEvidence();
  console.log("");
  console.log(
    `[release:verify] LOCAL_PASS para ${candidateBranch}@${candidateSha}`,
  );
  console.log(
    `[release:verify] evidence: ${relative(projectRoot, evidencePath).replaceAll("\\", "/")}`,
  );
  console.log(
    `[release:verify] promotion=${evidence.promotion.decision}; blockers=${evidence.promotion.blockerCodes.length}; nenhum deploy foi executado.`,
  );
} catch (error) {
  evidence.result = "NO_GO";
  evidence.finishedAt = new Date().toISOString();
  if (!evidence.failedPhase) evidence.failedPhase = "bootstrap";
  await persistEvidence().catch((writeError) => {
    console.error(
      `[release:verify] ERRO ao persistir evidence atomico: ${sanitizeLogLine(message(writeError))}`,
    );
  });
  console.error("");
  console.error(
    `[release:verify] NO_GO em ${evidence.failedPhase}: ${sanitizeLogLine(message(error))}`,
  );
  console.error(
    `[release:verify] evidence: ${relative(projectRoot, evidencePath).replaceAll("\\", "/")}`,
  );
  process.exitCode = error instanceof CommandFailure ? error.exitCode : 1;
}

async function phase(name, action) {
  const expectedName = REL00_REQUIRED_PHASES[phaseCursor];
  if (name !== expectedName) {
    evidence.failedPhase = name;
    throw new Error(
      `fase REL-00 fora de ordem: esperada=${expectedName ?? "END"} recebida=${name}`,
    );
  }
  phaseCursor += 1;
  const record = {
    name,
    candidateSha,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "RUNNING",
    exitCode: null,
    tool: { name: "node", version: process.versions.node },
    artifactSha256: null,
    testSummary: emptyTestSummary(),
    logRef: null,
    failure: null,
  };
  evidence.phases.push(record);
  console.log(`[release:verify] ${name}...`);
  let phaseLog = "";
  let phaseSummary = null;
  try {
    const outcome = (await action()) ?? null;
    if (outcome?.__phaseEvidence === true) {
      phaseLog = outcome.log;
      record.tool = outcome.tool;
      record.testSummary = outcome.testSummary;
      phaseSummary = outcome.summary;
    } else {
      phaseSummary = outcome;
    }
    record.status = "PASS";
    record.exitCode = 0;
  } catch (error) {
    record.status = "FAIL";
    if (error instanceof MigrationPolicyFailure) record.summary = error.summary;
    record.exitCode = error instanceof CommandFailure ? error.exitCode : 1;
    record.failure = sanitizeLogLine(message(error));
    phaseLog =
      error instanceof CommandFailure && error.sanitizedLog
        ? error.sanitizedLog
        : record.failure;
    evidence.failedPhase = name;
    throw error;
  } finally {
    record.finishedAt = new Date().toISOString();
    if (!phaseLog) {
      phaseLog = JSON.stringify({
        name,
        status: record.status,
        summary: phaseSummary,
        failure: record.failure,
      });
    }
    const persistedLog = await persistPhaseLog(name, phaseLog);
    record.logRef = persistedLog.ref;
    record.artifactSha256 = persistedLog.sha256;
    await persistEvidence();
  }
}

async function commandPhase(name, command, args, options = {}) {
  return phase(name, async () => {
    const { phaseTool, ...runOptions } = options;
    const tool = phaseTool ?? (await commandToolIdentity(command));
    const result = await run(command, args, runOptions);
    const testSummary = summarizeTests(result.sanitizedLog);
    if (
      testSummary.status === "PASS" &&
      (testSummary.failed > 0 ||
        testSummary.skipped > 0 ||
        testSummary.total !==
          testSummary.passed + testSummary.failed + testSummary.skipped ||
        /\b[1-9]\d*\s+(?:failed|skipped|todo)\b/iu.test(result.sanitizedLog))
    ) {
      throw new CommandFailure(
        1,
        `${name} registrou fail/skip/todo ou contagem inconsistente`,
        result.sanitizedLog,
      );
    }
    return {
      __phaseEvidence: true,
      log: result.sanitizedLog,
      tool,
      testSummary,
      summary: { exitCode: result.exitCode },
    };
  });
}

async function pnpmPhase(name, args, options = {}) {
  const invocation = pnpmInvocation(args);
  return commandPhase(name, invocation.command, invocation.args, {
    ...options,
    phaseTool: {
      name: "pnpm",
      version: evidence.runner.pnpm ?? "unresolved",
    },
  });
}

function assertNoProblems(problems) {
  if (problems.length > 0) throw new Error(problems.join("; "));
}

function run(command, args, { env = process.env } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32" && command.endsWith(".cmd"),
    });
    const buffers = { stdout: "", stderr: "" };
    let sanitizedLog = "";
    const consume = (kind, chunk) => {
      buffers[kind] += chunk;
      const lines = buffers[kind].split(/\r?\n/u);
      buffers[kind] = lines.pop() ?? "";
      for (const line of lines) {
        const sanitized = sanitizeLogLine(line);
        const target = kind === "stdout" ? process.stdout : process.stderr;
        target.write(`${sanitized}\n`);
        sanitizedLog = appendBoundedLog(sanitizedLog, `${sanitized}\n`);
      }
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => consume("stdout", chunk));
    child.stderr.on("data", (chunk) => consume("stderr", chunk));
    child.once("error", (error) => rejectPromise(error));
    // `close` e nao `exit`: so depois de os pipes terminarem o log sanitizado
    // da fase esta completo (ver `runCaptured` em release-runner.mjs).
    child.once("close", (code) => {
      for (const kind of ["stdout", "stderr"]) {
        if (!buffers[kind]) continue;
        const sanitized = sanitizeLogLine(buffers[kind]);
        const target = kind === "stdout" ? process.stdout : process.stderr;
        target.write(`${sanitized}\n`);
        sanitizedLog = appendBoundedLog(sanitizedLog, `${sanitized}\n`);
      }
      const exitCode = code ?? 1;
      if (exitCode === 0) resolvePromise({ exitCode, sanitizedLog });
      else
        rejectPromise(
          new CommandFailure(
            exitCode,
            `${basename(command)} terminou com ${exitCode}`,
            sanitizedLog,
          ),
        );
    });
  });
}

async function commandToolIdentity(command) {
  if (resolve(command) === resolve(process.execPath)) {
    return { name: "node", version: process.versions.node };
  }
  const name = basename(command).replace(/\.(?:cmd|exe)$/iu, "");
  const result = await runCaptured(command, ["--version"], {
    cwd: projectRoot,
  });
  if (result.code !== 0) {
    throw new CommandFailure(result.code, `${name} --version falhou`);
  }
  const version = `${result.stdout}\n${result.stderr}`.match(
    /\b\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.-]+)?\b/u,
  )?.[0];
  if (!version) throw new Error(`versao de ${name} nao identificada`);
  return { name, version };
}

async function persistPhaseLog(name, value) {
  const index = String(phaseCursor).padStart(2, "0");
  const ref = `artifacts/release/${candidateSha}/logs/${index}-${name}.log`;
  const target = resolve(projectRoot, ref);
  const sanitized = `${sanitizeReleaseLog(value).trimEnd()}\n`;
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await writeFile(target, sanitized, { encoding: "utf8", mode: 0o600 });
  return {
    ref,
    sha256: `sha256:${createHash("sha256").update(sanitized).digest("hex")}`,
  };
}

function sanitizeReleaseLog(value) {
  return String(value ?? "")
    .split(/\r?\n/u)
    .map(sanitizeLogLine)
    .join("\n")
    .slice(0, 2_000_000);
}

function sanitizeLogLine(value) {
  return sanitizeEvidenceText(value)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, "[REDACTED_EMAIL]")
    .replace(/\+?55\D*\d{2}\D*\d{4,5}\D*\d{4}/gu, "[REDACTED_PHONE]")
    .replace(/C:\\Users\\[^\\\s]+/giu, "C:\\Users\\[REDACTED]")
    .replace(/\/Users\/[^/\s]+/gu, "/Users/[REDACTED]")
    .replace(/\/home\/[^/\s]+/gu, "/home/[REDACTED]");
}

function appendBoundedLog(current, addition) {
  const limit = 2_000_000;
  if (current.length >= limit) return current;
  const available = limit - current.length;
  return current + addition.slice(0, available);
}

function emptyTestSummary() {
  return {
    status: "NOT_APPLICABLE",
    passed: null,
    failed: null,
    skipped: null,
    total: null,
  };
}

function summarizeTests(log) {
  const plain = String(log ?? "").replace(/\u001b\[[0-9;]*m/gu, "");
  const tapTotal = lastIntegerMatch(plain, /^# tests\s+(\d+)\s*$/gmu);
  if (tapTotal !== null) {
    const passed = lastIntegerMatch(plain, /^# pass\s+(\d+)\s*$/gmu) ?? 0;
    const failed = lastIntegerMatch(plain, /^# fail\s+(\d+)\s*$/gmu) ?? 0;
    const skipped =
      (lastIntegerMatch(plain, /^# skipped\s+(\d+)\s*$/gmu) ?? 0) +
      (lastIntegerMatch(plain, /^# todo\s+(\d+)\s*$/gmu) ?? 0);
    return { status: "PASS", passed, failed, skipped, total: tapTotal };
  }
  const passed = lastIntegerMatch(plain, /(?:^|\s)(\d+)\s+passed\b/gimu);
  const failed = lastIntegerMatch(plain, /(?:^|\s)(\d+)\s+failed\b/gimu) ?? 0;
  const skipped =
    (lastIntegerMatch(plain, /(?:^|\s)(\d+)\s+skipped\b/gimu) ?? 0) +
    (lastIntegerMatch(plain, /(?:^|\s)(\d+)\s+todo\b/gimu) ?? 0);
  if (passed !== null) {
    return {
      status: "PASS",
      passed,
      failed,
      skipped,
      total: passed + failed + skipped,
    };
  }
  return emptyTestSummary();
}

function lastIntegerMatch(value, expression) {
  let result = null;
  for (const match of value.matchAll(expression)) result = Number(match[1]);
  return Number.isSafeInteger(result) ? result : null;
}

function persistEvidence() {
  return writeJsonAtomic(evidencePath, evidence);
}

function flagValue(flag) {
  const argument = process.argv
    .slice(2)
    .find((entry) => entry.startsWith(`${flag}=`));
  return argument ? argument.slice(flag.length + 1) : undefined;
}

function message(error) {
  return error instanceof Error ? error.message : String(error);
}
