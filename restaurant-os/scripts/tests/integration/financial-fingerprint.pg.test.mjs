/**
 * A PRIMEIRA EXECUCAO DO SQL DA IMPRESSAO DIGITAL FINANCEIRA.
 *
 * O QUE ESTAVA FALTANDO. Os 14 testes puros de `financial-fingerprint.test.mjs`
 * importam funcoes e operam sobre objetos escritos a mao; `buildPresenceSql` e
 * `buildFingerprintSql` eram verificados por casamento de STRING no texto
 * gerado. Nenhuma linha dos ~15 KB de SQL que a ferramenta emite jamais tinha
 * sido executada contra um PostgreSQL. O teste citado como prova vermelha do
 * digest — "somas iguais com linhas trocadas REPROVAM" — troca o campo
 * `digest` por `dddd...` na mao: ele prova que o COMPARADOR reprova quando o
 * digest difere, nao que o `md5(string_agg(...))` gerado difere quando duas
 * contas trocam de `totalCents`. E a diferenca importa porque um erro de
 * sintaxe aqui nao degrada nada: ele derruba `pnpm db:backup` e
 * `pnpm db:restore:drill` por inteiro.
 *
 * O QUE ESTE ARQUIVO MEDE, contra o PostgreSQL que o job de CI ja sobe:
 *
 *   1. o SQL das 37 tabelas do contrato EXECUTA (`ON_ERROR_STOP=1`, entao um
 *      unico identificador errado reprova);
 *   2. duas contas do mesmo tenant com os `totalCents` trocados mantem `rows` e
 *      todas as somas IDENTICAS e mudam o `digest` — a alegacao central do item
 *      14, agora medida em vez de afirmada;
 *   3. a unica divergencia que o comparador acha nesse caso e o digest.
 *
 * NAO DEIXA RESIDUO. Tudo acontece dentro de uma transacao que termina em
 * ROLLBACK, entao o banco do CI sai deste teste byte a byte como entrou — os
 * preflights que rodam depois nao veem nada.
 *
 * ONDE ELE RODA. Exige `RECOVERY_PG_TEST=1` e `DATABASE_URL`. Sem a variavel
 * ele e PULADO, para que `pnpm check:recovery-contract` continue sendo um gate
 * puro; com ela, a ausencia de `psql` e FALHA e nao silencio — um teste de
 * integracao que se pula sozinho no CI e um teste que nao existe.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
  FINANCIAL_TABLES,
  buildFingerprintSql,
  buildPresenceSql,
  compareFinancialFingerprints,
} from "../../lib/financial-fingerprint.mjs";

const enabled = process.env.RECOVERY_PG_TEST === "1";
const databaseUrl = process.env.DATABASE_URL ?? "";

function psql(sql) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      "psql",
      [databaseUrl, "-tA", "-v", "ON_ERROR_STOP=1", "-f", "-"],
      { stdio: ["pipe", "pipe", "pipe"], shell: false },
    );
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
    child.once("exit", (code) => {
      if (code === 0) resolvePromise(stdout);
      else rejectPromise(new Error(`psql saiu com ${code}: ${stderr.trim()}`));
    });
    child.stdin.end(sql);
  });
}

/** As linhas de resultado sao as unicas que comecam com `{`; o resto e ruido. */
function jsonLines(output) {
  return output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
}

function toFingerprint(payload, columns) {
  return {
    presence: Object.fromEntries(
      Object.keys(columns).map((table) => [table, true]),
    ),
    columns,
    tables: payload.tables ?? {},
    groups: payload.groups ?? {},
  };
}

test("o SQL da impressao digital financeira executa e o digest denuncia linhas trocadas", async (t) => {
  if (!enabled) {
    t.skip(
      "RECOVERY_PG_TEST!=1: teste de integracao pulado (roda no job de CI que sobe postgres:16-alpine).",
    );
    return;
  }
  assert.ok(
    databaseUrl,
    "RECOVERY_PG_TEST=1 exige DATABASE_URL apontando para o PostgreSQL de teste.",
  );

  // 1. PRESENCA. Se `psql` nao existir, isto explode aqui — de proposito.
  const columns = jsonLines(await psql(buildPresenceSql()))[0];
  assert.ok(
    Object.keys(columns).length > 0,
    "nenhuma tabela financeira encontrada: o banco nao esta migrado",
  );

  const fingerprintSql = buildFingerprintSql(columns);

  const suffix = randomUUID();
  const tenantId = `drill-tenant-${suffix}`;
  const branchId = `drill-branch-${suffix}`;
  const billA = `drill-bill-a-${suffix}`;
  const billB = `drill-bill-b-${suffix}`;
  // DUAS travas reais moldam esta fixture, e as duas estao certas:
  //   `Bill_origin_check` — conta de salao exige sessao de mesa
  //     (channel = DINE_IN AND tableSessionId IS NOT NULL AND orderId IS NULL);
  //   `TableSession_one_open_per_table_key` — indice unico parcial que permite
  //     UMA sessao OPEN por mesa.
  // Por isso sao DUAS mesas, uma sessao aberta em cada: e a unica forma que o
  // banco aceita para duas contas de salao simultaneas — e e a forma real de
  // um salao, que e o que a impressao digital financeira precisa medir.
  const tableA = `drill-table-a-${suffix}`;
  const tableB = `drill-table-b-${suffix}`;
  const sessionA = `drill-session-a-${suffix}`;
  const sessionB = `drill-session-b-${suffix}`;

  // 2. DUAS CONTAS DO MESMO TENANT, valores diferentes, e a troca entre elas.
  // Tudo dentro de uma transacao que termina em ROLLBACK.
  const script = `
BEGIN;
INSERT INTO "Tenant" ("id", "name", "slug", "createdAt", "updatedAt")
VALUES ('${tenantId}', 'Drill', '${tenantId}', now(), now());
INSERT INTO "Branch" ("id", "tenantId", "name", "slug", "createdAt", "updatedAt")
VALUES ('${branchId}', '${tenantId}', 'Drill', 'drill', now(), now());
INSERT INTO "RestaurantTable" ("id", "tenantId", "branchId", "code", "capacity", "createdAt", "updatedAt")
VALUES ('${tableA}', '${tenantId}', '${branchId}', 'D1', 4, now(), now()),
       ('${tableB}', '${tenantId}', '${branchId}', 'D2', 4, now(), now());
INSERT INTO "TableSession" ("id", "tenantId", "branchId", "tableId", "openedBy", "openedAt", "createdAt", "updatedAt")
VALUES ('${sessionA}', '${tenantId}', '${branchId}', '${tableA}', 'drill', now(), now(), now()),
       ('${sessionB}', '${tenantId}', '${branchId}', '${tableB}', 'drill', now(), now(), now());
INSERT INTO "Bill" ("id", "tenantId", "branchId", "tableSessionId", "subtotalCents", "serviceFeeCents",
                    "discountCents", "totalCents", "paidCents", "createdAt", "updatedAt")
VALUES ('${billA}', '${tenantId}', '${branchId}', '${sessionA}', 10000, 0, 0, 10000, 10000, now(), now()),
       ('${billB}', '${tenantId}', '${branchId}', '${sessionB}', 3000, 0, 0, 3000, 3000, now(), now());
${fingerprintSql}
UPDATE "Bill" SET "subtotalCents" = 3000, "totalCents" = 3000, "paidCents" = 3000
 WHERE "id" = '${billA}';
UPDATE "Bill" SET "subtotalCents" = 10000, "totalCents" = 10000, "paidCents" = 10000
 WHERE "id" = '${billB}';
${fingerprintSql}
ROLLBACK;
`;

  const payloads = jsonLines(await psql(script));
  assert.equal(
    payloads.length,
    2,
    "esperava duas impressoes digitais (antes e depois da troca)",
  );

  const before = toFingerprint(payloads[0], columns);
  const after = toFingerprint(payloads[1], columns);

  // 3. O SQL DE TODAS AS TABELAS DO CONTRATO EXECUTOU. Uma tabela do contrato
  // que existisse no banco e nao aparecesse aqui significaria SQL gerado que
  // nao roda — o defeito que derruba `pnpm db:backup` por inteiro.
  for (const entry of FINANCIAL_TABLES) {
    if (!columns[entry.table]) continue;
    const measured = before.tables[entry.table];
    assert.ok(measured, `${entry.table} nao foi medida pelo SQL gerado`);
    assert.match(measured.rows, /^\d+$/u, `${entry.table}.rows nao e contagem`);
    assert.match(
      measured.digest,
      /^[0-9a-f]{32}$/u,
      `${entry.table}.digest nao e um md5`,
    );
    for (const column of entry.money) {
      if (!columns[entry.table].includes(column)) continue;
      assert.match(
        measured[`sum_${column}`],
        /^-?\d+$/u,
        `${entry.table}.sum_${column} nao e inteiro em texto`,
      );
    }
  }

  // 4. A ALEGACAO CENTRAL DO ITEM 14, MEDIDA. Contagem igual, TODAS as somas
  // iguais, digest diferente.
  assert.equal(before.tables.Bill.rows, after.tables.Bill.rows);
  assert.equal(
    before.tables.Bill.sum_totalCents,
    after.tables.Bill.sum_totalCents,
  );
  assert.equal(
    before.tables.Bill.sum_subtotalCents,
    after.tables.Bill.sum_subtotalCents,
  );
  assert.equal(
    before.tables.Bill.sum_paidCents,
    after.tables.Bill.sum_paidCents,
  );
  assert.notEqual(
    before.tables.Bill.digest,
    after.tables.Bill.digest,
    "o digest gerado pelo md5(string_agg(...)) NAO mudou quando duas contas trocaram de valor: " +
      "e exatamente o restore que a validacao por contagem aprovava",
  );

  // 5. E o comparador, sobre estas medidas REAIS, acusa o digest e so ele.
  const verdict = compareFinancialFingerprints(before, after);
  assert.equal(verdict.ok, false);
  assert.deepEqual(
    verdict.divergences.map((entry) => entry.path),
    ["Bill.digest"],
  );
});

test("o teste de integracao nao deixa residuo no banco do CI", async (t) => {
  if (!enabled) {
    t.skip("RECOVERY_PG_TEST!=1");
    return;
  }
  const rows = jsonLines(
    await psql(
      `SELECT json_build_object('bills', (SELECT count(*)::text FROM "Bill" WHERE "tenantId" LIKE 'drill-tenant-%'), 'tenants', (SELECT count(*)::text FROM "Tenant" WHERE "id" LIKE 'drill-tenant-%'))::text;`,
    ),
  );
  assert.deepEqual(rows[0], { bills: "0", tenants: "0" });
});
