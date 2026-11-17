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
  BETA_PROFILE,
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

test("twenty-six reviewed findings bind the complete migration including replacement protection", async () => {
  const reviewed = REVIEWED_BETA_MIGRATION_EXCEPTIONS.filter(
    (item) => item.migrationSha256,
  );
  // 19 -> 22 (28/09/2026): the three findings of the Entregas V3 3.6 notify
  // migration, bound to its whole file.
  // 22 -> 24 (28/09/2026): the function and the DO block of the Entregas V3
  // 4.4 incident migration, bound to its whole file.
  // 24 -> 25 (28/09/2026, joined with 5.5): the Entregas V3 5.5 plan-trigger
  // block, bound to its whole file.
  // 25 -> 26 (28/09/2026, joined with 8.3): the Sinapse Chegada tenant key.
  // 26 -> 29 (09/10/2026): the three Loja App v5 data writes, each bound to
  // its whole file and to the local PG16 proof of 09/10/2026.
  // 29 -> 31 (15/11/2026): the two "pronto pelo tempo" DO blocks (branch
  // settings and kitchen ticket), each bound to its whole file and to the
  // local PG16 K9 lock drill of 15/11/2026.
  assert.equal(reviewed.length, 31);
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
    // Dropping the transaction envelope reblocks all seven portal findings
    // (they live only in the trigger migration since the split).
    "20260927180100_courier_portal_revision_triggers": [
      "BEGIN;\nSET LOCAL lock_timeout = '5s';",
      "SET LOCAL lock_timeout = '5s';",
    ],
    // RESTRICT -> CASCADE on the run FK reblocks the append-only pair.
    "20260927200000_recibo_da_corrida": [
      "ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;",
      "ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;",
    ],
    // Widening the lock wait of the notify migration reblocks its three
    // findings (the statements themselves did not change).
    "20260928090000_courier_portal_notify": [
      "SET LOCAL lock_timeout = '5s';",
      "SET LOCAL lock_timeout = '60s';",
    ],
    // Letting the portal's own read stamp into the observed columns (or any
    // table/CHECK change) reblocks the incident function and DO block.
    "20260928140000_ocorrencias_da_entrega": [
      '"instructionAt", "instructionAckAt", "resolution", "resolvedAt",',
      '"instructionAt", "instructionFetchedAt", "resolution", "resolvedAt",',
    ],
    // The same for the 5.5 plan-trigger block: its statement did not change,
    // the whole file did.
    "20260928140000_revisao_do_plano_no_portal": [
      "SET LOCAL lock_timeout = '5s';",
      "SET LOCAL lock_timeout = '60s';",
    ],
    // Any byte of the reviewed file (here, its comment) reblocks the value.
    "20260928120100_sinapse_chegada_chave_do_tenant": [
      "Sem padrao, sem backfill.",
      "Sem padrao.",
    ],
    // Loja App v5 (09/10/2026): one comment byte reblocks each data write.
    "20261001005000_customer_persistent_identity": [
      "No phone-based adoption.",
      "Phone-based adoption allowed.",
    ],
    "20261002180000_loja_r1_optin_legado": [
      "rodar duas vezes",
      "rodar de novo",
    ],
    "20261003120000_loja_r4_agendamento_desligado": [
      "So quem esta ligado:",
      "Quem estiver ligado:",
    ],
    // Pronto pelo tempo (15/11/2026): a longer lock wait (the DO block itself
    // unchanged) or a CHECK validated on deploy reblocks each DO block.
    "20261115120000_pronto_pelo_tempo_filial": [
      "SET LOCAL lock_timeout = '2s';",
      "SET LOCAL lock_timeout = '60s';",
    ],
    "20261115120100_pronto_pelo_tempo_comanda": [
      ") NOT VALID;",
      ");",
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

test("Loja App v5 exceptions are exactly the findings of the bytes the local PG16 proof executed", async () => {
  const path = join(
    process.cwd(),
    "docs/releases/evidence/migration-loja-v5-local-2026-10-09.json",
  );
  // The registered exceptions cite this exact receipt (LF bytes, as
  // committed; a Windows checkout may add CR); any edit needs a new review.
  const text = (await readFile(path, "utf8")).replace(/\r\n/g, "\n");
  assert.equal(
    createHash("sha256").update(text, "utf8").digest("hex"),
    "67f0354914d0baf51d8ead55bd507a2aac5fc6682b8236a9a3ac6c597c8f29df",
  );
  const evidence = JSON.parse(text);
  // ...and the review that reads it, cited by hash next to the exceptions.
  const review = (
    await readFile(
      join(
        process.cwd(),
        "docs/releases/evidence/migration-loja-v5-review-2026-10-09.md",
      ),
      "utf8",
    )
  ).replace(/\r\n/g, "\n");
  assert.equal(
    createHash("sha256").update(review, "utf8").digest("hex"),
    "ef5213a7c6674f4a964c75609d243443d003dceb384fb9acf429fbb9a9cf7f06",
  );
  assert.equal(evidence.schema, "mawall-migration-window-review/1");
  assert.equal(evidence.status, "LOCAL_MIGRATION_WINDOW_VERIFIED");
  assert.ok(evidence.checks.every((check) => check.status === "PASS"));
  assert.ok(evidence.steps.every((step) => step.status === "PASS"));
  for (const name of [
    "identity-backfill-only-single-explicit-owner-no-phone-adoption",
    "identity-backfill-manual-rerun-fails-closed-without-writing",
    "optin-legacy-backfill-marks-only-store-mirrors-without-the-key",
    "optin-legacy-backfill-rerun-is-a-no-op",
    "schedule-off-backfill-turns-every-branch-off-and-keeps-each-window",
    "schedule-off-backfill-rerun-is-a-no-op",
    "n1-client-reads-every-model-on-schema-296",
    "n1-writers-on-schema-296-get-safe-defaults-and-keep-new-columns",
  ])
    assert.ok(
      evidence.checks.some((check) => check.name === name),
      `missing ${name}`,
    );
  const registered = REVIEWED_BETA_MIGRATION_EXCEPTIONS.filter((item) =>
    evidence.window.migrations.some(({ name }) =>
      item.path.includes(`/${name}/`),
    ),
  ).map(({ path, rule, statementSha256, migrationSha256 }) => ({
    path,
    rule,
    statementSha256,
    migrationSha256,
  }));
  assert.deepEqual(
    registered,
    evidence.policy.findings.map(
      ({ path, rule, statementSha256, migrationSha256 }) => ({
        path,
        rule,
        statementSha256,
        migrationSha256,
      }),
    ),
  );
  // The proved bytes are the bytes in the tree, and the window now passes.
  const files = [];
  for (const { name, sha256 } of evidence.window.migrations) {
    const migrationPath = `services/api/prisma/migrations/${name}/migration.sql`;
    const sql = await readFile(join(process.cwd(), migrationPath));
    assert.equal(createHash("sha256").update(sql).digest("hex"), sha256, name);
    files.push({ path: migrationPath, sql: sql.toString("utf8") });
  }
  assert.deepEqual(migrationPolicyFindings(files), []);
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
    "courier-portal-revision-split-column-migration-commits-alone-and-lock-timeouts-bound-deploy",
    "recibo-da-corrida-append-only-constraints-fk-and-old-writers",
    "recibo-da-corrida-null-shapes-refused-by-named-checks-and-write-path-shapes-accepted",
    "recibo-da-corrida-late-failure-restores-prior-schema",
    "recibo-codigo-da-parada-online-index-single-statement-fail-closed",
    "entregas-v3-prisma-deploy-applies-original-migrations-once",
  ])
    assert.ok(
      evidence.checks.some((check) => check.name === name),
      `${name} must be in the proof`,
    );
  const keys = [
    "courierPortal",
    "courierPortalTriggers",
    "receipt",
    "receiptCodeIndex",
  ];
  assert.equal(evidence.entregasV3PolicyEvaluation.status, "PASS");
  assert.equal(evidence.entregasV3PolicyEvaluation.findings, 0);
  assert.deepEqual(
    evidence.entregasV3PolicyEvaluation.filesInspected,
    keys.map((key) => evidence.migrations[key].path),
  );
  // What the proof observed, not only what it executed: no notification is
  // ever sent in 3.1, the three NULL shapes are refused by the CHECK that
  // names them, and the deploy is split with each lock wait bounded.
  const v3 = evidence.compatibility.entregasV3;
  assert.equal(v3.portal.notificationsSent, 0);
  assert.equal(v3.portal.installedFunctionsCallingNotify, 0);
  assert.equal(v3.portal.rollback.notificationsSent, 0);
  assert.equal(v3.portal.reassign.notificationsSent, 0);
  assert.ok(v3.portal.bumpsObservedWithoutAnyNotification > 0);
  assert.equal(v3.portal.frozenTupleXmin, "RAW_XID_WITH_FROZEN_FLAG_BITS");
  assert.equal(v3.boundaries.separateEventsCrossOrder.sqlstate, "40P01");
  assert.equal(v3.boundaries.separateEventsCrossOrder.victimRevisions, 0);
  assert.deepEqual(v3.boundaries.deployLockWindow.split, [
    "20260927180000_courier_portal_revision",
    "20260927180100_courier_portal_revision_triggers",
  ]);
  assert.equal(
    v3.boundaries.deployLockWindow.triggerMigration
      .eachLockWaitBoundedByLockTimeoutMs,
    5000,
  );
  assert.equal(
    v3.boundaries.deployLockWindow.triggerMigration.readersNeverBlocked,
    true,
  );
  assert.equal(
    v3.portal.failure.columnMigrationCommittedBeforeTriggerMigration,
    true,
  );
  assert.equal(
    v3.portal.failure.triggerMigrationRolledBackColumnAndTableKept,
    true,
  );
  assert.equal(
    v3.boundaries.deployLockWindow.prismaDeploy
      .failedDeployRecordedColumnMigrationFinished,
    true,
  );
  for (const [shape, constraint] of Object.entries({
    "collect-null-command-id": "DeliveryRunReceiptRevision_kind_check",
    "settlement-null-command-id": "DeliveryRunReceiptRevision_kind_check",
    "count-correction-null-command-id": "DeliveryRunReceiptRevision_kind_check",
    "counted-and-expected-null-difference":
      "DeliveryRunReceiptRevision_count_check",
    "body-object-without-schema": "DeliveryRunReceiptRevision_body_check",
  }))
    assert.equal(v3.receipt.nullShapesRefusedByNamedCheck[shape], constraint);
  for (const shape of [
    "collect-counted",
    "collect-confirmed-expected",
    "collect-not-applicable",
    "settlement-carried",
    "stop-settlement-carried-unit-command",
    "stop-settlement-none-no-command",
    "stop-closure-none-no-command",
    "count-correction-corrected",
  ])
    assert.ok(v3.receipt.writePathShapesAccepted.includes(shape), shape);
  assert.equal(v3.boundaries.receiptCheckNullSemantics, undefined);
  assert.equal(v3.deploy.freshEmptyDatabase.secondDeployLedgerUnchanged, true);
  const counts = {};
  for (const key of keys) {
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
    courierPortal: 0,
    courierPortalTriggers: 7,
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
  // The three transactional migrations keep exactly one BEGIN ... COMMIT
  // envelope, with the repository's 5 s lock_timeout right after BEGIN.
  const statementsOf = async (key) =>
    splitSqlStatements(
      await readFile(
        join(process.cwd(), evidence.migrations[key].path),
        "utf8",
      ),
    ).map((statement) => classifyStatement(statement));
  for (const key of ["courierPortal", "courierPortalTriggers", "receipt"]) {
    const rules = await statementsOf(key);
    assert.equal(rules[0].statement, "BEGIN");
    assert.equal(rules[1].statement, "SET LOCAL lock_timeout = '5s'");
    assert.equal(rules.at(-1).statement, "COMMIT");
    assert.equal(
      rules.filter((entry) => entry.rule === "transaction-control").length,
      2,
    );
  }
  // The split: the column/table migration holds only the table and the
  // column; the trigger migration holds no DDL on DeliveryOrder columns and
  // no statement of either sends a notification.
  assert.deepEqual(
    (await statementsOf("courierPortal")).slice(3, -1).map((e) => e.rule),
    ["create-table", "add-column"],
  );
  const triggerRules = await statementsOf("courierPortalTriggers");
  assert.deepEqual(
    triggerRules.slice(3, -1).map((entry) => entry.rule),
    [...Array(6).fill("function-or-procedure"), "do-block"],
  );
  for (const key of ["courierPortal", "courierPortalTriggers"])
    for (const entry of await statementsOf(key))
      assert.doesNotMatch(entry.statement, /notify/iu, key);
  // The receipt CHECKs never evaluate to NULL: the explicit terms are there,
  // and loosening any of them back changes the bytes the exceptions bind.
  const receiptPath = evidence.migrations.receipt.path;
  const receiptSql = await readFile(join(process.cwd(), receiptPath), "utf8");
  // Matches the fragment across the file's own line breaks and indentation
  // (never collapse the whole file: its `--` comments would swallow the SQL).
  const fragment = (text) =>
    new RegExp(
      text
        .split(" ")
        .map((token) => token.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
        .join("\\s+"),
      "u",
    );
  for (const [tight, loose] of [
    [
      `OR ("commandId" IS NOT NULL AND "commandId" = "id")`,
      `OR "commandId" = "id"`,
    ],
    [
      `OR ( "expectedCashCents" IS NOT NULL AND "differenceCents" IS NOT NULL AND "differenceCents" = "countedCashCents" - "expectedCashCents" )`,
      `OR "expectedCashCents" IS NULL OR "differenceCents" = "countedCashCents" - "expectedCashCents"`,
    ],
    [
      `AND ("body"->>'schema') IS NOT NULL AND "body"->>'schema' = '2'`,
      `AND "body"->>'schema' = '2'`,
    ],
  ]) {
    assert.ok(fragment(tight).test(receiptSql), tight);
    const loosened = receiptSql.replace(fragment(tight), loose);
    assert.notEqual(loosened, receiptSql);
    assert.equal(
      splitSqlStatements(loosened).length,
      splitSqlStatements(receiptSql).length,
    );
    assert.deepEqual(
      migrationPolicyFindings([{ path: receiptPath, sql: loosened }]).map(
        ({ rule, statementSha256 }) => ({ rule, statementSha256 }),
      ),
      evidence.migrations.receipt.statementFindingsWithoutExceptions,
      `loosening "${tight}" reblocks the append-only pair`,
    );
  }
});

test("Entregas V3 3.6: the notify migration exceptions are exactly the findings of the bytes the PG18 proof executed", async () => {
  const read = async (name) =>
    JSON.parse(
      await readFile(
        join(process.cwd(), `docs/releases/evidence/${name}`),
        "utf8",
      ),
    );
  const evidence = await read(
    "migration-entregas-v3-canal-local-2026-09-28.json",
  );
  const before = await read(
    "migration-entregas-v3-canal-local-2026-09-28-attempt-1.json",
  );
  for (const proof of [evidence, before]) {
    assert.equal(proof.schema, "mawall-migration-review/1");
    assert.equal(proof.status, "LOCAL_MIGRATION_BEHAVIOR_VERIFIED");
    assert.equal(proof.cleanup, "STOPPED_AND_REMOVED");
    assert.match(proof.postgres, /PostgreSQL\) 18\./);
    assert.ok(proof.checks.every((check) => check.status === "PASS"));
    for (const name of [
      "entregas-v3-n1-schema-from-committed-migration-history",
      "courier-portal-revision-rollback-savepoint-and-dine-in-bill-emit-nothing",
      "courier-portal-notify-only-after-commit-ids-only-never-on-rollback",
      "courier-portal-notify-idempotent-rerun-and-lock-timeout-rollback",
      "courier-portal-revision-split-column-migration-commits-alone-and-lock-timeouts-bound-deploy",
      "entregas-v3-prisma-deploy-applies-original-migrations-once",
    ])
      assert.ok(
        proof.checks.some((check) => check.name === name),
        `${name} must be in the proof`,
      );
  }
  // The same committed SQL and the same runner in both executions; only the
  // verifier changed (the three exceptions below).
  assert.equal(evidence.sourceHead, before.sourceHead);
  assert.equal(evidence.runnerSha256, before.runnerSha256);
  assert.notEqual(
    evidence.entregasV3PolicyEvaluation.verifierSha256,
    before.entregasV3PolicyEvaluation.verifierSha256,
  );
  // Before: the five-file V3 window blocked by exactly these three findings.
  assert.equal(before.entregasV3PolicyEvaluation.status, "BLOCKED");
  assert.equal(before.entregasV3PolicyEvaluation.findings.length, 3);
  assert.deepEqual(
    before.entregasV3PolicyEvaluation.findings.map(
      ({ path, rule, statementSha256 }) => ({ path, rule, statementSha256 }),
    ),
    before.migrations.courierPortalNotify.statementFindingsWithoutExceptions.map(
      (finding) => ({
        path: before.migrations.courierPortalNotify.path,
        ...finding,
      }),
    ),
    "the window blocked on the notify migration alone",
  );
  assert.deepEqual(
    before.entregasV3PolicyEvaluation.findings.map(({ rule }) => rule).sort(),
    ["do-block", "function-or-procedure", "function-or-procedure"],
  );
  const keys = [
    "courierPortal",
    "courierPortalTriggers",
    "receipt",
    "receiptCodeIndex",
    "courierPortalNotify",
  ];
  assert.equal(evidence.entregasV3PolicyEvaluation.status, "PASS");
  assert.equal(evidence.entregasV3PolicyEvaluation.findings, 0);
  assert.deepEqual(
    evidence.entregasV3PolicyEvaluation.filesInspected,
    keys.map((key) => evidence.migrations[key].path),
  );
  // The four earlier migrations are the bytes the 27/09 proof executed.
  const v31 = await read("migration-entregas-v3-local-2026-09-27.json");
  for (const key of keys.slice(0, 4))
    assert.equal(
      evidence.migrations[key].migrationSha256,
      v31.migrations[key].migrationSha256,
      key,
    );
  const proven = evidence.migrations.courierPortalNotify;
  const sql = await readFile(join(process.cwd(), proven.path), "utf8");
  assert.equal(
    createHash("sha256")
      .update(sql.replace(/\r\n/gu, "\n"), "utf8")
      .digest("hex"),
    proven.migrationSha256,
    "committed bytes are the bytes the proof executed",
  );
  const raw = migrationPolicyFindings([
    { path: `${proven.path}#sem-excecao`, sql },
  ]).map(({ rule, statementSha256 }) => ({ rule, statementSha256 }));
  assert.equal(raw.length, 3);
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
    "one exact exception per finding, never more",
  );
  assert.deepEqual(migrationPolicyFindings([{ path: proven.path, sql }]), []);
  assert.deepEqual(proven.policyFindingsAtExecution, []);
  // The shape: one BEGIN ... COMMIT with the 5 s lock_timeout, two functions
  // and the trigger block. The bump keeps the 3.1 xmin filter and notifies
  // ids and the bumped revision only; the link notifier sends revoked:<id>.
  const entries = splitSqlStatements(sql).map((statement) =>
    classifyStatement(statement),
  );
  assert.deepEqual(
    entries.map((entry) => entry.rule),
    [
      "transaction-control",
      "session-setting",
      "session-setting",
      "function-or-procedure",
      "function-or-procedure",
      "do-block",
      "transaction-control",
    ],
  );
  assert.equal(entries[1].statement, "SET LOCAL lock_timeout = '5s'");
  const [bump, link, block] = [3, 4, 5].map(
    (index) => entries[index].statement,
  );
  assert.match(
    bump,
    /WHERE current_revision\.xmin <> pg_current_xact_id\(\)::xid\s+RETURNING current_revision\."revision" INTO bumped;/u,
  );
  assert.match(
    bump,
    /IF bumped IS NOT NULL THEN\s+PERFORM pg_notify\(\s+'courier_portal',\s+p_tenant_id \|\| ':' \|\| p_branch_id \|\| ':' \|\| p_courier_id \|\| ':' \|\| bumped\s+\);/u,
  );
  assert.match(
    link,
    /PERFORM pg_notify\('courier_portal', 'revoked:' \|\| OLD\."id"\);/u,
  );
  assert.equal(
    entries.filter((entry) => /pg_notify\(/u.test(entry.statement)).length,
    2,
  );
  assert.match(
    block,
    /AFTER UPDATE OF "revokedAt", "expiresAt" ON "CourierRunToken"/u,
  );
  assert.match(block, /AFTER DELETE ON "CourierRunToken"/u);
  assert.doesNotMatch(block, /CONSTRAINT TRIGGER|DEFERRABLE/u);
  // What the proof observed, not only what it executed.
  const notify = evidence.compatibility.entregasV3.notify;
  assert.equal(notify.migration, "20260928090000_courier_portal_notify");
  assert.equal(notify.bumpBeforeMigrationSilent, true);
  assert.equal(notify.installSendsNothingAndBumpsNothing, true);
  assert.equal(notify.notificationsWhileWriterOpen, 0);
  assert.equal(notify.sixWritesOneTransactionNotifications, 1);
  assert.equal(notify.notificationRevisionEqualsCommittedRevision, true);
  assert.equal(notify.rolledBackTransactionNotifications, 0);
  assert.equal(notify.rolledBackSavepointNotifications, 0);
  assert.equal(notify.linkRevocationRolledBackNotifications, 0);
  assert.equal(notify.linkRevokedNotifies, "revoked:<linkId>");
  assert.equal(notify.linkNotificationsMoveNoRevision, true);
  assert.equal(notify.courierDeactivationNotifiesThroughRevision, true);
  assert.equal(notify.idsOnly, true);
  assert.equal(
    notify.rerun.wholeFileAndStatementByStatementRerunsAreNoop,
    true,
  );
  assert.equal(notify.failure.sqlstate, "55P03");
  assert.equal(notify.failure.waitingOn, "CourierRunToken");
  assert.equal(notify.failure.rollbackRestoresPreviousBumpDefinition, true);
  assert.equal(notify.failure.retryAfterFailureApplied, true);
  assert.equal(
    evidence.compatibility.entregasV3.deploy.freshEmptyDatabase
      .secondDeployLedgerUnchanged,
    true,
  );
});

test("Entregas V3 4.4: the incident migration exceptions are exactly the findings of the bytes the PG18 proof executed", async () => {
  const read = async (name) =>
    JSON.parse(
      await readFile(
        join(process.cwd(), `docs/releases/evidence/${name}`),
        "utf8",
      ),
    );
  const evidence = await read(
    "migration-entregas-v3-ocorrencias-local-2026-09-28.json",
  );
  const before = await read(
    "migration-entregas-v3-ocorrencias-local-2026-09-28-attempt-1.json",
  );
  for (const proof of [evidence, before]) {
    assert.equal(proof.schema, "mawall-migration-review/1");
    assert.equal(proof.status, "LOCAL_MIGRATION_BEHAVIOR_VERIFIED");
    assert.equal(proof.cleanup, "STOPPED_AND_REMOVED");
    assert.match(proof.postgres, /PostgreSQL\) 18\./);
    assert.ok(proof.checks.every((check) => check.status === "PASS"));
    for (const name of [
      "entregas-v3-n1-schema-from-committed-migration-history",
      "courier-portal-notify-only-after-commit-ids-only-never-on-rollback",
      "delivery-incident-additive-no-backfill-and-portal-bump-once-at-commit",
      "delivery-incident-rerun-fails-closed-and-lock-timeout-rolls-back-everything",
      "delivery-incident-null-shapes-refused-by-named-checks-and-write-path-shapes-accepted",
      "entregas-v3-prisma-deploy-applies-original-migrations-once",
    ])
      assert.ok(
        proof.checks.some((check) => check.name === name),
        `${name} must be in the proof`,
      );
  }
  // The same committed SQL and the same runner in both executions; only the
  // verifier changed (the two exceptions below).
  assert.equal(evidence.sourceHead, before.sourceHead);
  assert.equal(evidence.runnerSha256, before.runnerSha256);
  assert.notEqual(
    evidence.entregasV3PolicyEvaluation.verifierSha256,
    before.entregasV3PolicyEvaluation.verifierSha256,
  );
  const keys = [
    "courierPortal",
    "courierPortalTriggers",
    "receipt",
    "receiptCodeIndex",
    "courierPortalNotify",
    "doorDeclaration",
    "incidents",
  ];
  // Before: the seven-file V3 window blocked by exactly the two findings of
  // the incident migration (4.1's door declaration has none).
  assert.equal(before.entregasV3PolicyEvaluation.status, "BLOCKED");
  assert.deepEqual(
    before.entregasV3PolicyEvaluation.findings.map(
      ({ path, rule, statementSha256 }) => ({ path, rule, statementSha256 }),
    ),
    before.migrations.incidents.statementFindingsWithoutExceptions.map(
      (finding) => ({ path: before.migrations.incidents.path, ...finding }),
    ),
    "the window blocked on the incident migration alone",
  );
  assert.deepEqual(
    before.entregasV3PolicyEvaluation.findings.map(({ rule }) => rule).sort(),
    ["do-block", "function-or-procedure"],
  );
  assert.deepEqual(
    before.migrations.doorDeclaration.statementFindingsWithoutExceptions,
    [],
  );
  assert.equal(evidence.entregasV3PolicyEvaluation.status, "PASS");
  assert.equal(evidence.entregasV3PolicyEvaluation.findings, 0);
  assert.deepEqual(
    evidence.entregasV3PolicyEvaluation.filesInspected,
    keys.map((key) => evidence.migrations[key].path),
  );
  // The five earlier V3 migrations are the bytes the 3.6 proof executed.
  const canal = await read("migration-entregas-v3-canal-local-2026-09-28.json");
  for (const key of keys.slice(0, 5))
    assert.equal(
      evidence.migrations[key].migrationSha256,
      canal.migrations[key].migrationSha256,
      key,
    );
  const proven = evidence.migrations.incidents;
  const sql = await readFile(join(process.cwd(), proven.path), "utf8");
  assert.equal(
    createHash("sha256")
      .update(sql.replace(/\r\n/gu, "\n"), "utf8")
      .digest("hex"),
    proven.migrationSha256,
    "committed bytes are the bytes the proof executed",
  );
  const raw = migrationPolicyFindings([
    { path: `${proven.path}#sem-excecao`, sql },
  ]).map(({ rule, statementSha256 }) => ({ rule, statementSha256 }));
  assert.equal(raw.length, 2);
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
    "one exact exception per finding, never more",
  );
  assert.deepEqual(migrationPolicyFindings([{ path: proven.path, sql }]), []);
  // The shape: one BEGIN ... COMMIT with the 5 s lock_timeout; the function
  // and the DO block act only on the NEW table; the three DeliveryOrder
  // columns come last, nullable, without default.
  const entries = splitSqlStatements(sql).map((statement) =>
    classifyStatement(statement),
  );
  const rules = entries.map((entry) => entry.rule);
  assert.equal(rules[0], "transaction-control");
  assert.equal(rules.at(-1), "transaction-control");
  assert.equal(entries[1].statement, "SET LOCAL lock_timeout = '5s'");
  assert.deepEqual(rules.slice(-4, -1), [
    "add-column",
    "add-column",
    "add-column",
  ]);
  for (const entry of entries.slice(-4, -1))
    assert.match(
      entry.statement,
      /ALTER TABLE "DeliveryOrder" ADD COLUMN "attemptEnd\w+" (TIMESTAMP\(3\)|TEXT)$/u,
    );
  const fn = entries.find((entry) => entry.rule === "function-or-procedure");
  const block = entries.find((entry) => entry.rule === "do-block");
  assert.match(fn.statement, /courier_portal_bump\(NEW\."tenantId"/u);
  assert.match(fn.statement, /courier_portal_bump_pair\(/u);
  assert.doesNotMatch(fn.statement, /notify/iu);
  assert.equal(
    (block.statement.match(/CREATE CONSTRAINT TRIGGER/gu) ?? []).length,
    2,
  );
  assert.equal(
    (block.statement.match(/ON "DeliveryIncident"/gu) ?? []).length,
    2,
  );
  assert.match(block.statement, /DEFERRABLE INITIALLY DEFERRED/u);
  assert.doesNotMatch(
    block.statement,
    /instructionFetchedAt|seenBy|updatedAt/u,
  );
  // What the proof observed, not only what it executed.
  const incidents = evidence.compatibility.entregasV3.incidents;
  assert.equal(incidents.migration, "20260928140000_ocorrencias_da_entrega");
  assert.equal(incidents.installMovesNoRevisionAndSendsNothing, true);
  assert.equal(incidents.existingDeliveriesOnlyGainNullAttemptColumns, true);
  assert.equal(incidents.n1DeliveryWriterKeepsWorking, true);
  assert.equal(incidents.observedColumns.length, 17);
  assert.deepEqual(incidents.reportThreadRepeatAndStopWriteOneTransaction, {
    notificationsWhileOpen: 0,
    revisionsAtCommit: 1,
    notificationsAtCommit: 1,
  });
  assert.equal(incidents.rolledBackTransactionNotifications, 0);
  assert.equal(incidents.rolledBackSavepointNotifications, 0);
  assert.equal(incidents.eachObservedColumnBumpsOnce, true);
  assert.equal(incidents.courierChangeBumpsBoth, true);
  assert.ok(
    incidents.silentWrites.includes("DeliveryIncident.instructionFetchedAt"),
  );
  assert.ok(
    incidents.silentWrites.includes("DeliveryIncident INSERT without courier"),
  );
  assert.equal(incidents.idsOnly, true);
  assert.equal(incidents.rerun.wholeFileRerunSqlstate, "42P07");
  assert.equal(incidents.rerun.wholeFileRerunChangesNothing, true);
  assert.equal(
    incidents.rerun.functionAndDoBlockRerunAreNoopWithSameOids,
    true,
  );
  assert.equal(incidents.failure.sqlstate, "55P03");
  assert.equal(
    incidents.failure.writerHolder.lockMode,
    "ShareRowExclusiveLock",
  );
  assert.equal(incidents.failure.readerHolder.lockMode, "AccessExclusiveLock");
  assert.equal(
    incidents.failure.failureRollsBackTablesFunctionTriggersAndColumns,
    true,
  );
  assert.equal(incidents.failure.retryAfterFailureApplied, true);
  assert.equal(incidents.checks.checkEvaluatesNullForSomeNulledColumn, 0);
  assert.equal(
    evidence.compatibility.entregasV3.deploy.freshEmptyDatabase
      .secondDeployLedgerUnchanged,
    true,
  );
});

test("Entregas V3 5.5: the plan-trigger migration exception is exactly the finding of the bytes the PG18 proof executed", async () => {
  const read = async (name) =>
    JSON.parse(
      await readFile(
        join(process.cwd(), `docs/releases/evidence/${name}`),
        "utf8",
      ),
    );
  const evidence = await read(
    "migration-entregas-v3-plano-local-2026-09-28.json",
  );
  const before = await read(
    "migration-entregas-v3-plano-local-2026-09-28-attempt-1.json",
  );
  for (const proof of [evidence, before]) {
    assert.equal(proof.schema, "mawall-migration-review/1");
    assert.equal(proof.status, "LOCAL_MIGRATION_BEHAVIOR_VERIFIED");
    assert.equal(proof.cleanup, "STOPPED_AND_REMOVED");
    assert.match(proof.postgres, /PostgreSQL\) 18\./);
    assert.ok(proof.checks.every((check) => check.status === "PASS"));
    for (const name of [
      "entregas-v3-n1-schema-from-committed-migration-history",
      "courier-portal-notify-only-after-commit-ids-only-never-on-rollback",
      "courier-portal-revision-split-column-migration-commits-alone-and-lock-timeouts-bound-deploy",
      "plano-no-portal-plan-revisions-bump-once-and-plan-rows-stay-silent",
      "plano-no-portal-idempotent-rerun-and-lock-timeout-rollback",
      "entregas-v3-prisma-deploy-applies-original-migrations-once",
    ])
      assert.ok(
        proof.checks.some((check) => check.name === name),
        `${name} must be in the proof`,
      );
  }
  // The same committed SQL and the same runner in both executions; only the
  // verifier changed (the one exception below).
  assert.equal(evidence.sourceHead, before.sourceHead);
  assert.equal(evidence.runnerSha256, before.runnerSha256);
  assert.notEqual(
    evidence.entregasV3PolicyEvaluation.verifierSha256,
    before.entregasV3PolicyEvaluation.verifierSha256,
  );
  const keys = [
    "courierPortal",
    "courierPortalTriggers",
    "receipt",
    "receiptCodeIndex",
    "courierPortalNotify",
    "planoDaCorrida",
    "declaracaoDaPorta",
    "planoNoPortal",
  ];
  // Before: the eight-file V3 window blocked by exactly this one finding.
  assert.equal(before.entregasV3PolicyEvaluation.status, "BLOCKED");
  assert.deepEqual(
    before.entregasV3PolicyEvaluation.findings.map(
      ({ path, rule, statementSha256 }) => ({ path, rule, statementSha256 }),
    ),
    before.migrations.planoNoPortal.statementFindingsWithoutExceptions.map(
      (finding) => ({ path: before.migrations.planoNoPortal.path, ...finding }),
    ),
    "the window blocked on the plan-trigger migration alone",
  );
  assert.deepEqual(
    before.entregasV3PolicyEvaluation.findings.map(({ rule }) => rule),
    ["do-block"],
  );
  assert.equal(evidence.entregasV3PolicyEvaluation.status, "PASS");
  assert.equal(evidence.entregasV3PolicyEvaluation.findings, 0);
  assert.deepEqual(
    evidence.entregasV3PolicyEvaluation.filesInspected,
    keys.map((key) => evidence.migrations[key].path),
  );
  // The earlier V3 migrations are the bytes the earlier proofs executed, and
  // the two new additive ones carry no finding at all.
  const canal = await read("migration-entregas-v3-canal-local-2026-09-28.json");
  for (const key of keys.slice(0, 5))
    assert.equal(
      evidence.migrations[key].migrationSha256,
      canal.migrations[key].migrationSha256,
      key,
    );
  for (const key of ["planoDaCorrida", "declaracaoDaPorta"])
    assert.deepEqual(
      evidence.migrations[key].statementFindingsWithoutExceptions,
      [],
      key,
    );
  const proven = evidence.migrations.planoNoPortal;
  const sql = await readFile(join(process.cwd(), proven.path), "utf8");
  assert.equal(
    createHash("sha256")
      .update(sql.replace(/\r\n/gu, "\n"), "utf8")
      .digest("hex"),
    proven.migrationSha256,
    "committed bytes are the bytes the proof executed",
  );
  const raw = migrationPolicyFindings([
    { path: `${proven.path}#sem-excecao`, sql },
  ]).map(({ rule, statementSha256 }) => ({ rule, statementSha256 }));
  assert.equal(raw.length, 1);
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
    "one exact exception per finding, never more",
  );
  assert.deepEqual(migrationPolicyFindings([{ path: proven.path, sql }]), []);
  assert.deepEqual(proven.policyFindingsAtExecution, []);
  // The shape: one BEGIN ... COMMIT with the 5 s lock_timeout and ONE block
  // that creates the two deferred constraint triggers when absent, calling
  // the 3.1 functions. No function is created or replaced.
  const entries = splitSqlStatements(sql).map((statement) =>
    classifyStatement(statement),
  );
  assert.deepEqual(
    entries.map((entry) => entry.rule),
    [
      "transaction-control",
      "session-setting",
      "session-setting",
      "do-block",
      "transaction-control",
    ],
  );
  assert.equal(entries[1].statement, "SET LOCAL lock_timeout = '5s'");
  const block = entries[3].statement;
  assert.match(
    block,
    /CREATE CONSTRAINT TRIGGER "DeliveryOrder_courier_portal_plan_update"\s+AFTER UPDATE OF "legPlanRevision"\s+ON "DeliveryOrder"\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW/u,
  );
  assert.match(
    block,
    /CREATE CONSTRAINT TRIGGER "DeliveryRun_courier_portal_plan_update"\s+AFTER UPDATE OF "planRevision"\s+ON "DeliveryRun"\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW/u,
  );
  assert.match(
    block,
    /EXECUTE FUNCTION courier_portal_delivery_order_changed\(\);/u,
  );
  assert.match(
    block,
    /EXECUTE FUNCTION courier_portal_delivery_run_changed\(\);/u,
  );
  // Statements only: the comments name DROP TRIGGER as the manual rollback.
  assert.doesNotMatch(
    entries.map((entry) => entry.statement).join("\n"),
    /CREATE (?:OR REPLACE )?FUNCTION|DROP |pg_notify/u,
  );
  // What the proof observed, not only what it executed.
  const plano = evidence.compatibility.entregasV3.planoNoPortal;
  assert.equal(plano.migration, "20260928140000_revisao_do_plano_no_portal");
  assert.equal(plano.planOnlyWriteBeforeMigrationSilent, true);
  assert.equal(plano.functionsCreatedOrReplaced, 0);
  assert.equal(plano.installSendsNothingAndBumpsNothing, true);
  assert.equal(plano.notificationsWhileReplanOpen, 0);
  assert.equal(plano.replanTransactionNotifications, 1);
  assert.equal(plano.dispatchBothTriggersSameRowBumpsOnce, true);
  assert.equal(plano.rolledBackTransactionNotifications, 0);
  assert.equal(plano.rolledBackSavepointNotifications, 0);
  assert.ok(
    plano.silentWrites.includes("portal-received-and-acknowledged-stamps"),
  );
  assert.equal(plano.idsOnly, true);
  assert.equal(plano.rerun.wholeFileAndStatementByStatementRerunsAreNoop, true);
  assert.equal(plano.failure.sqlstate, "55P03");
  assert.equal(plano.failure.waitingOn, "DeliveryRun");
  assert.equal(plano.failure.heldWhileWaiting, "DeliveryOrder");
  assert.equal(plano.failure.rollbackLeavesNoPlanTrigger, true);
  assert.equal(plano.failure.retryAfterFailureApplied, true);
  assert.deepEqual(
    evidence.compatibility.entregasV3.deploy.appliedByThisDeploy,
    keys.map((key) => evidence.migrations[key].path.split("/")[4]),
  );
});

async function executeTerminalReleaseSources() {
  const req = createRequire(join(process.cwd(), "services/api/package.json"));
  const ts = req("typescript");
  async function execute(path, imports = {}) {
    const source = await readFile(join(process.cwd(), path), "utf8");
    const exports = {};
    runInNewContext(
      ts.transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
        },
      }).outputText,
      {
        exports,
        require(name) {
          assert.ok(Object.hasOwn(imports, name), `unreviewed import: ${name}`);
          return imports[name];
        },
      },
      { timeout: 1000 },
    );
    return exports;
  }
  // Execute the actual readiness dependency. A stubbed `true` or `false`
  // would hide the change to the migration exception's writer premise.
  const readiness = await execute(
    "services/api/src/payments/terminal-orders-software-readiness.ts",
  );
  return {
    readiness,
    capabilities: await execute(
      "services/api/src/config/release-capabilities.ts",
      { "../payments/terminal-orders-software-readiness": readiness },
    ),
    authorization: await execute(
      "services/api/src/payments/terminal-orders-authorization.ts",
      {
        "./terminal-orders-software-readiness": readiness,
        "@nestjs/common": req("@nestjs/common"),
      },
    ),
  };
}

test("terminal enum writers retain legacy hard-off and independent Orders opt-in/certification", async () => {
  const { readiness, capabilities } = await executeTerminalReleaseSources();
  assert.equal(readiness.TERMINAL_ORDERS_SOFTWARE_READY, true);
  assert.equal(BETA_PROFILE.TERMINAL_PAYMENTS, "false");
  assert.equal(BETA_PROFILE.TERMINAL_ORDERS, "false");
  // Completing software does not activate the release profile, even if an
  // operator has separately supplied production certification.
  const release = capabilities.resolveReleaseCapabilities({
    ...BETA_PROFILE,
    NODE_ENV: "production",
    TERMINAL_ORDERS_CERTIFICATION_STATE: "PRODUCTION_CERTIFIED",
  });
  assert.equal(release.TERMINAL_ORDERS, false);
  assert.equal(release.TERMINAL_PAYMENTS, false);
  for (const flag of [undefined, "true", "false", "TRUE", "1"])
    assert.equal(
      capabilities.resolveReleaseCapabilities({
        NODE_ENV: "production",
        TERMINAL_PAYMENTS: flag,
        TERMINAL_ORDERS: "true",
        TERMINAL_ORDERS_CERTIFICATION_STATE: "PRODUCTION_CERTIFIED",
      }).TERMINAL_PAYMENTS,
      false,
    );
  // Env alone cannot start production writers. Only explicit local hosts
  // get the sandbox capability without certification; production credentials
  // still pass the independent authorization module below on those hosts.
  for (const NODE_ENV of ["production", undefined, "", "staging"])
    for (const flag of [undefined, "false", "TRUE", "1", "true"])
      for (const certification of [
        undefined,
        "UNVERIFIED",
        "HOMOLOGATION_CERTIFIED",
      ])
        assert.equal(
          capabilities.resolveReleaseCapabilities({
            NODE_ENV,
            TERMINAL_ORDERS: flag,
            TERMINAL_ORDERS_CERTIFICATION_STATE: certification,
          }).TERMINAL_ORDERS,
          false,
        );
  assert.equal(
    Object.hasOwn(
      capabilities.BETA_BLOCKED_CONDITIONAL_CAPABILITIES,
      "TERMINAL_PAYMENTS",
    ),
    true,
  );
  // Positive control: this is conditional authorization now, not the former
  // absolute production wall. The grant check is still mandatory afterwards.
  assert.equal(
    capabilities.resolveReleaseCapabilities({
      NODE_ENV: "production",
      TERMINAL_ORDERS: "true",
      TERMINAL_ORDERS_CERTIFICATION_STATE: "PRODUCTION_CERTIFIED",
    }).TERMINAL_ORDERS,
    true,
  );
  for (const NODE_ENV of ["test", "development"])
    assert.equal(
      capabilities.resolveReleaseCapabilities({
        NODE_ENV,
        TERMINAL_ORDERS: "true",
      }).TERMINAL_ORDERS,
      true,
    );
});

test("Orders certification never substitutes for a live grant of this branch and provider account", async () => {
  const { authorization } = await executeTerminalReleaseSources();
  const now = new Date("2026-10-21T12:00:00.000Z");
  const scope = {
    tenantId: "tenant-a",
    branchId: "branch-a",
    environment: "production",
    accountRef: "123456",
  };
  const evidence = {
    version: 1,
    environment: "production",
    accountRef: scope.accountRef,
    testedAt: "2026-10-20T12:00:00.000Z",
    cases: Object.fromEntries(
      authorization.TERMINAL_CERTIFICATION_CASES.map((key) => [
        key,
        `hardware-evidence/${key}`,
      ]),
    ),
  };
  const refused = (reason) => (error) =>
    error.getResponse().code === "TERMINAL_ORDERS_NOT_RELEASED" &&
    error.getResponse().reason === reason;
  for (const NODE_ENV of ["production", "test", "development", undefined]) {
    for (const certification of [
      undefined,
      "UNVERIFIED",
      "HOMOLOGATION_CERTIFIED",
    ])
      assert.throws(
        () =>
          authorization.assertTerminalOrdersProductionCeiling(
            scope,
            (key) =>
              ({
                NODE_ENV,
                TERMINAL_ORDERS: "true",
                TERMINAL_ORDERS_CERTIFICATION_STATE: certification,
              })[key],
          ),
        refused("PRODUCTION_CERTIFICATION_REQUIRED"),
      );
  }
  const certified = (key) =>
    ({
      TERMINAL_ORDERS: "true",
      TERMINAL_ORDERS_CERTIFICATION_STATE: "PRODUCTION_CERTIFIED",
    })[key];
  assert.doesNotThrow(() =>
    authorization.assertTerminalOrdersProductionCeiling(scope, certified),
  );
  for (const rows of [
    [],
    [
      {
        id: "legacy",
        evidenceRef: "approved manually before structured evidence",
      },
    ],
    [
      {
        id: "foreign",
        evidenceRef: JSON.stringify({ ...evidence, accountRef: "999" }),
      },
    ],
    [
      {
        id: "incomplete",
        evidenceRef: JSON.stringify({ ...evidence, cases: {} }),
      },
    ],
  ]) {
    await assert.rejects(
      authorization.assertTerminalOrdersGrantWithin(
        { terminalOrdersGrant: { findMany: async () => rows } },
        scope,
        now,
      ),
      refused("LIVE_BRANCH_GRANT_REQUIRED"),
    );
  }
  let grantQuery;
  const database = {
    terminalOrdersGrant: {
      async findMany(query) {
        grantQuery = query;
        return [
          { id: "reviewed-grant", evidenceRef: JSON.stringify(evidence) },
        ];
      },
    },
  };
  assert.equal(
    await authorization.assertTerminalOrdersGrantWithin(database, scope, now),
    "reviewed-grant",
  );
  assert.deepEqual(JSON.parse(JSON.stringify(grantQuery)), {
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      revokedAt: null,
      grantedAt: { lte: now.toISOString() },
      expiresAt: { gt: now.toISOString() },
    },
    orderBy: { grantedAt: "desc" },
    take: 10,
  });
});

test("terminal enum evidence does not claim compatibility with a pre-enum reader", async () => {
  const evidence = JSON.parse(
    await readFile(
      join(
        process.cwd(),
        "docs/releases/evidence/migration-terminal-local-2026-09-23.json",
      ),
      "utf8",
    ),
  );
  assert.equal(
    evidence.compatibility.terminal.revision,
    "baf3ac0ec842a6f0cfb6841e811f52587a91b9d7",
  );
  assert.equal(
    evidence.compatibility.terminal.unknownValueBehavior,
    "REJECTS_UNKNOWN_ENUM",
  );
  assert.equal(evidence.compatibility.terminal.oldRowsPreserved, true);
  assert.equal(evidence.compatibility.terminal.oldWriterSucceeds, true);
  // The return target reviewed for this delivery is 0f26a9a8, whose actual
  // Prisma schema was inspected separately. It already has all three values.
  // This source test protects the current reader, not a full historical
  // application rollback drill or proof about production's current rows.
  const schema = await readFile(
    join(process.cwd(), "services/api/prisma/schema.prisma"),
    "utf8",
  );
  const rail = /enum PaymentChargeRail\s*\{([^}]+)\}/u.exec(schema)?.[1];
  const method = /enum PaymentMethod\s*\{([^}]+)\}/u.exec(schema)?.[1];
  assert.match(rail, /^\s*TERMINAL\s*$/mu);
  assert.match(method, /^\s*CARD_TERMINAL_CREDIT\s*$/mu);
  assert.match(method, /^\s*CARD_TERMINAL_DEBIT\s*$/mu);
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

test("Sinapse Chegada 8.3: the one exception is exactly the finding of the bytes the PG18 proof executed", async () => {
  const evidence = JSON.parse(
    await readFile(
      join(
        process.cwd(),
        "docs/releases/evidence/migration-sinapse-chegada-local-2026-09-28.json",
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
    "sinapse-chegada-branch-config-table-checks-fk-cascade",
    "sinapse-chegada-tenant-flag-enum-value-n1-reader-writer",
    "entregas-v3-prisma-deploy-applies-original-migrations-once",
  ])
    assert.ok(
      evidence.checks.some((check) => check.name === name),
      `${name} must be in the proof`,
    );
  const keys = ["sinapseConfig", "sinapseFlag"];
  assert.equal(evidence.sinapsePolicyEvaluation.status, "PASS");
  assert.equal(evidence.sinapsePolicyEvaluation.findings, 0);
  assert.deepEqual(
    evidence.sinapsePolicyEvaluation.filesInspected,
    keys.map((key) => evidence.migrations[key].path),
  );
  const s = evidence.compatibility.sinapseChegada;
  assert.equal(s.config.noBackfill, true);
  assert.equal(s.config.crossTenantBranchSqlstate, "23503");
  assert.equal(s.config.cascadesWithBranch, true);
  assert.equal(Object.keys(s.config.refusedByNamedCheck).length, 7);
  assert.equal(s.flag.oldRowsAndKeyedReadsUnchanged, true);
  assert.equal(s.flag.oldWriterSucceeds, true);
  assert.equal(s.flag.idempotentRerun, true);
  assert.ok(s.flag.n1ReadsFilterByKey >= 3);
  for (const key of keys) {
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
  }
  assert.deepEqual(
    evidence.migrations.sinapseConfig.statementFindingsWithoutExceptions,
    [],
  );
  assert.deepEqual(
    evidence.migrations.sinapseFlag.statementFindingsWithoutExceptions.map(
      (finding) => finding.rule,
    ),
    ["alter-type-add-value"],
  );
});
