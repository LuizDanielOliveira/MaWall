import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  FINANCIAL_TABLES,
  MONEY_EQUIVALENT_COLUMNS,
  financialCoverageGaps,
} from "../lib/financial-fingerprint.mjs";
import { FINANCIAL_EQUIVALENT_COLUMNS } from "../../services/db-backup/src/financial-fingerprint.mjs";

/**
 * UMA lista de colunas equivalentes a dinheiro, nao duas (09/10/2026).
 *
 * O contrato local (drill `pnpm db:backup:drill`) declarava pontos e nota da
 * loja desde 29/09; o backup de PRODUCAO so descobria `*Cents`. A lista do
 * catalogo v2 de producao e espelho da local: se uma ganhar coluna e a outra
 * nao, o restore de producao e o drill local passam a medir dinheiros
 * diferentes e ninguem percebe.
 */
const sorted = (map) =>
  Object.fromEntries(
    Object.entries(map)
      .map(([table, columns]) => [table, [...columns].sort()])
      .sort(([a], [b]) => a.localeCompare(b)),
  );

test("o catalogo v2 de producao e o contrato local declaram as MESMAS equivalentes", () => {
  assert.deepEqual(
    sorted(FINANCIAL_EQUIVALENT_COLUMNS),
    sorted(MONEY_EQUIVALENT_COLUMNS),
  );
});

test("toda equivalente declarada existe no schema como Int e esta no contrato local", () => {
  const schema = readFileSync(
    new URL("../../services/api/prisma/schema.prisma", import.meta.url),
    "utf8",
  );
  for (const [table, columns] of Object.entries(MONEY_EQUIVALENT_COLUMNS)) {
    const model = new RegExp(`^model ${table} \\{([\\s\\S]*?)^\\}`, "mu").exec(
      schema,
    );
    assert.ok(model, `${table} sumiu do schema`);
    for (const column of columns) {
      assert.match(
        model[1],
        new RegExp(`^\\s+${column}\\s+Int\\b`, "mu"),
        `${table}.${column} precisa ser Int`,
      );
      const entry = FINANCIAL_TABLES.find((item) => item.table === table);
      assert.ok(
        entry?.money.includes(column),
        `${table}.${column} no contrato`,
      );
    }
  }
  assert.equal(financialCoverageGaps(schema).ok, true);
});
