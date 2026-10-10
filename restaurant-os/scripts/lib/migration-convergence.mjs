import { createHash } from "node:crypto";
import reviewed from "./migration-convergence-reviewed.json" with { type: "json" };

// The reviewed rollback target is the SHA production serves. 6d720b20
// (schema 256) was proven on 2026-09-23 and d7063263 (schema 296) on the
// morning of 2026-10-10; both receipts stay as history. Since 2026-10-10 21:11
// UTC production runs 00403de6 (PR #427, schema 298), read from
// /api/health/version and from the migration ledger:
// docs/releases/evidence/producao-identidade-ledger-2026-10-10.md.
export const MIGRATION_ROLLBACK_TARGET =
  "00403de6645bbcc22200baa092daf44e15596030";
export const MIGRATION_ROLLBACK_TARGET_MIGRATIONS = 298;
export const CONVERGENCE_EVIDENCE_PATH =
  "restaurant-os/docs/releases/evidence/migration-convergence-00403de6-2026-10-10.json";
// Filled only after the private published-artifact proof succeeds.
export const CONVERGENCE_EVIDENCE_SHA256 =
  "4f5cbad7b71e2e054d285ee1b516570da5703142953e7ee9913dd1209e1b6d17";
const acceptedContexts = new WeakSet();
const hash = (x) => createHash("sha256").update(x).digest("hex");
const requiredChecks = [
  "published-source-exact-export",
  "published-298-migrations-applied-once",
  "published-full-prisma-client-generated-privately",
  "published-reader-roundtrips-all-eleven-enum-values",
  "redeploy-does-not-repeat-historical-backfills-or-overwrite-choices",
  "published-integration-replay-media-financial-and-backfill-suites",
  "published-authority-and-command-unit-suites",
];
export const REVIEWED_CONVERGED_MIGRATIONS = Object.freeze(
  reviewed.map((item) => Object.freeze(item)),
);

/** No caller-supplied boolean or manifest declaration can manufacture this context. */
export function convergenceExceptions(context) {
  return context && acceptedContexts.has(context)
    ? REVIEWED_CONVERGED_MIGRATIONS
    : [];
}

export async function verifyMigrationConvergence({
  manifest,
  inventory,
  candidateSha,
  git,
}) {
  const target = manifest?.migrationPolicy?.rollbackTargetSha;
  if (target === undefined) return undefined;
  if (target !== MIGRATION_ROLLBACK_TARGET)
    throw new Error("MIGRATION_ROLLBACK_TARGET_NOT_REVIEWED");
  if (candidateSha === target)
    throw new Error("MIGRATION_ROLLBACK_TARGET_IS_CANDIDATE");
  await git(["cat-file", "-e", `${target}^{commit}`]);
  await git(["merge-base", "--is-ancestor", target, candidateSha]);
  // The reviewed fallback is artifact-only over this exact schema. A future
  // additive migration still requires a new reviewed coexistence proof.
  const schemaChanges = await git([
    "diff",
    "--name-only",
    target,
    candidateSha,
    "--",
    ":(top)restaurant-os/services/api/prisma/schema.prisma",
    ":(top)restaurant-os/services/api/prisma/migrations",
    ":(top)restaurant-os/pnpm-lock.yaml",
  ]);
  if (schemaChanges.trim())
    throw new Error("MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED");
  for (const service of ["api", "kafka-consumer"]) {
    const rollback = manifest.services?.[service]?.rollback;
    const observed = inventory?.services?.[service];
    const deployment = observed?.[rollback?.targetRef];
    if (
      rollback?.strategy !== "REDEPLOY_OBSERVED_DEPLOYMENT" ||
      !["currentDeployment", "previousSuccessfulDeployment"].includes(
        rollback?.targetRef,
      ) ||
      deployment?.gitSha !== target ||
      !["SUCCESS", "REMOVED"].includes(deployment?.status) ||
      deployment?.canRedeploy !== true ||
      observed?.observationState !== "DEPLOYMENT_SUCCESS" ||
      !(Date.parse(deployment?.createdAt) < Date.parse(inventory?.capturedAt))
    ) {
      throw new Error(`MIGRATION_ROLLBACK_OBSERVED_TARGET_MISMATCH:${service}`);
    }
  }
  const bytes = await git.bytes([
    "show",
    `${candidateSha}:${CONVERGENCE_EVIDENCE_PATH}`,
  ]);
  if (hash(bytes) !== CONVERGENCE_EVIDENCE_SHA256)
    throw new Error("MIGRATION_CONVERGENCE_RECEIPT_MISMATCH");
  const proof = JSON.parse(bytes.toString("utf8"));
  if (
    proof.targetSha !== target ||
    proof.status !== "PASS" ||
    proof.serverStopped !== true ||
    proof.clusterRemoved !== true ||
    proof.migrationLedger?.count !== MIGRATION_ROLLBACK_TARGET_MIGRATIONS ||
    proof.enumValues?.length !== 11 ||
    proof.redeploy?.rowsAndMigrationLedgerUnchanged !== true ||
    proof.redeploy?.scheduleChoicePreserved !== true ||
    proof.redeploy?.legacyOptInMirrorUntouched !== true ||
    proof.redeploy?.identityContactsNotBackfilled !== true ||
    requiredChecks.some(
      (name) =>
        !proof.checks?.some(
          (check) => check.name === name && check.status === "PASS",
        ),
    )
  )
    throw new Error("MIGRATION_CONVERGENCE_PROOF_INCOMPLETE");
  for (const [revision, path, expected] of [
    [
      target,
      "restaurant-os/services/api/prisma/schema.prisma",
      proof.schemaSourceSha256,
    ],
    [target, "restaurant-os/pnpm-lock.yaml", proof.lockfileSha256],
    [
      candidateSha,
      "restaurant-os/scripts/drill-migration-convergence-local.mjs",
      proof.runnerSha256,
    ],
  ]) {
    const source = await git.bytes(["show", `${revision}:${path}`]);
    const lf = source.toString("utf8").replace(/\r\n/g, "\n");
    // Windows archive/config tooling may preserve CRLF. Only that encoding
    // distinction is permitted; source text and trailing lines stay bound.
    if (
      ![hash(source), hash(lf), hash(lf.replace(/\n/g, "\r\n"))].includes(
        expected,
      )
    )
      throw new Error(`MIGRATION_CONVERGENCE_SOURCE_IDENTITY_MISMATCH:${path}`);
  }
  const ledger = new Map(
    proof.migrationLedger.migrations.map((item) => [
      item.migration_name,
      item.checksum,
    ]),
  );
  for (const entry of REVIEWED_CONVERGED_MIGRATIONS) {
    const sql = await git(["show", `${target}:restaurant-os/${entry.path}`]);
    const migration = entry.path.split("/").at(-2);
    if (
      hash(sql.replace(/\r\n/g, "\n")) !== entry.migrationSha256 ||
      ledger.get(migration) !== entry.migrationSha256
    )
      throw new Error("MIGRATION_CONVERGENCE_HISTORY_MISMATCH");
  }
  const context = Object.freeze({
    rollbackTargetSha: target,
    evidencePath: CONVERGENCE_EVIDENCE_PATH,
    evidenceSha256: CONVERGENCE_EVIDENCE_SHA256,
    reviewedFindings: REVIEWED_CONVERGED_MIGRATIONS.length,
  });
  acceptedContexts.add(context);
  return context;
}
