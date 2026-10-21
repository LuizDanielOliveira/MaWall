/**
 * A CATRACA CONTRA O SILENCIO. Este arquivo roda o classificador sobre TODAS as
 * migrations reais do repositorio e exige que nenhum comando caia no balde
 * "desconhecido".
 *
 * POR QUE ISSO IMPORTA. Um classificador que nao reconhece um comando ainda
 * responde — ele responde IRREVERSIVEL por precaucao, que e a resposta segura e
 * tambem a resposta inutil. Se `ALTER TABLE ... SET LOGGED` aparecer numa
 * migration nova e ninguem classificar, o plano de rollback comeca a dizer
 * "irreversivel" para migrations que sao perfeitamente reversiveis, e em pouco
 * tempo ninguem confia no plano. Este teste transforma "apareceu comando novo"
 * num CI vermelho com o comando na mensagem, em vez de numa degradacao lenta.
 *
 * Ele tambem publica a contagem medida: quantas migrations do historico voltam
 * por SQL e quantas so voltam por restore. Esse numero e o insumo honesto do
 * docs/recuperacao-rpo-rto.md.
 */

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  MIGRATION_ROLLBACK_VERDICTS as V,
  planMigrationRollback,
  splitSqlStatements,
} from "../lib/migration-rollback.mjs";

const migrationsDirectory = fileURLToPath(
  new URL("../../services/api/prisma/migrations/", import.meta.url),
);

async function loadCorpus() {
  const entries = await readdir(migrationsDirectory, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isDirectory() && /^\d{14}_/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const corpus = [];
  for (const name of names) {
    const sql = await readFile(
      join(migrationsDirectory, name, "migration.sql"),
      "utf8",
    );
    corpus.push(planMigrationRollback({ name, sql }));
  }
  return corpus;
}

test("nenhum comando do historico cai no balde desconhecido", async () => {
  const corpus = await loadCorpus();
  assert.ok(corpus.length > 100, "corpus de migrations menor que o esperado");

  const unknown = [];
  for (const plan of corpus) {
    for (const entry of plan.statements) {
      if (entry.rule === "desconhecido") {
        unknown.push(`${plan.name}: ${entry.statement.slice(0, 120)}`);
      }
    }
  }

  assert.deepEqual(
    unknown,
    [],
    `Comando(s) sem classificacao. Adicione a regra em scripts/lib/migration-rollback.mjs:\n  ${unknown.join("\n  ")}`,
  );
});

test("todo plano do historico responde REVERSIVEL ou IRREVERSIVEL, sem meio-termo", async () => {
  const corpus = await loadCorpus();
  const reversible = corpus.filter((plan) => plan.verdict === V.REVERSIBLE);
  const irreversible = corpus.filter((plan) => plan.verdict === V.IRREVERSIBLE);

  assert.equal(reversible.length + irreversible.length, corpus.length);
  assert.ok(
    irreversible.length > 0,
    "nenhuma migration irreversivel: o classificador provavelmente parou de reconhecer escrita de dado",
  );

  // Numero medido, nao alvo: serve de contexto no log do CI.
  console.log(
    `[rollback] ${corpus.length} migrations: ${reversible.length} voltam por SQL, ${irreversible.length} so por restore.`,
  );
});

test("disposicao outbox reconhece o constraint trigger mas continua exigindo restore", async () => {
  const name = "20261021020000_outbox_notification_disposition";
  const sql = await readFile(
    join(migrationsDirectory, name, "migration.sql"),
    "utf8",
  );
  const plan = planMigrationRollback({ name, sql });
  const trigger = plan.statements.find(
    (entry) => entry.rule === "create-constraint-trigger",
  );
  assert.ok(trigger, "constraint trigger de commit nao foi reconhecido");
  assert.equal(
    trigger.inverse,
    'DROP TRIGGER IF EXISTS "OutboxNotificationDisposition_terminal_commit" ON "OutboxNotificationDisposition" RESTRICT;',
  );
  assert.equal(plan.verdict, V.IRREVERSIBLE);
  assert.equal(plan.executable, false);
  assert.ok(
    plan.blockers.some((entry) => entry.rule === "alter-type-add-value"),
  );
  assert.ok(plan.blockers.some((entry) => entry.rule === "drop-constraint"));
  assert.ok(
    plan.blockers.some((entry) => entry.rule === "function-or-procedure"),
  );
  assert.equal(splitSqlStatements(plan.downSql).length, 0);
  assert.doesNotMatch(
    plan.downSql,
    /DROP TRIGGER|DELETE FROM "_prisma_migrations"/u,
  );
});

test("toda migration classificada como reversivel emite SQL de volta nao vazio", async () => {
  const corpus = await loadCorpus();
  for (const plan of corpus) {
    if (plan.verdict !== V.REVERSIBLE) continue;
    if (!plan.executable) continue;
    assert.match(
      plan.downSql,
      /BEGIN;[\s\S]+DELETE FROM "_prisma_migrations"[\s\S]+COMMIT;/u,
      `${plan.name} produziu um down malformado`,
    );
  }
});

/**
 * NAO VAZIO NAO E COMPLETO — o furo que passou nos 32 verdes de 07/08/2026.
 *
 * O teste acima afirma que o down existe. Ele nunca afirmou que o down desfaz
 * TUDO, e por isso 13 migrations reais saiam classificadas REVERSIVEL com um
 * down que derrubava 1 de 12 colunas: o Prisma emite
 * `ALTER TABLE "X" ADD COLUMN "a" ..., ADD COLUMN "b" ...` como UM comando e o
 * classificador so via a primeira acao. O `.down.sql` ainda apagava a linha de
 * `_prisma_migrations`, entao o `migrate deploy` seguinte reaplicava o forward
 * inteiro e estourava com `column already exists` (42701) na segunda coluna.
 *
 * Este teste conta o texto BRUTO do forward, sem passar pelo classificador: se
 * o arquivo diz `ADD COLUMN` 12 vezes, o down precisa dizer `DROP COLUMN` 12
 * vezes. Contar pelo classificador seria tautologia — ele concordaria consigo
 * mesmo.
 */
test("o down de uma migration executavel derruba TODA coluna que o forward criou", async () => {
  const corpus = await loadCorpus();
  const incomplete = [];
  let addColumns = 0;

  for (const plan of corpus) {
    if (!plan.executable) continue;
    const forwardAdds = (plan.forwardSql.match(/ADD\s+COLUMN/giu) ?? []).length;
    const downDrops = (plan.downSql.match(/DROP COLUMN IF EXISTS/gu) ?? [])
      .length;
    addColumns += forwardAdds;
    if (forwardAdds !== downDrops) {
      incomplete.push(
        `${plan.name}: forward cria ${forwardAdds} coluna(s), down derruba ${downDrops}`,
      );
    }
  }

  assert.ok(
    addColumns > 100,
    `corpus com poucos ADD COLUMN (${addColumns}): o teste provavelmente parou de medir`,
  );
  assert.deepEqual(
    incomplete,
    [],
    `Down INCOMPLETO — o rollback deixaria o schema pela metade com a migration marcada como desfeita:\n  ${incomplete.join("\n  ")}`,
  );
});

test("nenhum comando do historico chega ao classificador com varias acoes juntas", async () => {
  const corpus = await loadCorpus();
  const unsplit = [];
  for (const plan of corpus) {
    for (const entry of plan.statements) {
      if (entry.rule === "alter-table-multi-acao") {
        unsplit.push(`${plan.name}: ${entry.statement.slice(0, 160)}`);
      }
    }
  }
  assert.deepEqual(
    unsplit,
    [],
    `ALTER TABLE multi-acao chegou inteiro ao classificador (a quebra por acao falhou):\n  ${unsplit.join("\n  ")}`,
  );
});
