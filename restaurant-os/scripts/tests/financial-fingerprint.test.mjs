/**
 * O que estes testes provam: que a validacao financeira do restore RECUSA
 * exatamente os casos que a validacao antiga (cinco contagens) aceitava.
 *
 * Cada teste aqui e um restore quebrado que passava antes de 07/08/2026.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  FINANCIAL_TABLES,
  MONEY_EQUIVALENT_COLUMNS,
  buildFinancialReference,
  buildFingerprintSql,
  buildPresenceSql,
  compareFinancialFingerprints,
  financialCoverageGaps,
  flattenFingerprints,
  formatFinancialReport,
  isMoneyColumn,
  moneyColumnsFromPrismaSchema,
  narrowToPresentColumns,
} from "../lib/financial-fingerprint.mjs";

/** Todas as colunas do contrato de uma entrada — o alvo "no schema de hoje". */
function allColumns(entries) {
  return Object.fromEntries(
    entries.map((entry) => [
      entry.table,
      [...entry.scope, ...entry.identity, ...entry.money, entry.group].filter(
        Boolean,
      ),
    ]),
  );
}

function fingerprint(overrides = {}) {
  const base = {
    presence: { Bill: true, ExternalPaymentRecord: true, CashMovement: true },
    tables: {
      Bill: {
        rows: "3",
        sum_subtotalCents: "9000",
        sum_serviceFeeCents: "900",
        sum_discountCents: "0",
        sum_totalCents: "9900",
        sum_paidCents: "9900",
        digest: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
      ExternalPaymentRecord: {
        rows: "3",
        sum_amountCents: "9900",
        sum_tenderedCents: "10000",
        sum_changeCents: "100",
        digest: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      },
      CashMovement: {
        rows: "2",
        sum_amountCents: "5000",
        digest: "cccccccccccccccccccccccccccccccc",
      },
    },
    groups: {
      Bill: {
        PAID: { rows: "2", sum_totalCents: "6600", sum_paidCents: "6600" },
        OPEN: { rows: "1", sum_totalCents: "3300", sum_paidCents: "3300" },
      },
      ExternalPaymentRecord: {
        CASH: {
          rows: "3",
          sum_amountCents: "9900",
          sum_tenderedCents: "10000",
          sum_changeCents: "100",
        },
      },
      CashMovement: { OPENING: { rows: "2", sum_amountCents: "5000" } },
    },
  };
  return structuredClone({ ...base, ...overrides });
}

const SPEC = FINANCIAL_TABLES.filter((entry) =>
  ["Bill", "ExternalPaymentRecord", "CashMovement"].includes(entry.table),
);

test("restore identico e aprovado", () => {
  const verdict = compareFinancialFingerprints(fingerprint(), fingerprint(), {
    tables: SPEC,
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.divergentMetrics, 0);
  assert.equal(verdict.firstDivergence, null);
  assert.ok(verdict.comparedMetrics > 20);
});

test("UM centavo a menos reprova, com linha e delta", () => {
  const restored = fingerprint();
  restored.tables.Bill.sum_paidCents = "9899";
  const verdict = compareFinancialFingerprints(fingerprint(), restored, {
    tables: SPEC,
  });

  assert.equal(verdict.ok, false);
  assert.equal(verdict.divergentMetrics, 1);
  assert.equal(verdict.firstDivergence.path, "Bill.sum_paidCents");
  assert.equal(verdict.firstDivergence.delta, "-1");
  assert.ok(verdict.firstDivergence.line > 0);

  const line = verdict.rows.find(
    (row) => row.path === "Bill.sum_paidCents",
  ).line;
  assert.equal(verdict.firstDivergence.line, line);
});

test("o relatorio nomeia a PRIMEIRA divergencia e a sua linha", () => {
  const restored = fingerprint();
  restored.tables.Bill.sum_totalCents = "9800";
  restored.tables.CashMovement.sum_amountCents = "4000";
  const verdict = compareFinancialFingerprints(fingerprint(), restored, {
    tables: SPEC,
  });
  const text = formatFinancialReport(verdict, {
    sourceLabel: "restaurant_os",
    restoredLabel: "restaurant_os_restore_1",
  });

  assert.match(text, /PRIMEIRA DIVERGENCIA: linha \d+ - Bill\.sum_totalCents/u);
  assert.match(text, /delta      : -100 centavos/u);
  assert.match(text, /RESTORE REPROVADO/u);
  // A segunda divergencia aparece na tabela, mas nunca como "primeira".
  assert.match(text, /CashMovement\.sum_amountCents/u);
});

test("somas iguais com linhas trocadas REPROVAM pelo digest", () => {
  // Duas contas do mesmo tenant com os valores invertidos: todo total continua
  // identico e as duas contas estao destruidas. Este e o restore que a
  // validacao por contagem aprovava.
  const restored = fingerprint();
  restored.tables.Bill.digest = "dddddddddddddddddddddddddddddddd";
  const verdict = compareFinancialFingerprints(fingerprint(), restored, {
    tables: SPEC,
  });

  assert.equal(verdict.ok, false);
  assert.equal(verdict.firstDivergence.path, "Bill.digest");
  assert.equal(verdict.firstDivergence.delta, null);
});

test("recorte por status pega PAID que virou OPEN com total intacto", () => {
  const restored = fingerprint();
  restored.groups.Bill = {
    PAID: { rows: "1", sum_totalCents: "3300", sum_paidCents: "3300" },
    OPEN: { rows: "2", sum_totalCents: "6600", sum_paidCents: "6600" },
  };
  const verdict = compareFinancialFingerprints(fingerprint(), restored, {
    tables: SPEC,
  });

  assert.equal(verdict.ok, false);
  assert.equal(verdict.firstDivergence.path, "Bill[status=OPEN].rows");
  // O total geral nao mexeu: so o recorte denuncia.
  assert.ok(
    !verdict.divergences.some((entry) => entry.path === "Bill.sum_totalCents"),
  );
});

test("tabela ausente no restaurado vira divergencia de presenca", () => {
  const restored = fingerprint();
  restored.presence.CashMovement = false;
  delete restored.tables.CashMovement;
  delete restored.groups.CashMovement;
  const verdict = compareFinancialFingerprints(fingerprint(), restored, {
    tables: SPEC,
  });

  assert.equal(verdict.ok, false);
  const presence = verdict.divergences.find(
    (entry) => entry.path === "presenca.CashMovement",
  );
  assert.equal(presence.source, "true");
  assert.equal(presence.restored, "false");
  const rows = verdict.divergences.find(
    (entry) => entry.path === "CashMovement.rows",
  );
  assert.equal(rows.restored, "~ausente~");
});

test("valor acima de 2^53 e comparado sem perder precisao", () => {
  // 9007199254740993 centavos: em ponto flutuante ele e igual a ...992, e a
  // comparacao numerica aprovaria um restore que perdeu um centavo.
  const source = fingerprint();
  const restored = fingerprint();
  source.tables.Bill.sum_totalCents = "9007199254740993";
  restored.tables.Bill.sum_totalCents = "9007199254740992";
  assert.equal(Number("9007199254740993") === Number("9007199254740992"), true);

  const verdict = compareFinancialFingerprints(source, restored, {
    tables: SPEC,
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.firstDivergence.delta, "-1");
});

test("a ordem das metricas e estavel entre execucoes", () => {
  const first = flattenFingerprints(fingerprint(), fingerprint(), SPEC).map(
    (row) => row.path,
  );
  const second = flattenFingerprints(fingerprint(), fingerprint(), SPEC).map(
    (row) => row.path,
  );
  assert.deepEqual(first, second);
  assert.equal(first[0], "presenca.Bill");
  assert.equal(first[1], "Bill.rows");
  assert.equal(first.at(-1)?.startsWith("CashMovement["), true);
});

test("a catraca de cobertura acusa coluna de dinheiro nova", () => {
  const schema = `
model Bill {
  id String @id
  totalCents Int
  gorjetaCents Int
}
`;
  const columns = moneyColumnsFromPrismaSchema(schema);
  assert.deepEqual(columns.Bill, ["totalCents", "gorjetaCents"]);

  const gaps = financialCoverageGaps(schema, [
    {
      table: "Bill",
      scope: [],
      identity: ["id"],
      money: ["totalCents"],
      group: null,
    },
  ]);
  assert.equal(gaps.ok, false);
  assert.deepEqual(gaps.missingColumns, [
    { table: "Bill", column: "gorjetaCents" },
  ]);
});

test("a catraca acusa tabela de dinheiro inteira fora do contrato", () => {
  const schema = `
model Gorjeta {
  id String @id
  valorCents Int
}
`;
  const gaps = financialCoverageGaps(schema, []);
  assert.equal(gaps.ok, false);
  assert.deepEqual(gaps.missingTables, [
    { table: "Gorjeta", columns: ["valorCents"] },
  ]);
});

test("RefundIntent entra no restore financeiro por status e escopo", () => {
  const refundIntent = FINANCIAL_TABLES.find(
    (entry) => entry.table === "RefundIntent",
  );

  assert.deepEqual(refundIntent, {
    table: "RefundIntent",
    scope: ["tenantId", "branchId"],
    identity: ["id"],
    money: ["amountCents", "providerRefundedCents"],
    group: "status",
  });
});

test("o gerador de SQL recusa identificador que nao e identificador", () => {
  const hostileColumn = [
    {
      table: "Bill",
      scope: [],
      identity: ["id"],
      money: ['totalCents") + (SELECT 1'],
      group: null,
    },
  ];
  assert.throws(
    () =>
      buildFingerprintSql(
        { Bill: ["id", 'totalCents") + (SELECT 1'] },
        hostileColumn,
      ),
    /Identificador recusado/u,
  );

  const hostileTable = [
    {
      table: 'Bill"; DROP TABLE "Bill',
      scope: [],
      identity: ["id"],
      money: ["totalCents"],
      group: null,
    },
  ];
  assert.throws(
    () => buildPresenceSql(hostileTable),
    /Identificador recusado/u,
  );
});

test("o SQL gerado soma, agrupa e digere cada tabela presente", () => {
  const sql = buildFingerprintSql(
    allColumns(SPEC.filter((entry) => entry.table === "Bill")),
    SPEC,
  );
  assert.match(sql, /FROM "Bill"/u);
  assert.match(sql, /coalesce\(sum\("paidCents"\), 0\)::text/u);
  assert.match(sql, /md5\(coalesce\(string_agg/u);
  assert.match(sql, /GROUP BY coalesce\("status"::text/u);
  // Tabela ausente na origem nao entra na query: e por isso que um dump antigo
  // nao faz a consulta explodir.
  assert.equal(sql.includes('FROM "CashMovement"'), false);
});

test("a consulta de presenca pergunta COLUNAS, nao so tabelas", () => {
  const sql = buildPresenceSql();
  assert.match(sql, /FROM information_schema\.columns/u);
  assert.match(sql, /json_agg\(column_name ORDER BY column_name\)/u);
  for (const entry of FINANCIAL_TABLES) {
    assert.ok(
      sql.includes(`'${entry.table}'`),
      `${entry.table} fora da consulta de presenca`,
    );
  }
});

test("array monetario de Courier e somado por elemento sem multiplicar linhas", () => {
  const courier = FINANCIAL_TABLES.filter((entry) => entry.table === "Courier");
  const sql = buildFingerprintSql(
    {
      Courier: [
        "tenantId",
        "branchId",
        "id",
        "payModel",
        "payFixedCents",
        "payPerKmCents",
        "payZoneCents",
      ],
    },
    courier,
  );
  assert.match(sql, /LEFT JOIN LATERAL/u);
  assert.match(sql, /unnest\("payZoneCents"\)/u);
  assert.match(sql, /sum\(money_array_0\.amount\)/u);
});

test("coluna do contrato que ainda nao existe no alvo sai da query em vez de mata-la", () => {
  // BranchSettings nasceu em 20260611222446 e as quatro colunas de dinheiro do
  // contrato so chegaram a partir de 20260728023003; OrderItem ganhou
  // `unitCostSnapshotCents` em 20260807220000. Num banco atras do HEAD a query
  // antiga morria com `column ... does not exist` e derrubava o `pnpm db:backup`
  // inteiro, deixando o .dump orfao.
  const antigo = {
    Bill: ["tenantId", "branchId", "id", "totalCents", "status"],
  };
  const sql = buildFingerprintSql(antigo, SPEC);
  assert.match(sql, /coalesce\(sum\("totalCents"\), 0\)::text/u);
  assert.equal(sql.includes('"paidCents"'), false);
  assert.equal(sql.includes('"serviceFeeCents"'), false);
});

test("coluna ausente vira divergencia numerada, com o token ~ausente~", () => {
  const restored = fingerprint();
  delete restored.tables.Bill.sum_paidCents;
  const verdict = compareFinancialFingerprints(fingerprint(), restored, {
    tables: SPEC,
  });
  assert.equal(verdict.ok, false);
  const row = verdict.divergences.find(
    (entry) => entry.path === "Bill.sum_paidCents",
  );
  assert.equal(row.restored, "~ausente~");
  assert.equal(row.source, "9900");
});

test("tabela sem coluna de identidade nao entra: sem ordem estavel nao ha digest", () => {
  const selected = narrowToPresentColumns(
    { Bill: ["tenantId", "branchId", "totalCents"] },
    SPEC,
  );
  assert.deepEqual(selected, []);
});

test("escopo ausente encolhe o digest em vez de derrubar a consulta", () => {
  const [entry] = narrowToPresentColumns(
    { Bill: ["id", "totalCents", "status"] },
    SPEC,
  );
  assert.deepEqual(entry.scope, []);
  assert.deepEqual(entry.money, ["totalCents"]);
  assert.equal(entry.group, "status");
});

test("origem escrita durante o dump NAO vira acusacao contra o backup", () => {
  // O incidente que este teste fixa: a referencia era lida da origem viva
  // DEPOIS do restore, entao um pedido gravado no meio produzia
  // "RESTORE REPROVADO. O backup nao reproduz o dinheiro da origem" para um
  // backup integro. Agora a instabilidade e nomeada como o que e — e o
  // manifesto sai SEM numero em vez de com um numero errado.
  const antes = { fingerprint: fingerprint() };
  const depois = { fingerprint: fingerprint() };
  depois.fingerprint.tables.Bill.rows = "4";
  depois.fingerprint.tables.Bill.sum_totalCents = "13200";

  const reference = buildFinancialReference(antes, depois);
  assert.equal(reference.status, "instavel");
  assert.equal(reference.fingerprint, null);
  assert.match(reference.detail, /recebeu escrita durante o dump/u);
  assert.equal(reference.detail.includes("REPROVADO"), false);
});

test("origem parada em volta do dump vira a referencia daquele arquivo", () => {
  const reference = buildFinancialReference(
    { fingerprint: fingerprint() },
    { fingerprint: fingerprint() },
  );
  assert.equal(reference.status, "estavel");
  assert.deepEqual(reference.fingerprint, fingerprint());
});

test("leitura financeira que falha nao vira referencia nem derruba o backup", () => {
  const reference = buildFinancialReference(
    {
      fingerprint: null,
      error: 'column "unitCostSnapshotCents" does not exist',
    },
    { fingerprint: fingerprint() },
  );
  assert.equal(reference.status, "indisponivel");
  assert.equal(reference.fingerprint, null);
  assert.match(reference.detail, /unitCostSnapshotCents/u);
});

test("nenhuma tabela do contrato deixa de somar dinheiro", () => {
  for (const entry of FINANCIAL_TABLES) {
    assert.ok(entry.money.length > 0, `${entry.table} sem coluna de centavos`);
    assert.ok(entry.identity.length > 0, `${entry.table} sem identidade`);
    for (const column of entry.money) {
      // `Cents` ou uma equivalente a dinheiro DECLARADA — nunca uma coluna
      // qualquer que alguem achou parecida com dinheiro.
      assert.ok(
        isMoneyColumn(entry.table, column),
        `${entry.table}.${column} nao e centavo nem equivalente declarada`,
      );
    }
  }
});

/*
 * AS EQUIVALENTES A DINHEIRO (Loja App v5, 29/09/2026). Pontos do clube e a
 * nota materializada da loja nao terminam em `Cents`, e a catraca do sufixo
 * nunca os veria. Estes casos provam as duas metades da declaracao a mao: ela
 * ENTRA na leitura do schema (e por isso e cobrada em FINANCIAL_TABLES) e ela
 * NAO ESCONDE nada — uma equivalente declarada que sumiu do schema vira
 * `stale`, como uma `*Cents` renomeada.
 */
test("a equivalente declarada entra na catraca e e cobrada do contrato", () => {
  const schema = `
model StoreCustomerAccount {
  id String @id
  pointsBalance Int @default(0)
  name String?
}
`;
  const columns = moneyColumnsFromPrismaSchema(schema);
  assert.deepEqual(columns.StoreCustomerAccount, ["pointsBalance"]);
  // `name` nao entrou: so a coluna DECLARADA e equivalente, nunca o modelo.
  const gaps = financialCoverageGaps(schema, []);
  assert.deepEqual(gaps.missingTables, [
    { table: "StoreCustomerAccount", columns: ["pointsBalance"] },
  ]);
});

test("a equivalente declarada que sumiu do schema vira stale, nao silencio", () => {
  const schema = `
model BranchSettings {
  id String @id
  publicOrderMinTotalCents Int @default(0)
}
`;
  const gaps = financialCoverageGaps(schema, [
    {
      table: "BranchSettings",
      scope: [],
      identity: ["id"],
      money: ["publicOrderMinTotalCents", "publicRatingSum"],
      group: null,
    },
  ]);
  assert.equal(gaps.ok, false);
  assert.deepEqual(gaps.staleColumns, [
    { table: "BranchSettings", column: "publicRatingSum" },
  ]);
});

test("as quatro equivalentes do schema real estao no contrato do drill", () => {
  for (const [table, columns] of Object.entries(MONEY_EQUIVALENT_COLUMNS)) {
    const entry = FINANCIAL_TABLES.find((candidate) => candidate.table === table);
    assert.ok(entry, `${table} fora de FINANCIAL_TABLES`);
    for (const column of columns) {
      assert.ok(entry.money.includes(column), `${table}.${column} fora do drill`);
    }
  }
});
