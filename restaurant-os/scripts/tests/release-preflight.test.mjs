import assert from "node:assert/strict";
import test from "node:test";

import { BETA_PROFILE, RELEASE_SERVICES } from "../lib/release-candidate.mjs";
import {
  PREFLIGHT_PHASES,
  executeReleasePreflight,
} from "../lib/release-preflight.mjs";
import { REL00_REQUIRED_PHASES } from "../lib/release-rehearsal.mjs";
import {
  pgClientVersion,
  runCaptured,
  runCapturedBytes,
} from "../lib/release-runner.mjs";

const SHA = "a".repeat(40);
const BASE_SHA = "b".repeat(40);
const BRANCH = "codex/rel-00-20260811";
const ALLOWED = "?? restaurant-os/.claude/settings.local.json\n";

test("as fases do preflight sao subconjunto ordenado do catalogo REL-00", () => {
  const indices = PREFLIGHT_PHASES.map((name) =>
    REL00_REQUIRED_PHASES.indexOf(name),
  );
  assert.ok(
    indices.every((index) => index >= 0),
    "toda fase do preflight existe no catalogo REL-00",
  );
  assert.deepEqual(
    [...indices].sort((left, right) => left - right),
    indices,
    "a ordem relativa do catalogo REL-00 e preservada",
  );
});

test("preflight limpo aprova todas as fases e registra o cliente PostgreSQL", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps(),
  });

  assert.equal(evidence.result, "PASS");
  assert.equal(evidence.failedPhase, null);
  assert.deepEqual(
    evidence.phases.map((phase) => phase.name),
    [...PREFLIGHT_PHASES],
  );
  assert.ok(evidence.phases.every((phase) => phase.status === "PASS"));
  assert.equal(evidence.schemaVersion, 2);
  assert.equal(evidence.releaseId, "rel-00-beta-foundation");
  assert.equal(evidence.candidate.migrationPolicyBaseSha, BASE_SHA);
  assert.equal(
    evidence.candidate.railwayInventory.state,
    "AUTHENTICATED_PARTIAL",
  );
  assert.equal(evidence.promotion.decision, "NO_GO");
  assert.equal(evidence.promotion.promotionEligible, false);
  assert.equal(evidence.runner.pnpm, "11.26.0");
  assert.deepEqual(evidence.runner.postgresClient, {
    tool: "pg_dump",
    source: "pg_dump --version",
    version: "16.4",
    reason: null,
  });
});

test("preflight reprova worktree suja simulada e para na fase, fail-closed", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps({
      gitStatus: `${ALLOWED} M restaurant-os/package.json\n`,
    }),
  });

  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.failedPhase, "clean-worktree");
  const failed = evidence.phases.at(-1);
  assert.equal(failed.name, "clean-worktree");
  assert.equal(failed.status, "FAIL");
  assert.match(failed.failure, /restaurant-os\/package\.json/u);
  // Fases posteriores (manifesto, migrations, program truth) NAO executam.
  assert.equal(evidence.phases.length, 3);
});

test("migration failure preserves every finding beyond the bounded error text", async () => {
  const files = migrationPolicyFixture();
  let programTruthCalls = 0;
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps({
      migrationFiles: async () => files,
      runProgramTruth: async () => {
        programTruthCalls += 1;
        return { code: 0, stderr: "" };
      },
    }),
  });
  const failed = evidence.phases.at(-1);
  const { summary } = failed;

  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.failedPhase, "candidate-migration-policy");
  assert.equal(evidence.promotion.promotionEligible, false);
  assert.equal(failed.status, "FAIL");
  assert.equal(evidence.phases.length, 5);
  assert.equal(programTruthCalls, 0);
  assert.equal(failed.failure.length, 500);
  assert.match(failed.failure, /^28 migration finding\(s\) bloqueante\(s\):/u);
  assert.equal(summary.migrationCount, 66);
  assert.equal(summary.affectedMigrationCount, 17);
  assert.equal(summary.findingCount, 28);
  assert.deepEqual(
    summary.filesInspected,
    files.map((file) => file.path),
  );
  assert.deepEqual(summary.countByRule, {
    "alter-type-add-value": 14,
    "data-write": 9,
    "drop-constraint": 3,
    "function-or-procedure": 2,
  });
  assert.equal(summary.findings.length, 28);
  assert.equal(
    new Set(summary.findings.map((finding) => finding.path)).size,
    17,
  );
  assert.equal(summary.findings.at(-1).path, files[16].path);
  assert.equal(failed.failure.includes(files[16].path), false);
  for (const finding of summary.findings) {
    assert.deepEqual(Object.keys(finding).sort(), [
      "path",
      "reason",
      "rule",
      "statementSha256",
    ]);
    assert.match(finding.statementSha256, /^[0-9a-f]{64}$/u);
    assert.ok(finding.reason.length > 0);
  }
  const serialized = JSON.stringify(evidence);
  assert.doesNotMatch(serialized, /sql-only-secret|fixture-secret/u);
  assert.deepEqual(JSON.parse(serialized).phases.at(-1).summary, summary);
});

test("migration evidence redacts paths and never copies arbitrary error metadata", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps({
      migrationFiles: async () => [
        {
          path: "services/api/prisma/migrations/TOKEN=fixture-secret/migration.sql",
          sql: "DROP TABLE demo; -- sql-only-secret",
        },
      ],
    }),
  });
  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.phases.at(-1).summary.findings.length, 1);
  assert.match(JSON.stringify(evidence), /REDACTED/u);
  assert.doesNotMatch(
    JSON.stringify(evidence),
    /fixture-secret|sql-only-secret/u,
  );

  const arbitraryError = Object.assign(new Error("TOKEN=fixture-secret"), {
    summary: { sql: "sql-only-secret" },
  });
  const failedRead = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps({
      migrationFiles: async () => {
        throw arbitraryError;
      },
    }),
  });
  assert.equal(failedRead.result, "NO_GO");
  assert.equal(failedRead.phases.at(-1).summary, null);
  assert.doesNotMatch(
    JSON.stringify(failedRead),
    /fixture-secret|sql-only-secret/u,
  );
});

test("toolchain divergente reprova antes de olhar worktree ou manifesto", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: { ...fakeDeps(), nodeVersion: "24.0.0" },
  });

  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.failedPhase, "exact-toolchain");
  assert.match(evidence.phases.at(-1).failure, /24\.0\.0/u);
  assert.equal(evidence.phases.length, 2);
});

test("patch Node anterior reprova antes de consultar estado externo", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: { ...fakeDeps(), nodeVersion: "22.23.2" },
  });

  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.failedPhase, "exact-toolchain");
  assert.match(evidence.phases.at(-1).failure, /22\.23\.2.*22\.23\.3/u);
  assert.equal(evidence.phases.length, 2);
});

test("pg_dump ausente vira registro null com motivo, nunca erro", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps({
      pgClient: () =>
        pgClientVersion(() => ({ error: { code: "ENOENT" }, status: null })),
    }),
  });

  assert.equal(evidence.result, "PASS");
  assert.equal(evidence.runner.postgresClient.version, null);
  assert.match(evidence.runner.postgresClient.reason, /ENOENT/u);
});

test("program truth reprovado encerra o preflight em NO_GO", async () => {
  const evidence = await executeReleasePreflight({
    candidateSha: SHA,
    candidateBranch: BRANCH,
    deps: fakeDeps({
      runProgramTruth: async () => ({ code: 1, stderr: "documento defasado" }),
    }),
  });

  assert.equal(evidence.result, "NO_GO");
  assert.equal(evidence.failedPhase, "program-truth");
  assert.match(evidence.phases.at(-1).failure, /documento defasado/u);
});

test("runCaptured e runCapturedBytes nunca devolvem stdout cortado com processos em paralelo", async () => {
  // Regressao de 09/10/2026: a promessa resolvia no `exit` do processo, antes
  // de os pipes terminarem. Com varios `git show` em paralelo
  // (`candidateMigrationFiles`) o SQL chegava cortado e a politica de
  // migrations perdia findings de forma intermitente — o gate falhava aberto.
  // Saida grande + muitos filhos simultaneos e o formato que expunha a corrida.
  const bytes = 768 * 1024;
  const script = `process.stdout.write("x".repeat(${bytes}));process.stderr.write("e".repeat(4096));`;
  const runs = await Promise.all(
    Array.from({ length: 24 }, (_, index) =>
      index % 2 === 0
        ? runCaptured(process.execPath, ["-e", script])
        : runCapturedBytes(process.execPath, ["-e", script]),
    ),
  );
  for (const run of runs) {
    assert.equal(run.code, 0);
    assert.equal(run.stdout.length, bytes);
    assert.equal(run.stderr.length, 4096);
  }
});

test("pgClientVersion extrai a versao real do pg_dump quando presente", () => {
  const found = pgClientVersion(() => ({
    error: undefined,
    status: 0,
    stdout: "pg_dump (PostgreSQL) 16.4\n",
  }));
  assert.deepEqual(found, {
    tool: "pg_dump",
    source: "pg_dump --version",
    version: "16.4",
    reason: null,
  });

  const broken = pgClientVersion(() => ({
    error: undefined,
    status: 0,
    stdout: "saida inesperada\n",
  }));
  assert.equal(broken.version, null);
  assert.match(broken.reason, /sem versao reconhecivel/u);
});

function fakeDeps(overrides = {}) {
  const gitStatus = overrides.gitStatus ?? ALLOWED;
  const git = async (args) => {
    const key = args.join(" ");
    if (key === "rev-parse HEAD") return `${SHA}\n`;
    if (key === "branch --show-current") return `${BRANCH}\n`;
    if (key.includes("status --porcelain=v1")) return gitStatus;
    throw new Error(`fake git sem resposta para: ${key}`);
  };
  git.exitCode = async () => 0;

  return {
    git,
    pnpmVersion: async () => "11.26.0",
    packageJson: {
      engines: { node: "22.23.3" },
      packageManager: "pnpm@11.26.0+sha512.integrity",
    },
    verifyManifest: async () => ({
      candidateManifest: validManifest(),
      actualSchema: {
        migrationHead: "20260813020000_ai01_ai02_private_chat",
        schemaFingerprint: "sha256:a79bd382ec08ed3b",
        datamodelFingerprint: `sha256:${"c".repeat(64)}`,
        migrationCount: 195,
      },
      railwayInventory: {
        state: "AUTHENTICATED_PARTIAL",
        repositoryHead: SHA,
      },
      sandboxProfile: {
        status: "BLOCKED",
        decision: "NO_GO",
        blockingAdapters: ["ai"],
      },
    }),
    migrationFiles: async () => [],
    runProgramTruth: async () => ({ code: 0, stderr: "" }),
    pgClient: () => ({
      tool: "pg_dump",
      source: "pg_dump --version",
      version: "16.4",
      reason: null,
    }),
    nodeVersion: "22.23.3",
    ...overrides,
  };
}

function migrationPolicyFixture() {
  const statements = [
    ...Array.from(
      { length: 14 },
      (_, index) => `ALTER TYPE "Example" ADD VALUE 'VALUE_${index}';`,
    ),
    ...Array.from(
      { length: 9 },
      (_, index) => `UPDATE "Example" SET "note" = 'sql-only-secret-${index}';`,
    ),
    ...Array.from(
      { length: 3 },
      (_, index) => `ALTER TABLE "Example" DROP CONSTRAINT "check_${index}";`,
    ),
    ...Array.from(
      { length: 2 },
      (_, index) =>
        `CREATE FUNCTION fn_${index}() RETURNS integer LANGUAGE sql AS $$ SELECT 1; $$;`,
    ),
  ];
  return Array.from({ length: 66 }, (_, index) => ({
    path: `services/api/prisma/migrations/20260922_${String(index).padStart(3, "0")}/migration.sql`,
    sql: [
      "-- TOKEN=fixture-secret",
      `CREATE TABLE "Example_${index}" ("id" integer);`,
      ...statements.filter(
        (_, statementIndex) => statementIndex % 17 === index,
      ),
    ].join("\n"),
  }));
}

function validManifest() {
  return {
    schemaVersion: 2,
    releaseId: "rel-00-beta-foundation",
    candidate: {
      branch: BRANCH,
      shaBinding: "operator-supplied-full-sha",
    },
    migrationPolicy: { baseSha: BASE_SHA },
    schemaActual: {
      source: "candidate-tree",
      migrationHead: "20260813020000_ai01_ai02_private_chat",
      schemaFingerprint: "sha256:a79bd382ec08ed3b",
      datamodelFingerprint: `sha256:${"c".repeat(64)}`,
      migrationCount: 195,
    },
    railwayInventoryBinding: {
      path: "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json",
      sha256: `sha256:${"d".repeat(64)}`,
      state: "AUTHENTICATED_PARTIAL",
    },
    betaProfile: { ...BETA_PROFILE },
    runtimePrerequisites: { PUBLIC_STORE_ENABLED: "true" },
    branchCapabilities: { CASH_CARD_ON_DELIVERY: "per-branch" },
    services: Object.fromEntries(
      RELEASE_SERVICES.map((service) => [
        service,
        {
          platform: "railway",
          rollback: {
            strategy:
              service === "redpanda"
                ? "RETAIN"
                : "REDEPLOY_OBSERVED_DEPLOYMENT",
            targetRef: service === "redpanda" ? null : "currentDeployment",
          },
        },
      ]),
    ),
    promotion: {
      decision: "NO_GO",
      promotionEligible: false,
      blockerCodes: [
        "FULL_CAPABILITY_SANDBOX_BLOCKED",
        "PROGRAM_GATES_INCONCLUSIVE",
      ],
      waivers: [],
    },
  };
}
