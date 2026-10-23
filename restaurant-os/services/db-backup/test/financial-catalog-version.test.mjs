import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { executeBackup, executeRestore } from "../src/core.mjs";
import {
  buildFinancialCatalogSql,
  buildFinancialFingerprintSql,
  FINANCIAL_EQUIVALENT_COLUMNS,
  financialCatalogSha256,
  LATEST_FINANCIAL_CATALOG_VERSION,
  normalizeFinancialCatalog,
} from "../src/financial-fingerprint.mjs";
import { validateManifest } from "../src/manifest.mjs";
import { backupConfig, FakeAdapter, restoreConfig } from "./fake-adapter.mjs";
import { largeFinancialFixture } from "./large-financial-fixture.mjs";

/**
 * CATALOGO FINANCEIRO VERSIONADO (09/10/2026).
 *
 * O que estes testes travam: (1) o v1 e BYTE A BYTE o SQL que gerou todo
 * manifesto de producao gravado ate hoje; (2) o v2 cobre pontos, notas e taxas
 * sem sufixo `Cents`; (3) o manifesto carrega a versao, e o restore recalcula
 * o catalogo do restaurado NA VERSAO DO MANIFESTO — backup antigo continua
 * restaurando, backup novo cobre as colunas novas.
 */

const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const AT = new Date("2026-10-09T06:15:00.000Z");

// sha256 do texto de `buildFinancialCatalogSql()` em 87ca1468 (antes da
// versao): e o SQL de todo backup v1 ja gravado no R2.
const V1_SQL_SHA256 =
  "e5fae1278edc21993faf7c27b208195f8a6c81b049bee2e0d7a095a86f4ccb9f";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

test("large catalogs and wide metrics stay within PostgreSQL's 100 argument limit", () => {
  const { catalog } = largeFinancialFixture();
  assert.ok(catalog.length > 50);
  assert.ok(catalog.filter((entry) => entry.group).length > 50);
  assert.ok(catalog.at(-1).money.length > 50);
  const sql = buildFinancialFingerprintSql(catalog);
  // Count top-level arguments of every constructor, ignoring nested calls
  // and quoted SQL strings/identifiers. This checks the database's limit,
  // independent of how object chunks are assembled.
  for (const match of sql.matchAll(/\bjson_build_object\s*\(/gu)) {
    let depth = 1;
    let quote = null;
    let commas = 0;
    const start = match.index + match[0].length;
    let index = start;
    for (; index < sql.length && depth > 0; index += 1) {
      const character = sql[index];
      if (quote) {
        if (character === quote) {
          if (sql[index + 1] === quote) index += 1;
          else quote = null;
        }
      } else if (character === "'" || character === '"') quote = character;
      else if (character === "(") depth += 1;
      else if (character === ")") depth -= 1;
      else if (character === "," && depth === 1) commas += 1;
    }
    const argumentsCount = sql.slice(start, index - 1).trim() ? commas + 1 : 0;
    assert.ok(
      argumentsCount <= 100,
      `constructor has ${argumentsCount} arguments`,
    );
  }
});

test("v1 e o SQL antigo byte a byte; v2 acrescenta a lista fechada nos tres predicados", () => {
  assert.equal(sha256(buildFinancialCatalogSql(1)), V1_SQL_SHA256);
  const v2 = buildFinancialCatalogSql(2);
  assert.equal(LATEST_FINANCIAL_CATALOG_VERSION, 2);
  assert.equal(buildFinancialCatalogSql(), v2);
  assert.equal(v2.match(/IN \(VALUES /gu)?.length, 3);
  for (const [table, columns] of Object.entries(FINANCIAL_EQUIVALENT_COLUMNS))
    for (const column of columns)
      assert.ok(v2.includes(`('${table}', '${column}')`), `${table}.${column}`);
  for (const column of [
    "pointsBalance",
    "deltaPoints",
    "publicRatingSum",
    "publicRatingCount",
  ])
    assert.ok(!buildFinancialCatalogSql(1).includes(column));
  assert.throws(() => buildFinancialCatalogSql(3), {
    code: "FINANCIAL_CATALOG_VERSION_UNSUPPORTED",
  });
});

const POINTS_ENTRY = Object.freeze({
  table: "StoreCustomerAccount",
  columns: ["id", "tenantId", "pointsBalance"],
  identity: ["id"],
  scope: ["tenantId"],
  money: ["pointsBalance"],
  group: null,
});

test("normalizacao: equivalente declarada so vale no v2; coluna nao declarada nunca", () => {
  assert.equal(
    normalizeFinancialCatalog([POINTS_ENTRY], { version: 2 })[0].money[0],
    "pointsBalance",
  );
  assert.throws(
    () => normalizeFinancialCatalog([POINTS_ENTRY], { version: 1 }),
    { code: "FINANCIAL_CATALOG_INVALID" },
  );
  assert.throws(
    () =>
      normalizeFinancialCatalog(
        [
          {
            ...POINTS_ENTRY,
            columns: ["id", "tenantId", "pointsWhatever"],
            money: ["pointsWhatever"],
          },
        ],
        { version: 2 },
      ),
    { code: "FINANCIAL_CATALOG_INVALID" },
  );
});

async function commit(adapter) {
  const result = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(AT),
    createId: () => BACKUP_ID,
  });
  return { result, manifest: adapter.objects.get(result.manifestKey).json };
}

test("backup novo grava financialCatalogVersion 2 e pede o catalogo v2 a snapshot", async () => {
  const adapter = new FakeAdapter();
  const { manifest } = await commit(adapter);
  assert.equal(manifest.financialCatalogVersion, 2);
  assert.deepEqual(adapter.snapshotCatalogVersions, [2]);
});

test("restore de backup v2 recalcula o restaurado no v2", async () => {
  const adapter = new FakeAdapter();
  const { result } = await commit(adapter);
  const report = await executeRestore({
    config: restoreConfig(),
    adapter,
    manifestKey: result.manifestKey,
    clock: () => new Date("2026-10-09T07:00:00.000Z"),
    createId: () => DRILL_ID,
  });
  assert.equal(report.status, "VERIFIED");
  assert.deepEqual(adapter.snapshotCatalogVersions, [2, 2]);
});

test("restore de backup ANTIGO (manifesto sem versao) recalcula no v1 e continua VERIFIED", async () => {
  const adapter = new FakeAdapter();
  const { result, manifest } = await commit(adapter);
  // O manifesto exatamente como o motor anterior gravava: sem o campo.
  const legacy = { ...manifest };
  delete legacy.financialCatalogVersion;
  const body = Buffer.from(`${JSON.stringify(legacy)}\n`);
  adapter.objects.set(result.manifestKey, {
    ...adapter.objects.get(result.manifestKey),
    body,
    json: legacy,
  });
  const report = await executeRestore({
    config: restoreConfig(),
    adapter,
    manifestKey: result.manifestKey,
    clock: () => new Date("2026-10-09T07:00:00.000Z"),
    createId: () => DRILL_ID,
  });
  assert.equal(report.status, "VERIFIED");
  assert.equal(report.financialFingerprintMatch, true);
  assert.deepEqual(adapter.snapshotCatalogVersions, [2, 1]);
});

test("manifesto: versao 2 valida; 1 explicita, 3 e texto sao recusados; v1 com coluna v2 e recusado", async () => {
  const adapter = new FakeAdapter();
  const { result, manifest } = await commit(adapter);
  const expected = { manifestKey: result.manifestKey };
  assert.doesNotThrow(() => validateManifest(manifest, expected));
  for (const version of [1, 3, "2", 0]) {
    assert.throws(
      () =>
        validateManifest(
          { ...manifest, financialCatalogVersion: version },
          expected,
        ),
      { code: "MANIFEST_INVALID" },
      String(version),
    );
  }
  const legacy = { ...manifest };
  delete legacy.financialCatalogVersion;
  assert.doesNotThrow(() => validateManifest(legacy, expected));

  // Catalogo com pontos so e coerente com v2: sem a versao, e recusado.
  const withPoints = [...manifest.financialCatalog, POINTS_ENTRY];
  const pointsManifest = {
    ...legacy,
    financialCatalog: withPoints,
    financialCatalogSha256: financialCatalogSha256(withPoints),
    financialFingerprint: {
      ...manifest.financialFingerprint,
      tables: {
        ...manifest.financialFingerprint.tables,
        StoreCustomerAccount: {
          rows: "2",
          sum_pointsBalance: "155",
          digest: "0123456789abcdef0123456789abcdef",
        },
      },
    },
  };
  assert.throws(() => validateManifest(pointsManifest, expected), {
    code: "FINANCIAL_CATALOG_INVALID",
  });
});
