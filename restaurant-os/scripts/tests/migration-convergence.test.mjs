import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { migrationPolicyFindings } from "../lib/release-candidate.mjs";
import {
  createGitRunner,
  verifyCandidateMigrationPolicy,
} from "../lib/release-runner.mjs";
import {
  CONVERGENCE_EVIDENCE_PATH,
  MIGRATION_ROLLBACK_TARGET,
  REVIEWED_CONVERGED_MIGRATIONS,
  verifyMigrationConvergence,
} from "../lib/migration-convergence.mjs";

const root = process.cwd();
const candidateSha = "a".repeat(40);
async function fixture(overrides = {}) {
  const manifest = {
    migrationPolicy: { rollbackTargetSha: MIGRATION_ROLLBACK_TARGET },
    services: Object.fromEntries(
      ["api", "kafka-consumer"].map((service) => [
        service,
        {
          rollback: {
            strategy: "REDEPLOY_OBSERVED_DEPLOYMENT",
            targetRef: "currentDeployment",
          },
        },
      ]),
    ),
  };
  const inventory = {
    capturedAt: "2026-09-23T08:00:00.000Z",
    services: Object.fromEntries(
      ["api", "kafka-consumer"].map((service) => [
        service,
        {
          observationState: "DEPLOYMENT_SUCCESS",
          currentDeployment: {
            gitSha: MIGRATION_ROLLBACK_TARGET,
            status: "SUCCESS",
            canRedeploy: true,
            createdAt: "2026-09-23T07:00:00.000Z",
          },
        },
      ]),
    ),
  };
  const git = async (args) => {
    if (args[0] === "diff") return overrides.schemaChanges ?? "";
    if (args[0] === "cat-file" || args[0] === "merge-base") return "";
    if (args[0] === "show") {
      const path = args[1]
        .split(":")
        .slice(1)
        .join(":")
        .replace(/^restaurant-os\//, "");
      const sql = (await readFile(resolve(root, path), "utf8")).replace(
        /\r\n/g,
        "\n",
      );
      return overrides.changedHistoricalSql ? `${sql}\n-- changed` : sql;
    }
    throw new Error("UNEXPECTED_GIT_CALL");
  };
  git.bytes = async (args) => {
    const path = args[1].split(":").slice(1).join(":");
    if (path !== CONVERGENCE_EVIDENCE_PATH) {
      const source = args[1].startsWith(MIGRATION_ROLLBACK_TARGET + ":")
        ? await createGitRunner({ cwd: resolve(root, "..") }).bytes(args)
        : await readFile(resolve(root, path.replace(/^restaurant-os\//, "")));
      return overrides.changedSource
        ? Buffer.concat([source, Buffer.from("\n")])
        : source;
    }
    const bytes = await readFile(
      resolve(root, CONVERGENCE_EVIDENCE_PATH.replace(/^restaurant-os\//, "")),
    );
    return overrides.changedReceipt
      ? Buffer.concat([bytes, Buffer.from(" ")])
      : bytes;
  };
  return { manifest, inventory, git, candidateSha };
}
async function files() {
  const paths = [
    ...new Set(REVIEWED_CONVERGED_MIGRATIONS.map((entry) => entry.path)),
  ];
  return Promise.all(
    paths.map(async (path) => ({
      path,
      sql: await readFile(resolve(root, path), "utf8"),
    })),
  );
}

test("historical twenty findings remain blocked without verified convergence", async () => {
  const input = await files();
  assert.equal(migrationPolicyFindings(input).length, 20);
  assert.equal(
    migrationPolicyFindings(input, {
      rollbackTargetSha: MIGRATION_ROLLBACK_TARGET,
      reviewedFindings: 20,
    }).length,
    20,
    "self-declared context is not authority",
  );
  const serialized = JSON.parse(
    JSON.stringify(await verifyMigrationConvergence(await fixture())),
  );
  assert.equal(
    migrationPolicyFindings(input, serialized).length,
    20,
    "serialized metadata cannot manufacture a verified context",
  );
});

test("exact published fallback closes only its twenty unchanged statements", async () => {
  const input = await files();
  const context = await verifyMigrationConvergence(await fixture());
  assert.equal(context.reviewedFindings, 20);
  assert.equal(migrationPolicyFindings(input, context).length, 0);
  assert.equal(verifyCandidateMigrationPolicy(input, context).findings, 0);
  for (const file of input) {
    const changed = { ...file, sql: `${file.sql}\n-- whole-file drift` };
    assert.ok(migrationPolicyFindings([changed], context).length > 0);
    const renamed = {
      ...file,
      path: file.path.replace("migration.sql", "renamed/migration.sql"),
    };
    assert.ok(migrationPolicyFindings([renamed], context).length > 0);
  }
  assert.equal(
    migrationPolicyFindings(
      [
        {
          path: "services/api/prisma/migrations/new/migration.sql",
          sql: "UPDATE sensitive SET enabled=true;",
        },
      ],
      context,
    ).length,
    1,
  );
});

test("older, missing, candidate and unavailable rollback artifacts cannot authorize history", async () => {
  for (const service of ["api", "kafka-consumer"]) {
    for (const mutation of [
      (target) => {
        target.gitSha = "b".repeat(40);
      },
      (target) => {
        target.canRedeploy = false;
      },
      (target) => {
        target.status = "FAILED";
      },
      (target) => {
        target.createdAt = "2026-09-24T00:00:00.000Z";
      },
    ]) {
      const args = await fixture();
      mutation(args.inventory.services[service].currentDeployment);
      await assert.rejects(
        verifyMigrationConvergence(args),
        /OBSERVED_TARGET_MISMATCH/,
      );
    }
  }
  const old = await fixture();
  old.manifest.migrationPolicy.rollbackTargetSha = "b".repeat(40);
  await assert.rejects(verifyMigrationConvergence(old), /TARGET_NOT_REVIEWED/);
  const same = await fixture();
  same.candidateSha = MIGRATION_ROLLBACK_TARGET;
  await assert.rejects(verifyMigrationConvergence(same), /TARGET_IS_CANDIDATE/);
  const missing = await fixture();
  delete missing.manifest.migrationPolicy.rollbackTargetSha;
  assert.equal(await verifyMigrationConvergence(missing), undefined);
});

test("changed schema, receipt or published SQL invalidates convergence", async () => {
  await assert.rejects(
    verifyMigrationConvergence(
      await fixture({
        schemaChanges: "restaurant-os/services/api/prisma/schema.prisma\n",
      }),
    ),
    /SCHEMA_OR_DEPENDENCIES_CHANGED/,
  );
  await assert.rejects(
    verifyMigrationConvergence(await fixture({ changedReceipt: true })),
    /RECEIPT_MISMATCH/,
  );
  await assert.rejects(
    verifyMigrationConvergence(await fixture({ changedHistoricalSql: true })),
    /HISTORY_MISMATCH/,
  );
  await assert.rejects(
    verifyMigrationConvergence(await fixture({ changedSource: true })),
    /SOURCE_IDENTITY_MISMATCH/,
  );
});
