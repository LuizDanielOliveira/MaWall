#!/usr/bin/env node

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  candidateIdentityProblems,
  candidateManifestProblems,
  canonicalCapabilityKeyProblems,
  migrationHistoryProblems,
  migrationPolicyFindings,
  parseExpectedToolchain,
  parseGitStatus,
  sanitizeEvidenceText,
  strictVersionIdentityProblems,
  toolchainProblems,
  worktreeProblems,
  writeJsonAtomic,
} from "./lib/release-candidate.mjs";
import { schemaIdentity } from "./lib/schema-identity.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");
const manifestRepoPath =
  "restaurant-os/docs/releases/rel-00-beta-candidate.json";
const migrationPathspec = ":(top)restaurant-os/services/api/prisma/migrations";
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

// Declarada ANTES do bloco de top-level await. Classes ficam em temporal dead
// zone ate a avaliacao chegar nelas; deixa-la no fim faria o proprio tratamento
// de erro falhar antes de conseguir gravar o NO_GO.
class CommandFailure extends Error {
  constructor(exitCode, messageValue) {
    super(messageValue);
    this.name = "CommandFailure";
    this.exitCode = exitCode || 1;
  }
}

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
  schemaVersion: 1,
  releaseId: null,
  gate: "REL-00-preliminary",
  candidate: {
    sha: candidateSha,
    branch: candidateBranch,
    baseSha: null,
    schema: null,
  },
  startedAt: new Date().toISOString(),
  finishedAt: null,
  result: "RUNNING",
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
      "Program Truth gate",
      "hermetic encrypted-backup and restore contracts",
      "versioned Railway deployment contract",
      "backup and watchdog production image builds",
      "candidate migration destructive-policy scan",
      "candidate-stamped admin/storefront builds",
      "strict non-null artifact identity",
      "existing fixture and frontend secret scans",
    ],
    deferred: [
      "deploy/promotion",
      "cloud credentials and deployment IDs",
      "backup freshness and restore drill",
      "browser/staging/production smoke",
      "full REL-01 release and rollback rehearsal",
    ],
  },
};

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
    const actualPnpm = await pnpmVersion();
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
  await phase("versioned-candidate-manifest", async () => {
    await git(["ls-files", "--error-unmatch", "--", manifestRepoPath]);
    candidateManifest = JSON.parse(
      await git(["show", `${candidateSha}:${manifestRepoPath}`]),
    );
    assertNoProblems(candidateManifestProblems(candidateManifest));
    if (candidateManifest.candidate.branch !== candidateBranch) {
      throw new Error(
        `manifest candidate.branch ${candidateManifest.candidate.branch} diverge de ${candidateBranch}`,
      );
    }
    await assertCommit(candidateManifest.candidate.baseSha);
    await assertAncestor(candidateManifest.candidate.baseSha, candidateSha);
    for (const [service, config] of Object.entries(
      candidateManifest.services,
    )) {
      await assertCommit(config.rollbackTarget.gitSha);
      await assertAncestor(config.rollbackTarget.gitSha, candidateSha);
      if (
        config.rollbackTarget.gitSha !== candidateManifest.candidate.baseSha
      ) {
        throw new Error(`rollback target divergente para ${service}`);
      }
    }
    evidence.releaseId = candidateManifest.releaseId;
    evidence.candidate.baseSha = candidateManifest.candidate.baseSha;
    const actualSchema = schemaIdentity(
      resolve(projectRoot, "services/api/prisma/migrations"),
    );
    if (
      actualSchema.migrationHead !== candidateManifest.schema.migrationHead ||
      actualSchema.schemaFingerprint !==
        candidateManifest.schema.schemaFingerprint ||
      actualSchema.migrationCount !== candidateManifest.schema.migrationCount
    ) {
      throw new Error(
        `schema identity diverge do snapshot: atual=${JSON.stringify(actualSchema)} manifesto=${JSON.stringify(candidateManifest.schema)}`,
      );
    }
    const capabilitySource = await git([
      "show",
      `${candidateSha}:restaurant-os/services/api/src/config/release-capabilities.ts`,
    ]);
    assertNoProblems(
      canonicalCapabilityKeyProblems({
        source: capabilitySource,
        manifestProfile: candidateManifest.betaProfile,
      }),
    );
    evidence.candidate.schema = actualSchema;
    return {
      releaseId: candidateManifest.releaseId,
      schema: actualSchema,
      betaFlags: Object.keys(candidateManifest.betaProfile).length,
      rollbackTargets: Object.keys(candidateManifest.services).length,
      deploymentIds: "EXTERNAL_INVENTORY_PENDING",
    };
  });

  await commandPhase("program-truth", process.execPath, [
    "scripts/check-program-truth.mjs",
  ]);
  await commandPhase("backup-contract", process.execPath, [
    "--test",
    "services/db-backup/test/backup-restore.test.mjs",
    "services/db-backup/test/deployment-contract.test.mjs",
    "services/db-backup/test/watchdog-config.test.mjs",
  ]);
  await commandPhase("deploy-contract", process.execPath, [
    "scripts/check-deploy-contract.mjs",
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

  await phase("candidate-migration-policy", async () => {
    const files = await candidateMigrationFiles(
      candidateManifest.candidate.baseSha,
      candidateSha,
    );
    const findings = migrationPolicyFindings(files);
    if (findings.length > 0) {
      const summary = findings
        .map(
          (finding) =>
            `${finding.path} [${finding.rule}] ${finding.statementSha256.slice(0, 12)}`,
        )
        .join("; ");
      throw new Error(
        `${findings.length} migration finding(s) bloqueante(s): ${summary}`,
      );
    }
    return { filesInspected: files.map((file) => file.path), findings: 0 };
  });

  const buildEnvironment = {
    ...process.env,
    APP_GIT_SHA: candidateSha,
    RELEASE_CANDIDATE: "true",
  };
  // Uma variavel da Railway herdada de outro contexto nao pode disputar a
  // identidade do build local. APP_GIT_SHA e a fonte explicita deste gate.
  delete buildEnvironment.RAILWAY_GIT_COMMIT_SHA;
  await pnpmPhase("build-admin", ["--filter", "@restaurant-os/web", "build"], {
    env: buildEnvironment,
  });
  await pnpmPhase(
    "build-storefront",
    ["--filter", "@restaurant-os/menu", "build"],
    { env: buildEnvironment },
  );

  await commandPhase("release-identity-format", process.execPath, [
    "scripts/check-release-identity.mjs",
  ]);
  await phase("release-identity-strict", async () => {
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
    return { artifacts: inspected };
  });

  await pnpmPhase("fixture-secret-scan", ["check:fixture-credentials"]);
  await pnpmPhase("frontend-secret-scan", ["check:web:secrets"]);

  evidence.result = "PASS";
  evidence.finishedAt = new Date().toISOString();
  await persistEvidence();
  console.log("");
  console.log(
    `[release:verify] PASS preliminar para ${candidateBranch}@${candidateSha}`,
  );
  console.log(
    `[release:verify] evidence: ${relative(projectRoot, evidencePath).replaceAll("\\", "/")}`,
  );
  console.log(
    "[release:verify] nenhum deploy foi executado; walls externas permanecem adiadas.",
  );
} catch (error) {
  evidence.result = "NO_GO";
  evidence.finishedAt = new Date().toISOString();
  if (!evidence.failedPhase) evidence.failedPhase = "bootstrap";
  await persistEvidence().catch((writeError) => {
    console.error(
      `[release:verify] ERRO ao persistir evidence atomico: ${sanitizeEvidenceText(message(writeError))}`,
    );
  });
  console.error("");
  console.error(
    `[release:verify] NO_GO em ${evidence.failedPhase}: ${sanitizeEvidenceText(message(error))}`,
  );
  console.error(
    `[release:verify] evidence: ${relative(projectRoot, evidencePath).replaceAll("\\", "/")}`,
  );
  process.exitCode = error instanceof CommandFailure ? error.exitCode : 1;
}

async function phase(name, action) {
  const record = {
    name,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "RUNNING",
    exitCode: null,
    summary: null,
    failure: null,
  };
  evidence.phases.push(record);
  console.log(`[release:verify] ${name}...`);
  try {
    record.summary = (await action()) ?? null;
    record.status = "PASS";
    record.exitCode = 0;
  } catch (error) {
    record.status = "FAIL";
    record.exitCode = error instanceof CommandFailure ? error.exitCode : 1;
    record.failure = sanitizeEvidenceText(message(error));
    evidence.failedPhase = name;
    throw error;
  } finally {
    record.finishedAt = new Date().toISOString();
    await persistEvidence();
  }
}

async function commandPhase(name, command, args, options = {}) {
  return phase(name, async () => {
    const exitCode = await run(command, args, options);
    return { exitCode };
  });
}

async function pnpmPhase(name, args, options = {}) {
  const invocation = pnpmInvocation(args);
  return commandPhase(name, invocation.command, invocation.args, options);
}

async function candidateMigrationFiles(baseSha, headSha) {
  const removedOrRenamed = await git([
    "diff",
    "--name-status",
    "--diff-filter=DR",
    `${baseSha}..${headSha}`,
    "--",
    migrationPathspec,
  ]);
  assertNoProblems(migrationHistoryProblems(removedOrRenamed));
  const output = await git([
    "diff",
    "--name-only",
    "--diff-filter=ACM",
    `${baseSha}..${headSha}`,
    "--",
    migrationPathspec,
  ]);
  const paths = output
    .split(/\r?\n/u)
    .map((entry) => entry.trim())
    .filter((entry) => /\/migration\.sql$/u.test(entry));
  return Promise.all(
    paths.map(async (repoPath) => ({
      path: repoPath.replace(/^restaurant-os\//u, ""),
      sql: await git(["show", `${headSha}:${repoPath}`]),
    })),
  );
}

async function assertCommit(sha) {
  await git(["cat-file", "-e", `${sha}^{commit}`]);
}

async function assertAncestor(ancestor, descendant) {
  const result = await runCaptured("git", [
    "merge-base",
    "--is-ancestor",
    ancestor,
    descendant,
  ]);
  if (result.code !== 0) {
    throw new Error(`${ancestor} nao e ancestral de ${descendant}`);
  }
}

function assertNoProblems(problems) {
  if (problems.length > 0) throw new Error(problems.join("; "));
}

async function pnpmVersion() {
  const invocation = pnpmInvocation(["--version"]);
  const result = await runCaptured(invocation.command, invocation.args, {
    cwd: projectRoot,
  });
  if (result.code !== 0) {
    throw new Error("pnpm --version falhou");
  }
  return result.stdout.trim();
}

function pnpmInvocation(args) {
  // Quando o script veio de `pnpm release:verify`, reutilizar exatamente o
  // pnpm que o iniciou evita resolver outro shim global. Executa o .cjs com o
  // mesmo Node que acabou de passar no gate de versao.
  const execPath = String(process.env.npm_execpath ?? "").trim();
  if (/\.(?:c?js|mjs)$/iu.test(execPath)) {
    return { command: process.execPath, args: [execPath, ...args] };
  }
  if (process.platform === "win32") {
    return {
      command: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", "pnpm.cmd", ...args],
    };
  }
  return { command: "pnpm", args };
}

function git(args) {
  return runCaptured("git", args).then((result) => {
    if (result.code !== 0) {
      throw new CommandFailure(
        result.code,
        `git ${args[0] ?? ""} falhou: ${result.stderr.trim()}`,
      );
    }
    return result.stdout;
  });
}

function run(command, args, { env = process.env } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env,
      stdio: "inherit",
      shell: process.platform === "win32" && command.endsWith(".cmd"),
    });
    child.once("error", (error) => rejectPromise(error));
    child.once("exit", (code) => {
      const exitCode = code ?? 1;
      if (exitCode === 0) resolvePromise(0);
      else
        rejectPromise(
          new CommandFailure(exitCode, `${command} terminou com ${exitCode}`),
        );
    });
  });
}

function runCaptured(command, args, { cwd = repositoryRoot } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", rejectPromise);
    child.once("exit", (code) =>
      resolvePromise({ code: code ?? 1, stdout, stderr }),
    );
  });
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
