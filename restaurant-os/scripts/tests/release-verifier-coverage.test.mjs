import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { sanitizeEvidenceText } from "../lib/release-candidate.mjs";
import {
  CommandFailure,
  MigrationPolicyFailure,
  verifyCandidateMigrationPolicy,
} from "../lib/release-runner.mjs";
import {
  HERMETIC_PRISMA_GENERATE_DATABASE_URL,
  createHermeticPrismaGenerateEnvironment,
} from "../lib/hermetic-prisma-generate.mjs";
import { REL00_REQUIRED_PHASES } from "../lib/release-rehearsal.mjs";

const source = await readFile(
  new URL("../release-verify.mjs", import.meta.url),
  "utf8",
);
const runnerSource = await readFile(
  new URL("../lib/release-runner.mjs", import.meta.url),
  "utf8",
);

test("candidate verifier binds the full local release battery to one SHA", () => {
  const invoked = [
    ...source.matchAll(
      /await\s+(?:phase|commandPhase|pnpmPhase)\(\s*"([^"]+)"/gu,
    ),
  ].map((match) => match[1]);
  assert.deepEqual(invoked, REL00_REQUIRED_PHASES);
  assert.match(source, /phaseCursor !== REL00_REQUIRED_PHASES\.length/u);
  assert.match(source, /fase REL-00 fora de ordem/u);
});

test("migration policy runs before any dependency or database work", () => {
  const policy = source.indexOf('phase("candidate-migration-policy"');
  const install = source.indexOf('pnpmPhase("frozen-lockfile-install"');
  const integration = source.indexOf('pnpmPhase("api-postgres-integration"');

  assert.notEqual(policy, -1);
  assert.equal(policy < install, true);
  assert.equal(policy < integration, true);
  // A janela base..candidate mora no runner compartilhado com o preflight; a
  // imutabilidade do historico (DMR) precisa continuar la, e o verificador
  // precisa continuar consumindo exatamente essa implementacao.
  assert.match(source, /candidateMigrationFiles/u);
  assert.match(source, /from "\.\/lib\/release-runner\.mjs"/u);
  assert.match(runnerSource, /--diff-filter=DMR/u);
});

test("verify persists complete migration failure evidence and exits NO_GO", async () => {
  // Exercise the actual CLI action, phase persistence and outer failure handler,
  // replacing only Git/filesystem/process effects; never start the release battery.
  const normalized = source.replaceAll("\r\n", "\n");
  const actionStart = normalized.indexOf(
    '  await phase("candidate-migration-policy"',
  );
  const actionEnd = normalized.indexOf(
    '\n\n  await pnpmPhase("frozen-lockfile-install"',
    actionStart,
  );
  const catchStart = normalized.indexOf(
    '} catch (error) {\n  evidence.result = "NO_GO";',
  );
  const phaseStart = normalized.indexOf("\nasync function phase(");
  const phaseEnd = normalized.indexOf(
    "\nasync function commandPhase(",
    phaseStart,
  );
  assert.ok(actionStart > 0 && actionEnd > actionStart);
  assert.ok(
    catchStart > actionEnd && phaseStart > catchStart && phaseEnd > phaseStart,
  );

  const files = Array.from({ length: 66 }, (_, index) => ({
    path: `services/api/prisma/migrations/example_${index}/migration.sql`,
    sql:
      index < 17
        ? Array.from(
            { length: index < 11 ? 2 : 1 },
            (_, ordinal) =>
              `ALTER TYPE "Example" ADD VALUE 'sql-only-secret-${index}-${ordinal}';`,
          ).join("\n")
        : `CREATE TABLE "Example_${index}" ("id" integer);`,
  }));
  const evidence = { result: "RUNNING", failedPhase: null, phases: [] };
  const persisted = [];
  const logs = [];
  const fakeProcess = { versions: process.versions, exitCode: 0 };
  const context = {
    evidence,
    process: fakeProcess,
    phaseCursor: 0,
    candidateSha: "a".repeat(40),
    candidateManifest: { migrationPolicy: { baseSha: "b".repeat(40) } },
    migrationConvergence: undefined,
    REL00_REQUIRED_PHASES: ["candidate-migration-policy"],
    CommandFailure,
    MigrationPolicyFailure,
    verifyCandidateMigrationPolicy,
    candidateMigrationFiles: async () => files,
    git: () => {
      throw new Error("unexpected Git command");
    },
    emptyTestSummary: () => ({}),
    sanitizeLogLine: sanitizeEvidenceText,
    message: (error) => error.message,
    console: { log() {}, error() {} },
    projectRoot: "/fixture",
    evidencePath: "/fixture/evidence.json",
    relative: () => "evidence.json",
    persistEvidence: async () => {
      persisted.push(JSON.parse(JSON.stringify(evidence)));
    },
    persistPhaseLog: async (_, log) => {
      logs.push(log);
      return { ref: "fixture.log", sha256: "sha256:fixture" };
    },
  };
  await runInNewContext(
    `${normalized.slice(phaseStart, phaseEnd)}\n` +
      `async function run() { try {\n${normalized.slice(actionStart, actionEnd)}\n` +
      `${normalized.slice(catchStart, phaseStart)}\n}\nrun();`,
    context,
  );

  assert.equal(fakeProcess.exitCode, 1);
  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.failedPhase, "candidate-migration-policy");
  assert.equal(evidence.phases.length, 1);
  const failed = persisted.at(-1).phases[0];
  assert.equal(failed.status, "FAIL");
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.failure.length, 500);
  assert.equal(failed.summary.migrationCount, 66);
  assert.equal(failed.summary.affectedMigrationCount, 17);
  assert.equal(failed.summary.findingCount, 28);
  assert.equal(failed.summary.findings.length, 28);
  assert.equal(
    new Set(failed.summary.findings.map((finding) => finding.statementSha256))
      .size,
    28,
  );
  assert.deepEqual(
    failed.summary.filesInspected,
    files.map((file) => file.path),
  );
  assert.equal(failed.summary.findings.at(-1).path, files[16].path);
  assert.equal(failed.failure.includes(files[16].path), false);
  assert.equal(persisted.at(-1).result, "NO_GO");
  assert.deepEqual(persisted[0].phases[0].summary, failed.summary);
  assert.doesNotMatch(JSON.stringify({ persisted, logs }), /sql-only-secret/u);
});

test("Prisma generate sobrescreve DATABASE_URL somente na propria fase", () => {
  const inheritedDatabaseUrl = new URL(
    "postgresql://production.internal/mawall",
  );
  inheritedDatabaseUrl.username = ["inherited", "user"].join("-");
  inheritedDatabaseUrl.password = ["inherited", "value"].join("-");
  const inheritedDatabaseUrlString = inheritedDatabaseUrl.toString();
  const inherited = Object.freeze({
    DATABASE_URL: inheritedDatabaseUrlString,
    PATH: "toolchain-sentinel",
  });
  const environment = createHermeticPrismaGenerateEnvironment(inherited);
  const parsed = new URL(environment.DATABASE_URL);

  assert.equal(inherited.DATABASE_URL, inheritedDatabaseUrlString);
  assert.notEqual(environment, inherited);
  assert.equal(environment.PATH, inherited.PATH);
  assert.equal(environment.DATABASE_URL, HERMETIC_PRISMA_GENERATE_DATABASE_URL);
  assert.equal(parsed.protocol, "postgresql:");
  assert.equal(parsed.hostname, "prisma-generate.invalid");
  assert.equal(parsed.username, "");
  assert.equal(parsed.password, "");

  assert.equal(
    [...source.matchAll(/createHermeticPrismaGenerateEnvironment\(/gu)].length,
    1,
  );
  assert.match(
    source,
    /pnpmPhase\(\s*"prisma-client-generate",[\s\S]*?env: createHermeticPrismaGenerateEnvironment\(process\.env\),[\s\S]*?\);/u,
  );
});

test("database, browser and process proofs are not represented as skips", () => {
  assert.match(source, /test:integration/u);
  assert.match(source, /test:e2e/u);
  assert.match(source, /test:job01:canary/u);
  assert.match(source, /check:web:quality/u);
  assert.match(source, /check:menu:browser/u);
  assert.doesNotMatch(source, /skip(?:Database|Browser|Process)/u);
});

test("release verifier covers the R2 read-only adapter in unit and Workers runtime", () => {
  for (const path of [
    "services/external-watchdog/test/probes.test.mjs",
    "services/external-watchdog/test/readonly-r2-s3.test.mjs",
  ]) {
    assert.equal(source.includes(`"${path}"`), true, path);
  }
  assert.match(
    source,
    /pnpmPhase\("external-watchdog-runtime",[\s\S]*?"test:runtime"/u,
  );
});

test("release verifier cannot omit schema-2 restore and REL/FIELD contracts", () => {
  assert.equal(
    source.includes('"services/db-backup/test/restore-evidence.test.mjs"'),
    true,
  );
  assert.match(
    source,
    /pnpmPhase\("recovery-contract-tests", \["check:recovery-contract"\]\)/u,
  );
});

test("browser proofs preserve provisioned engines without reopening Vite inputs", () => {
  assert.match(
    source,
    /const browserEnvironment = \{ \.\.\.buildEnvironment \}/u,
  );
  for (const name of ["CHROME_BIN", "EDGE_BIN", "FIREFOX_BIN"]) {
    assert.equal(source.includes(`"${name}"`), true, name);
  }
  assert.match(
    source,
    /pnpmPhase\("admin-browser-quality",[\s\S]*env: browserEnvironment/u,
  );
  assert.match(
    source,
    /pnpmPhase\("storefront-browser-quality",[\s\S]*env: browserEnvironment/u,
  );
});

test("storefront bundle budgets measure the freshly built candidate artifact", () => {
  const build = source.indexOf('"build-storefront"');
  const budget = source.search(
    /commandPhase\(\s*"storefront-artifact-budget"/u,
  );
  const browser = source.search(/pnpmPhase\(\s*"storefront-browser-quality"/u);

  assert.notEqual(build, -1);
  assert.notEqual(budget, -1);
  assert.notEqual(browser, -1);
  assert.equal(build < budget, true);
  assert.equal(budget < browser, true);
  assert.match(source, /apps\/menu\/performance-budget\.test\.mjs/u);
  assert.match(source, /MENU_ARTIFACT_REQUIRED: "1"/u);
});

test("REL-00 phase evidence is candidate-bound, hashed and sanitized", () => {
  for (const field of [
    "candidateSha",
    "artifactSha256",
    "testSummary",
    "logRef",
    "tool",
  ]) {
    assert.match(source, new RegExp(`\\b${field}\\b`, "u"), field);
  }
  assert.match(source, /persistPhaseLog/u);
  assert.match(source, /sanitizeReleaseLog/u);
  assert.match(source, /REDACTED_EMAIL/u);
  assert.match(source, /REDACTED_PHONE/u);
});

test("Program Truth attestation hashes only the canonical docs/program sources", () => {
  for (const path of [
    "docs/program/current-state.md",
    "docs/program/README.md",
    "docs/program/blockers.md",
  ]) {
    assert.equal(source.includes(`"${path}"`), true, path);
  }
  assert.doesNotMatch(source, /^\s+"(?:README|blockers)\.md",$/gmu);
});

test("SITE is explicitly excluded from this candidate", () => {
  assert.match(source, /SITE-01 and site deployment, deferred by the owner/u);
  assert.doesNotMatch(source, /build-site/u);
});
