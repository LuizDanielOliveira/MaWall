import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assertOwnedDirectory,
  parseOptions,
} from "../drill-migration-review-local.mjs";
import {
  classifyStatement,
  splitSqlStatements,
} from "../lib/migration-rollback.mjs";
import {
  migrationPolicyFindings,
  REVIEWED_BETA_MIGRATION_EXCEPTIONS,
} from "../lib/release-candidate.mjs";

test("migration drill accepts no source database or inherited connection override", () => {
  assert.throws(
    () => parseOptions(["--database-url", "postgresql://remote/live"]),
    /ARGUMENT_INVALID/,
  );
  assert.throws(
    () => parseOptions(["--postgres-bin", "pg"]),
    /ARGUMENT_REQUIRED/,
  );
  assert.throws(
    () =>
      parseOptions(["--postgres-bin", "pg", "--report", "a", "--report", "b"]),
    /ARGUMENT_INVALID/,
  );
});

test("migration drill cleanup checks exact private-directory ownership", () => {
  const owner = "a".repeat(32);
  const owned = join(tmpdir(), "mawall-migration-review-fixture");
  assert.doesNotThrow(() => assertOwnedDirectory(owned, owner, owner));
  assert.throws(
    () => assertOwnedDirectory(tmpdir(), owner, owner),
    /OWNERSHIP_REFUSED/,
  );
  assert.throws(
    () => assertOwnedDirectory(owned, "b".repeat(32), owner),
    /OWNERSHIP_REFUSED/,
  );
  assert.throws(
    () => assertOwnedDirectory(join(owned, "nested"), owner, owner),
    /OWNERSHIP_REFUSED/,
  );
});

test("nineteen reviewed findings bind the complete migration including replacement protection", async () => {
  const reviewed = REVIEWED_BETA_MIGRATION_EXCEPTIONS.filter(
    (item) => item.migrationSha256,
  );
  assert.equal(reviewed.length, 19);
  const mutations = {
    "20260826135000_money01_caixa_zerado": ['"amountCents" <> 0', "true"],
    "20260922121000_retention_personal_classes": [
      "'PERSONAL_PROSPECT'",
      "'PERSONAL_PROSPECT', 'UNKNOWN'",
    ],
    "20260829160000_livro_do_repasse_do_canal": [
      '"channelOrderLinkId", "revision"',
      '"id", "revision"',
    ],
    "20260826160000_maquininha_pareada_por_filial": [
      'WHERE "active"',
      "WHERE true",
    ],
    "20260923150000_ifood_orders_production_grants": ["FOR SHARE;", ";"],
    // Dropping the transaction envelope reblocks all seven portal findings.
    "20260927180000_courier_portal_revision": [
      "BEGIN;\nSET LOCAL lock_timeout = '5s';",
      "SET LOCAL lock_timeout = '5s';",
    ],
    // RESTRICT -> CASCADE on the run FK reblocks the append-only pair.
    "20260927200000_recibo_da_corrida": [
      "ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;",
      "ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;",
    ],
  };
  for (const [migration, [needle, replacement]] of Object.entries(mutations)) {
    const path = `services/api/prisma/migrations/${migration}/migration.sql`;
    const sql = await readFile(join(process.cwd(), path), "utf8");
    assert.deepEqual(migrationPolicyFindings([{ path, sql }]), []);
    assert.deepEqual(
      migrationPolicyFindings([{ path, sql: sql.replace(/\r?\n/g, "\r\n") }]),
      [],
      "Windows checkout newlines do not alter migration identity",
    );
    assert.ok(sql.includes(needle));
    const findings = migrationPolicyFindings([
      { path, sql: sql.replace(needle, replacement) },
    ]);
    assert.equal(
      findings.length,
      reviewed.filter((item) => item.path === path).length,
      "Changing ADD/index reblocks the paired DROP/function even though their own statement bytes did not change",
    );
    assert.ok(
      migrationPolicyFindings([
        { path: path.replace("/migration.sql", "-renamed/migration.sql"), sql },
      ]).length > 0,
    );
  }
});

test("Entregas V3 exceptions are exactly the findings of the bytes the PG18 proof executed", async () => {
  const evidence = JSON.parse(
    await readFile(
      join(
        process.cwd(),
        "docs/releases/evidence/migration-entregas-v3-local-2026-09-27.json",
      ),
      "utf8",
    ),
  );
  assert.equal(evidence.schema, "mawall-migration-review/1");
  assert.equal(evidence.status, "LOCAL_MIGRATION_BEHAVIOR_VERIFIED");
  assert.equal(evidence.cleanup, "STOPPED_AND_REMOVED");
  assert.match(evidence.postgres, /PostgreSQL\) 18\./);
  assert.ok(evidence.checks.every((check) => check.status === "PASS"));
  for (const name of [
    "entregas-v3-n1-schema-from-committed-migration-history",
    "courier-portal-revision-additive-without-backfill-and-n1-writers",
    "courier-portal-revision-projection-columns-only-once-per-transaction",
    "courier-portal-revision-rollback-savepoint-and-dine-in-bill-emit-nothing",
    "courier-portal-revision-reassign-bumps-both-and-crossed-reassigns-commit",
    "courier-portal-revision-separate-events-cross-order-deadlock-boundary",
    "courier-portal-revision-idempotent-rerun-and-lock-timeout-rollback",
    "recibo-da-corrida-append-only-constraints-fk-and-old-writers",
    "recibo-da-corrida-late-failure-restores-prior-schema",
    "recibo-codigo-da-parada-online-index-single-statement-fail-closed",
    "entregas-v3-prisma-deploy-applies-original-migrations-once",
  ])
    assert.ok(
      evidence.checks.some((check) => check.name === name),
      `${name} must be in the proof`,
    );
  assert.equal(evidence.entregasV3PolicyEvaluation.status, "PASS");
  assert.equal(evidence.entregasV3PolicyEvaluation.findings, 0);
  const counts = {};
  for (const key of ["courierPortal", "receipt", "receiptCodeIndex"]) {
    const proven = evidence.migrations[key];
    const sql = await readFile(join(process.cwd(), proven.path), "utf8");
    assert.equal(
      createHash("sha256")
        .update(sql.replace(/\r\n/gu, "\n"), "utf8")
        .digest("hex"),
      proven.migrationSha256,
      `${key}: committed bytes are the bytes the proof executed`,
    );
    const raw = migrationPolicyFindings([
      { path: `${proven.path}#sem-excecao`, sql },
    ]).map(({ rule, statementSha256 }) => ({ rule, statementSha256 }));
    assert.deepEqual(raw, proven.statementFindingsWithoutExceptions);
    assert.deepEqual(
      REVIEWED_BETA_MIGRATION_EXCEPTIONS.filter(
        (exception) => exception.path === proven.path,
      ).map(({ rule, statementSha256, migrationSha256 }) => ({
        rule,
        statementSha256,
        migrationSha256,
      })),
      raw.map((finding) => ({
        ...finding,
        migrationSha256: proven.migrationSha256,
      })),
      `${key}: one exact exception per finding, never more`,
    );
    assert.deepEqual(migrationPolicyFindings([{ path: proven.path, sql }]), []);
    assert.deepEqual(proven.policyFindingsAtExecution, []);
    counts[key] = raw.length;
  }
  assert.deepEqual(counts, {
    courierPortal: 7,
    receipt: 2,
    receiptCodeIndex: 0,
  });
  // The online index stays ONE command (no transaction block around
  // CONCURRENTLY) and never IF NOT EXISTS (an invalid index must fail closed).
  const indexStatements = splitSqlStatements(
    await readFile(
      join(process.cwd(), evidence.migrations.receiptCodeIndex.path),
      "utf8",
    ),
  );
  assert.equal(indexStatements.length, 1);
  const index = classifyStatement(indexStatements[0]);
  assert.equal(index.rule, "create-index");
  assert.match(index.statement, /^CREATE INDEX CONCURRENTLY "/u);
  assert.doesNotMatch(index.statement, /IF NOT EXISTS/u);
  // Both transactional migrations keep exactly one BEGIN ... COMMIT envelope.
  for (const key of ["courierPortal", "receipt"]) {
    const rules = splitSqlStatements(
      await readFile(
        join(process.cwd(), evidence.migrations[key].path),
        "utf8",
      ),
    ).map((statement) => classifyStatement(statement));
    assert.equal(rules[0].statement, "BEGIN");
    assert.equal(rules.at(-1).statement, "COMMIT");
    assert.equal(
      rules.filter((entry) => entry.rule === "transaction-control").length,
      2,
    );
  }
});

test("terminal enum exceptions require a production hard-off even when configured true", async () => {
  const req = createRequire(join(process.cwd(), "services/api/package.json"));
  const ts = req("typescript");
  const source = await readFile(
    join(process.cwd(), "services/api/src/config/release-capabilities.ts"),
    "utf8",
  );
  const exports = {};
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText,
    { exports },
    { timeout: 1000 },
  );
  for (const flag of ["true", "false"])
    assert.equal(
      exports.resolveReleaseCapabilities({
        NODE_ENV: "production",
        TERMINAL_PAYMENTS: flag,
      }).TERMINAL_PAYMENTS,
      false,
    );
});

test("backfills with remaining preference, authority or replay concerns stay blocked", async () => {
  const cases = [
    ["20260826170000_pagar_antes_de_a_loja_ver", 1],
    ["20260826180000_pix_e_cartao_ja_vem_ligados", 2],
    ["20260827120000_pix_ligado_so_onde_ha_conta", 1],
    ["20260827140000_o_pedido_so_chega_depois_de_pago", 1],
    ["20260827160000_o_link_aceita_qualquer_valor", 1],
    ["20260829130000_pos_core_a_capability_do_produto", 1],
    ["20260919160000_delivery_code_waive_rbac", 2],
  ];
  for (const [migration, count] of cases) {
    const path = `services/api/prisma/migrations/${migration}/migration.sql`;
    const sql = await readFile(join(process.cwd(), path), "utf8");
    assert.equal(
      migrationPolicyFindings([{ path, sql }]).length,
      count,
      migration,
    );
  }
});
