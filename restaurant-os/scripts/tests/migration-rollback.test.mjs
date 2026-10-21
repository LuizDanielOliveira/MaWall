/**
 * O que estes testes provam: que o planejador de rollback derruba o que pode
 * derrubar, e RECUSA em voz alta o que nao pode — sem nunca emitir um SQL que
 * parece desfazer e nao desfaz.
 *
 * O teste mais importante do arquivo e o do UPDATE: e o comando que, aplicado
 * em producao, nao tem volta por SQL nenhum. Um planejador que emitisse
 * qualquer coisa para ele seria pior que nenhum planejador.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  MIGRATION_ROLLBACK_VERDICTS as V,
  alterTableActions,
  classifyStatement,
  planMigrationRollback,
  splitSqlStatements,
} from "../lib/migration-rollback.mjs";

test("o ; dentro de string e de corpo $$ nao termina comando", () => {
  const sql = `
CREATE TABLE "A" ("id" TEXT NOT NULL, "note" TEXT DEFAULT 'ponto ; virgula');
CREATE FUNCTION guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'nao; pode';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE INDEX "A_note_idx" ON "A"("note");
`;
  const statements = splitSqlStatements(sql);
  assert.equal(statements.length, 3);
  assert.match(statements[0], /^CREATE TABLE "A"/u);
  assert.match(statements[1], /LANGUAGE plpgsql$/u);
  assert.match(statements[2], /^CREATE INDEX/u);
});

test("comentario de linha e de bloco nao viram comando", () => {
  const sql = `
-- cria a tabela; com ponto e virgula no comentario
/* outro ; comentario */
CREATE TABLE "B" ("id" TEXT);
`;
  assert.equal(splitSqlStatements(sql).length, 1);
});

test("identificador entre aspas com ; dentro sobrevive", () => {
  const sql = `CREATE INDEX "idx;estranho" ON "B"("id");`;
  const statements = splitSqlStatements(sql);
  assert.equal(statements.length, 1);
  assert.equal(classifyStatement(statements[0]).verdict, V.REVERSIBLE);
});

test("CREATE TABLE volta com DROP TABLE", () => {
  const entry = classifyStatement('CREATE TABLE "Bill" ("id" TEXT)');
  assert.equal(entry.verdict, V.REVERSIBLE);
  assert.equal(entry.inverse, 'DROP TABLE IF EXISTS "Bill" CASCADE;');
});

test("ADD COLUMN volta com perda declarada", () => {
  const entry = classifyStatement(
    'ALTER TABLE "Bill" ADD COLUMN "tipCents" INTEGER NOT NULL DEFAULT 0',
  );
  assert.equal(entry.verdict, V.REVERSIBLE_WITH_LOSS);
  assert.equal(
    entry.inverse,
    'ALTER TABLE "Bill" DROP COLUMN IF EXISTS "tipCents";',
  );
  assert.match(entry.note, /morre junto/u);
});

test("ALTER TABLE com 12 ADD COLUMN derruba as 12, nao a primeira", () => {
  // O defeito real de 20260711123000_delivery_settlement_round_trip: o Prisma
  // emite as doze colunas em UM comando. O planejador antigo casava so a
  // primeira, emitia um DROP COLUMN, apagava a linha de _prisma_migrations e
  // chamava a migration de REVERSIVEL — o `migrate deploy` seguinte estourava
  // em 42701 na segunda coluna, com o banco em estado de migration falha.
  const columns = Array.from({ length: 12 }, (_, index) => `c${index}`);
  const sql = `ALTER TABLE "DeliveryOrder" ${columns
    .map((column) => `ADD COLUMN "${column}" INTEGER`)
    .join(", ")};`;
  const plan = planMigrationRollback({ name: "20260711123000_x", sql });

  assert.equal(plan.statementCount, 12);
  assert.equal(plan.verdict, V.REVERSIBLE);
  assert.equal(plan.executable, true);
  for (const column of columns) {
    assert.ok(
      plan.downSql.includes(
        `ALTER TABLE "DeliveryOrder" DROP COLUMN IF EXISTS "${column}";`,
      ),
      `${column} ficou de fora do down`,
    );
  }
  assert.equal(
    (plan.downSql.match(/DROP COLUMN IF EXISTS/gu) ?? []).length,
    12,
  );
});

test("virgula dentro de parenteses e de string nao vira acao separada", () => {
  const actions = alterTableActions(
    `ALTER TABLE "Bill" ADD CONSTRAINT "Bill_pkey" PRIMARY KEY ("tenantId", "id"), ADD COLUMN "note" TEXT DEFAULT 'a,b', ADD COLUMN "rate" numeric(10,2)`,
  );
  assert.equal(actions.length, 3);
  assert.match(actions[0], /PRIMARY KEY \("tenantId", "id"\)$/u);
  assert.match(actions[1], /DEFAULT 'a,b'$/u);
  assert.match(actions[2], /numeric\(10,2\)$/u);
});

test("uma acao IRREVERSIVEL no meio contamina o comando inteiro", () => {
  // `DROP COLUMN` junto de `ADD COLUMN` no mesmo ALTER TABLE: a coluna
  // derrubada levou o dado, entao a migration inteira so volta por restore —
  // e o plano nao pode emitir o DROP da coluna nova como se bastasse.
  const plan = planMigrationRollback({
    name: "20260101000000_mix",
    sql: `ALTER TABLE "Bill" DROP COLUMN "oldCents", ADD COLUMN "newCents" INTEGER;`,
  });
  assert.equal(plan.verdict, V.IRREVERSIBLE);
  assert.equal(plan.executable, false);
  assert.equal(plan.blockerCount, 1);
  assert.equal(plan.downSql.includes("DROP COLUMN IF EXISTS"), false);
});

test("ALTER TABLE multi-acao classificado inteiro e RECUSADO, nunca invertido pela metade", () => {
  const entry = classifyStatement(
    'ALTER TABLE "OrderItem" ADD COLUMN "a" INTEGER, ADD COLUMN "unitCostSnapshotCents" INTEGER',
  );
  assert.equal(entry.rule, "alter-table-multi-acao");
  assert.equal(entry.verdict, V.IRREVERSIBLE);
  assert.equal(entry.inverse, null);
  assert.match(entry.note, /2 acoes/u);
});

test("drop-not-null como primeira acao nao esconde os ADD COLUMN seguintes", () => {
  // 20260710120000_unify_order_channels: a regra `drop-not-null` casava
  // primeiro e os ADD COLUMN do mesmo comando sumiam do plano.
  const plan = planMigrationRollback({
    name: "20260710120000_unify",
    sql: `ALTER TABLE "Order" ALTER COLUMN "tableId" DROP NOT NULL, ADD COLUMN "channel" TEXT, ADD COLUMN "channelOrderId" TEXT;`,
  });
  assert.equal(plan.statementCount, 3);
  assert.match(plan.downSql, /DROP COLUMN IF EXISTS "channel";/u);
  assert.match(plan.downSql, /DROP COLUMN IF EXISTS "channelOrderId";/u);
  assert.match(plan.downSql, /ALTER COLUMN "tableId" SET NOT NULL;/u);
});

test("ADD CONSTRAINT NOT VALID + VALIDATE volta com um unico DROP", () => {
  const sql = `
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_total_nonneg" CHECK ("totalCents" >= 0) NOT VALID;
ALTER TABLE "Bill" VALIDATE CONSTRAINT "Bill_total_nonneg";
`;
  const plan = planMigrationRollback({ name: "20260101000000_x", sql });
  assert.equal(plan.verdict, V.REVERSIBLE);
  assert.equal(plan.executable, true);
  const drops = plan.downSql
    .split("\n")
    .filter((line) => line.includes("DROP CONSTRAINT"));
  assert.equal(drops.length, 1);
});

test("UPDATE nao tem volta por SQL e o plano diz isso", () => {
  const sql = `UPDATE "Bill" SET "subtotalCents" = 0;`;
  const plan = planMigrationRollback({ name: "20260101000000_backfill", sql });
  assert.equal(plan.verdict, V.IRREVERSIBLE);
  assert.equal(plan.executable, false);
  assert.equal(plan.blockerCount, 1);
  assert.match(plan.blockers[0].note, /restore do backup/u);

  // Nenhuma linha EXECUTAVEL no arquivo de volta. O UPDATE aparece, sim, mas
  // comentado: e o motivo da recusa, nao um comando. Nem o DELETE de
  // `_prisma_migrations` sobra — ele sozinho faria o banco esquecer uma
  // migration que continua aplicada no schema.
  const executable = plan.downSql
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"));
  assert.deepEqual(executable, []);
  assert.equal(
    plan.downSql.includes('DELETE FROM "_prisma_migrations"'),
    false,
  );
  assert.match(plan.downSql, /NAO HA SQL DE VOLTA/u);
});

test("ALTER TYPE ADD VALUE e irreversivel porque o PostgreSQL nao remove valor", () => {
  const entry = classifyStatement(
    `ALTER TYPE "BillStatus" ADD VALUE 'ESTORNADA'`,
  );
  assert.equal(entry.verdict, V.IRREVERSIBLE);
  assert.equal(entry.inverse, null);
});

test("constraint trigger novo volta apenas com DROP TRIGGER RESTRICT na tabela correta", () => {
  const sql = `CREATE CONSTRAINT TRIGGER "receipt complete" AFTER INSERT OR UPDATE
    ON "audit"."Receipt" DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "audit"."check_receipt"();`;
  const plan = planMigrationRollback({ name: "20261021000000_trigger", sql });
  assert.equal(plan.verdict, V.REVERSIBLE);
  assert.equal(plan.executable, true);
  assert.equal(plan.statements[0].rule, "create-constraint-trigger");
  assert.equal(
    plan.statements[0].inverse,
    'DROP TRIGGER IF EXISTS "receipt complete" ON "audit"."Receipt" RESTRICT;',
  );
  assert.doesNotMatch(plan.downSql, /CASCADE|DROP FUNCTION|DROP CONSTRAINT/u);
});

test("funcao ou escrita junto do constraint trigger impede qualquer down parcial", () => {
  const trigger = `CREATE CONSTRAINT TRIGGER receipt_complete AFTER INSERT
    ON receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
    EXECUTE FUNCTION check_receipt();`;
  const dependencies = [
    `CREATE OR REPLACE FUNCTION check_receipt() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RETURN NULL; END; $$;`,
    `UPDATE receipts SET complete = true;`,
  ];
  for (const dependency of dependencies) {
    const plan = planMigrationRollback({
      name: "20261021000000_guard",
      sql: `${dependency}\n${trigger}`,
    });
    assert.equal(plan.verdict, V.IRREVERSIBLE);
    assert.equal(plan.executable, false);
    assert.equal(plan.blockerCount, 1);
    assert.match(plan.downSql, /RESTORE/u);
    assert.equal(splitSqlStatements(plan.downSql).length, 0);
    assert.doesNotMatch(
      plan.downSql,
      /DROP TRIGGER|DELETE FROM "_prisma_migrations"/u,
    );
  }
});

test("substituir trigger existente nao passa pela regra de criacao nova", () => {
  const entry = classifyStatement(
    `CREATE OR REPLACE TRIGGER receipt_complete AFTER INSERT ON receipts
      FOR EACH ROW EXECUTE FUNCTION check_receipt()`,
  );
  assert.equal(entry.verdict, V.IRREVERSIBLE);
  assert.equal(entry.inverse, null);
});

test("DROP COLUMN e irreversivel: a coluna levou o dado", () => {
  const entry = classifyStatement('ALTER TABLE "Bill" DROP COLUMN "oldCents"');
  assert.equal(entry.verdict, V.IRREVERSIBLE);
});

test("controle de transacao e de sessao nao bloqueia rollback", () => {
  const sql = `
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';
LOCK TABLE "Bill" IN SHARE MODE;
CREATE INDEX "Bill_status_idx" ON "Bill"("status");
COMMIT;
`;
  const plan = planMigrationRollback({ name: "20260101000000_idx", sql });
  assert.equal(plan.verdict, V.REVERSIBLE);
  assert.equal(plan.executable, true);
  assert.equal(plan.blockerCount, 0);
  assert.match(plan.downSql, /DROP INDEX IF EXISTS "Bill_status_idx";/u);
});

test("o SQL de volta sai na ordem INVERSA e apaga a linha de _prisma_migrations", () => {
  const sql = `
CREATE TABLE "Wallet" ("id" TEXT NOT NULL);
CREATE INDEX "Wallet_id_idx" ON "Wallet"("id");
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id");
`;
  const plan = planMigrationRollback({ name: "20260101000000_wallet", sql });
  const body = plan.downSql
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("--"));

  assert.equal(body[0], "BEGIN;");
  assert.equal(
    body[1],
    'ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS "Wallet_pkey";',
  );
  assert.equal(body[2], 'DROP INDEX IF EXISTS "Wallet_id_idx";');
  assert.equal(body[3], 'DROP TABLE IF EXISTS "Wallet" CASCADE;');
  assert.equal(
    body[4],
    `DELETE FROM "_prisma_migrations" WHERE migration_name = '20260101000000_wallet';`,
  );
  assert.equal(body[5], "COMMIT;");
});

test("aspas simples no nome da migration nao escapam do literal", () => {
  const plan = planMigrationRollback({
    name: "2026_o'brien",
    sql: `CREATE TABLE "Z" ("id" TEXT);`,
  });
  assert.match(plan.downSql, /migration_name = '2026_o''brien'/u);
});

test("migration sem nenhum inverso nao vira arquivo que finge desfazer", () => {
  const plan = planMigrationRollback({
    name: "20260101000000_so_sessao",
    sql: `BEGIN;\nSET LOCAL lock_timeout = '5s';\nCOMMIT;`,
  });
  // Nada bloqueia, mas nao ha o que desfazer: executavel = false impede que
  // "migration execute" rode um BEGIN/DELETE/COMMIT e declare vitoria.
  assert.equal(plan.verdict, V.REVERSIBLE);
  assert.equal(plan.executable, false);
});

test("comando desconhecido e tratado como irreversivel, nunca ignorado", () => {
  const entry = classifyStatement("REINDEX DATABASE restaurant_os");
  assert.equal(entry.verdict, V.IRREVERSIBLE);
  assert.match(entry.note, /nao reconhecido/u);
});

test("SET NOT NULL e DROP NOT NULL sao inversos um do outro", () => {
  const tighten = classifyStatement(
    'ALTER TABLE "Bill" ALTER COLUMN "closedAt" SET NOT NULL',
  );
  assert.equal(tighten.verdict, V.REVERSIBLE);
  assert.equal(
    tighten.inverse,
    'ALTER TABLE "Bill" ALTER COLUMN "closedAt" DROP NOT NULL;',
  );

  const loosen = classifyStatement(
    'ALTER TABLE "Bill" ALTER COLUMN "closedAt" DROP NOT NULL',
  );
  assert.equal(loosen.verdict, V.REVERSIBLE_WITH_LOSS);
  assert.match(loosen.note, /ja gravou NULL/u);
});
