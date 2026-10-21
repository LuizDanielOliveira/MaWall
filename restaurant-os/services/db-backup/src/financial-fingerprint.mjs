import { createHash } from "node:crypto";

import { BackupError, assertBackup } from "./errors.mjs";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const INTEGER_TEXT = /^-?\d+$/u;
const MD5 = /^[a-f0-9]{32}$/u;
const GROUP_CANDIDATES = Object.freeze([
  "status",
  "method",
  "type",
  "mode",
  "kind",
  "reason",
]);

/**
 * CATALOGO FINANCEIRO VERSIONADO (09/10/2026).
 *
 * v1 descobre dinheiro so pelo NOME (`*Cents` e `payPercentBps`). Desde
 * 29/09/2026 o schema tem colunas que valem dinheiro e nao terminam em
 * `Cents` — os PONTOS do clube (o resgate vira cupom com valor), a nota
 * publica MATERIALIZADA da loja, o preco em pontos de cada recompensa, as
 * regras de acumulo e as taxas aplicadas (bps) gravadas no pedido de canal,
 * no modificador e no cupom. Um restore que as devolvesse zeradas passava no
 * v1. O v2 acrescenta exatamente esta lista FECHADA, por tabela e coluna, e so
 * quando a coluna existe e e inteira.
 *
 * VERSAO E DO MANIFESTO, NAO DO CODIGO. O restore compara o catalogo do banco
 * restaurado com o do manifesto byte a byte (`financialCatalogsEqual`); se o
 * restore usasse sempre o catalogo mais novo, todo backup v1 ja gravado no R2
 * reprovaria com FINANCIAL_CATALOG_MISMATCH no dia do deploy. Por isso o
 * backup grava `financialCatalogVersion` e o restore recalcula o catalogo do
 * restaurado NA VERSAO DO MANIFESTO (ausente = 1).
 *
 * ORDEM DE DEPLOY: leitores antes de escritores. Os leitores antigos recusam
 * o campo novo e as colunas v2: `db-backup-watchdog` (MANIFEST_INVALID), o
 * watchdog EXTERNO em Cloudflare (`services/external-watchdog`, publicado a
 * mao com `wrangler deploy`; BACKUP_CORRUPT imediato) e qualquer estacao que
 * rode `verify`/`restore`. Todos vao ANTES do `mawall-backup` escrever o
 * primeiro manifesto v2 (roteiro `blk-backup-001-fechamento.md` §7).
 *
 * Esta lista e espelho de `MONEY_EQUIVALENT_COLUMNS` do contrato local
 * (`scripts/lib/financial-fingerprint.mjs`) e de `FINANCIAL_EQUIVALENT_COLUMNS`
 * do watchdog externo (`services/external-watchdog/src/contracts.mjs`); os
 * testes `scripts/tests/financial-catalog-equivalents.test.mjs` e
 * `services/external-watchdog/test/ops-backup-001-r2.test.mjs` reprovam se
 * divergirem.
 */
export const FINANCIAL_EQUIVALENT_COLUMNS = Object.freeze({
  BranchSettings: Object.freeze(["publicRatingSum", "publicRatingCount"]),
  ChannelOrderLink: Object.freeze([
    "commissionBpsApplied",
    "paymentFeeBpsApplied",
  ]),
  Coupon: Object.freeze(["percentOff"]),
  LoyaltyLedgerEntry: Object.freeze(["deltaPoints"]),
  LoyaltyProgram: Object.freeze([
    "pointsPerReal",
    "ratingBonusPoints",
    "maxPointsPerDay",
  ]),
  LoyaltyReward: Object.freeze(["costPoints"]),
  Modifier: Object.freeze(["priceMultiplierBps"]),
  StoreCustomerAccount: Object.freeze(["pointsBalance"]),
});

export const FINANCIAL_CATALOG_VERSIONS = Object.freeze([1, 2]);
export const LATEST_FINANCIAL_CATALOG_VERSION = 2;

/** Versao do catalogo de um manifest; ausente = 1 (backups anteriores). */
export function manifestFinancialCatalogVersion(manifest) {
  return manifest?.financialCatalogVersion ?? 1;
}

export function assertFinancialCatalogVersion(version) {
  assertBackup(
    FINANCIAL_CATALOG_VERSIONS.includes(version),
    "FINANCIAL_CATALOG_VERSION_UNSUPPORTED",
    "Versao de catalogo financeiro desconhecida por este codigo.",
  );
  return version;
}

function isMoneyColumn(table, column, version) {
  return (
    column.endsWith("Cents") ||
    column === "payPercentBps" ||
    (version >= 2 &&
      (FINANCIAL_EQUIVALENT_COLUMNS[table] ?? []).includes(column))
  );
}

/** O predicado SQL de "coluna de dinheiro" da versao pedida. */
function moneyPredicate(version) {
  const base = `right(column_info.column_name, 5) = 'Cents'
          OR column_info.column_name = 'payPercentBps'`;
  if (version < 2) return base;
  const pairs = Object.entries(FINANCIAL_EQUIVALENT_COLUMNS)
    .flatMap(([table, columns]) =>
      columns.map(
        (column) => `('${identifier(table)}', '${identifier(column)}')`,
      ),
    )
    .join(", ");
  return `${base}
          OR (column_info.table_name, column_info.column_name) IN (VALUES ${pairs})`;
}

/**
 * Discovers every persisted money column (see the versions above) and the
 * primary key that makes its row digest deterministic. This is deliberately
 * database-driven: a new `*Cents` column is covered by the next backup even
 * before this service is redeployed.
 */
export function buildFinancialCatalogSql(
  version = LATEST_FINANCIAL_CATALOG_VERSION,
) {
  assertFinancialCatalogVersion(version);
  if (version === 1) return LEGACY_CATALOG_SQL_V1;
  // As TRES ocorrencias do predicado (money, moneyArrays, unsupportedMoney)
  // ganham as equivalentes; uma so esquecida faria a coluna entrar no
  // catalogo sem a checagem de tipo.
  let replaced = 0;
  const sql = LEGACY_CATALOG_SQL_V1.replace(V1_MONEY_PREDICATE, () => {
    replaced += 1;
    return `(${moneyPredicate(version)})`;
  });
  assertBackup(
    replaced === 3,
    "FINANCIAL_CATALOG_SQL_INVALID",
    "O SQL do catalogo financeiro nao tem os tres predicados de dinheiro.",
  );
  return sql;
}

const V1_MONEY_PREDICATE =
  /right\(column_info\.column_name, 5\) = 'Cents'\s+OR column_info\.column_name = 'payPercentBps'/gu;

/** O SQL do v1 EXATAMENTE como era ate 09/10/2026 (backups ja gravados). */
const LEGACY_CATALOG_SQL_V1 = `
WITH columns_by_table AS (
  SELECT
    column_info.table_name,
    array_agg(column_info.column_name ORDER BY column_info.ordinal_position) AS columns,
    array_agg(column_info.column_name ORDER BY column_info.ordinal_position)
      FILTER (
        WHERE right(column_info.column_name, 5) = 'Cents'
           OR column_info.column_name = 'payPercentBps'
      ) AS money,
    array_agg(column_info.column_name ORDER BY column_info.ordinal_position)
      FILTER (
        WHERE (
          right(column_info.column_name, 5) = 'Cents'
          OR column_info.column_name = 'payPercentBps'
        )
          AND column_info.data_type = 'ARRAY'
          AND column_info.udt_name IN ('_int2', '_int4', '_int8', '_numeric')
      ) AS money_arrays,
    array_agg(column_info.column_name ORDER BY column_info.ordinal_position)
      FILTER (
        WHERE (
          right(column_info.column_name, 5) = 'Cents'
          OR column_info.column_name = 'payPercentBps'
        )
          AND NOT (
            column_info.data_type IN ('smallint', 'integer', 'bigint', 'numeric', 'decimal')
            OR (
              column_info.data_type = 'ARRAY'
              AND column_info.udt_name IN ('_int2', '_int4', '_int8', '_numeric')
            )
          )
      ) AS unsupported_money
  FROM information_schema.columns column_info
  JOIN information_schema.tables table_info
    ON table_info.table_catalog = column_info.table_catalog
   AND table_info.table_schema = column_info.table_schema
   AND table_info.table_name = column_info.table_name
  WHERE column_info.table_schema = 'public'
    AND table_info.table_type = 'BASE TABLE'
  GROUP BY column_info.table_name
), primary_keys AS (
  SELECT
    tc.table_name,
    array_agg(kcu.column_name ORDER BY kcu.ordinal_position) AS identity
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON kcu.constraint_catalog = tc.constraint_catalog
   AND kcu.constraint_schema = tc.constraint_schema
   AND kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema
   AND kcu.table_name = tc.table_name
  WHERE tc.table_schema = 'public'
    AND tc.constraint_type = 'PRIMARY KEY'
  GROUP BY tc.table_name
)
SELECT coalesce(
  json_agg(
    json_build_object(
      'table', c.table_name,
      'columns', c.columns,
      'identity', coalesce(pk.identity, ARRAY[]::text[]),
      'scope', array_remove(ARRAY[
        CASE WHEN 'tenantId' = ANY(c.columns) THEN 'tenantId' END,
        CASE WHEN 'branchId' = ANY(c.columns) THEN 'branchId' END
      ], NULL),
      'money', c.money,
      'moneyArrays', coalesce(c.money_arrays, ARRAY[]::text[]),
      'unsupportedMoney', coalesce(c.unsupported_money, ARRAY[]::text[]),
      'group', CASE
        WHEN 'status' = ANY(c.columns) THEN 'status'
        WHEN 'method' = ANY(c.columns) THEN 'method'
        WHEN 'type' = ANY(c.columns) THEN 'type'
        WHEN 'mode' = ANY(c.columns) THEN 'mode'
        WHEN 'kind' = ANY(c.columns) THEN 'kind'
        WHEN 'reason' = ANY(c.columns) THEN 'reason'
        ELSE NULL
      END
    ) ORDER BY c.table_name
  ),
  '[]'::json
)::text
FROM columns_by_table c
LEFT JOIN primary_keys pk ON pk.table_name = c.table_name
WHERE c.money IS NOT NULL;
`;

export function normalizeFinancialCatalog(
  value,
  { version = LATEST_FINANCIAL_CATALOG_VERSION } = {},
) {
  assertFinancialCatalogVersion(version);
  assertBackup(
    Array.isArray(value) && value.length > 0 && value.length <= 200,
    "FINANCIAL_CATALOG_INVALID",
    "O catalogo financeiro e invalido ou vazio.",
  );
  const seen = new Set();
  const normalized = value.map((raw) => {
    assertBackup(
      raw && typeof raw === "object" && !Array.isArray(raw),
      "FINANCIAL_CATALOG_INVALID",
      "Uma entrada do catalogo financeiro e invalida.",
    );
    const table = identifier(raw.table);
    assertBackup(
      !seen.has(table),
      "FINANCIAL_CATALOG_INVALID",
      "O catalogo financeiro contem tabela duplicada.",
    );
    seen.add(table);
    const columns = identifierArray(raw.columns, { minimum: 1 });
    const available = new Set(columns);
    const identity = identifierArray(raw.identity, { minimum: 1 });
    const scope = identifierArray(raw.scope ?? [], { minimum: 0 });
    const money = identifierArray(raw.money, { minimum: 1 });
    const moneyArrays = identifierArray(raw.moneyArrays ?? [], { minimum: 0 });
    const unsupportedMoney = identifierArray(raw.unsupportedMoney ?? [], {
      minimum: 0,
    });
    const group = raw.group === null ? null : identifier(raw.group);
    assertBackup(
      [...identity, ...scope, ...money, ...(group ? [group] : [])].every(
        (column) => available.has(column),
      ) &&
        money.every((column) => isMoneyColumn(table, column, version)) &&
        moneyArrays.every((column) => money.includes(column)) &&
        unsupportedMoney.length === 0 &&
        (!group || GROUP_CANDIDATES.includes(group)),
      "FINANCIAL_CATALOG_INVALID",
      "O catalogo financeiro referencia colunas invalidas.",
    );
    return Object.freeze({
      table,
      columns: Object.freeze(columns),
      identity: Object.freeze(identity),
      scope: Object.freeze(scope),
      money: Object.freeze(money),
      moneyArrays: Object.freeze(moneyArrays),
      group,
    });
  });
  normalized.sort((left, right) => left.table.localeCompare(right.table));
  return Object.freeze(normalized);
}

export function buildFinancialFingerprintExpression(rawCatalog) {
  const catalog = normalizeFinancialCatalog(rawCatalog);
  const tables = catalog.map(
    (entry) => `'${entry.table}', ${aggregateExpression(entry)}`,
  );
  const groups = catalog
    .filter((entry) => entry.group)
    .map((entry) => `'${entry.table}', ${groupExpression(entry)}`);
  return `json_build_object(
    'version', 2,
    'tables', ${jsonObjectExpression(tables)},
    'groups', ${jsonObjectExpression(groups)}
  )`;
}

/** PostgreSQL permits at most 100 function arguments (50 key/value pairs).
 * Keep each object constructor within that limit, including wide tables.
 * Concatenating disjoint object chunks changes no keys, text metrics or row
 * digests; the returned type stays json and existing manifests stay valid.
 */
function jsonObjectExpression(pairs) {
  const chunks = [];
  for (let index = 0; index < pairs.length; index += 50) {
    chunks.push(
      `json_build_object(${pairs.slice(index, index + 50).join(",\n      ")})`,
    );
  }
  if (chunks.length === 0) return "json_build_object()";
  if (chunks.length === 1) return chunks[0];
  return `((${chunks.map((chunk) => `${chunk}::jsonb`).join(" || ")})::json)`;
}

export function buildFinancialFingerprintSql(catalog) {
  return `SELECT (${buildFinancialFingerprintExpression(catalog)})::text;`;
}

export function validateFinancialFingerprint(value, rawCatalog) {
  const catalog = normalizeFinancialCatalog(rawCatalog);
  assertBackup(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      value.version === 2 &&
      plainObject(value.tables) &&
      plainObject(value.groups),
    "FINANCIAL_FINGERPRINT_INVALID",
    "A impressao digital financeira e invalida.",
  );
  assertExactKeys(
    value.tables,
    catalog.map(({ table }) => table),
  );
  assertExactKeys(
    value.groups,
    catalog.filter(({ group }) => group).map(({ table }) => table),
  );
  for (const entry of catalog) {
    validateAggregate(value.tables[entry.table], entry, true);
    if (!entry.group) continue;
    const buckets = value.groups[entry.table];
    assertBackup(
      plainObject(buckets) && Object.keys(buckets).length <= 1_000,
      "FINANCIAL_FINGERPRINT_INVALID",
      "Os recortes financeiros sao invalidos.",
    );
    for (const [bucket, aggregate] of Object.entries(buckets)) {
      assertBackup(
        MD5.test(bucket),
        "FINANCIAL_FINGERPRINT_INVALID",
        "Um recorte financeiro possui chave invalida.",
      );
      validateAggregate(aggregate, entry, false);
    }
  }
  return value;
}

export function financialFingerprintSha256(value, catalog) {
  validateFinancialFingerprint(value, catalog);
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

export function financialCatalogSha256(catalog) {
  return createHash("sha256")
    .update(stableJson(normalizeFinancialCatalog(catalog)))
    .digest("hex");
}

export function financialCatalogsEqual(left, right) {
  return (
    stableJson(normalizeFinancialCatalog(left)) ===
    stableJson(normalizeFinancialCatalog(right))
  );
}

export function compareFinancialFingerprints(left, right, catalog) {
  validateFinancialFingerprint(left, catalog);
  validateFinancialFingerprint(right, catalog);
  const expected = flattenFingerprint(left, catalog);
  const actual = flattenFingerprint(right, catalog);
  const firstDivergence = expected.find(
    (entry, index) => entry.value !== actual[index]?.value,
  );
  return Object.freeze({
    ok: !firstDivergence,
    comparedMetrics: expected.length,
    firstDivergence: firstDivergence?.path ?? null,
  });
}

function aggregateExpression(entry) {
  const digestColumns = unique([
    ...entry.scope,
    ...entry.identity,
    ...entry.money,
    ...(entry.group ? [entry.group] : []),
  ]).map((column) => `${quoteIdentifier(column)}::text`);
  const orderBy = entry.identity.map(quoteIdentifier).join(", ");
  const { joins, sums } = arrayMoneyJoins(entry);
  const metrics = ["'rows', count(*)::text"];
  for (const column of entry.money) {
    const sumExpression = sums.get(column) ?? quoteIdentifier(column);
    metrics.push(`'sum_${column}', coalesce(sum(${sumExpression}), 0)::text`);
  }
  metrics.push(
    `'digest', md5(coalesce(string_agg(md5(to_jsonb(ARRAY[${digestColumns.join(", ")}]::text[])::text), '' ORDER BY ${orderBy}), ''))`,
  );
  return `(SELECT ${jsonObjectExpression(metrics)} FROM ${quoteIdentifier(entry.table)}${joins})`;
}

function groupExpression(entry) {
  const { joins, sums } = arrayMoneyJoins(entry);
  const metrics = ["'rows', count(*)::text"];
  for (const column of entry.money) {
    const sumExpression = sums.get(column) ?? quoteIdentifier(column);
    metrics.push(`'sum_${column}', coalesce(sum(${sumExpression}), 0)::text`);
  }
  const grouped = `CASE
      WHEN ${quoteIdentifier(entry.group)} IS NULL THEN 'null:'
      ELSE 'text:' || ${quoteIdentifier(entry.group)}::text
    END`;
  return `(SELECT coalesce(json_object_agg(bucket.key, bucket.value ORDER BY bucket.key), '{}'::json) FROM (
    SELECT md5(${grouped}) AS key, ${jsonObjectExpression(metrics)} AS value
    FROM ${quoteIdentifier(entry.table)}${joins}
    GROUP BY ${grouped}
  ) bucket)`;
}

function arrayMoneyJoins(entry) {
  const sums = new Map();
  const joins = entry.moneyArrays
    .map((column, index) => {
      const alias = `money_array_${index}`;
      sums.set(column, `${alias}.amount`);
      return `
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(element), 0) AS amount
        FROM unnest(${quoteIdentifier(column)}) element
      ) ${alias} ON TRUE`;
    })
    .join("");
  return { joins, sums };
}

function flattenFingerprint(value, rawCatalog) {
  const rows = [];
  for (const entry of normalizeFinancialCatalog(rawCatalog)) {
    const aggregate = value.tables[entry.table];
    for (const metric of [
      "rows",
      ...entry.money.map((column) => `sum_${column}`),
      "digest",
    ]) {
      rows.push({
        path: `${entry.table}.${metric}`,
        value: String(aggregate[metric]),
      });
    }
    if (!entry.group) continue;
    for (const bucket of Object.keys(value.groups[entry.table]).sort()) {
      const grouped = value.groups[entry.table][bucket];
      for (const metric of [
        "rows",
        ...entry.money.map((column) => `sum_${column}`),
      ]) {
        rows.push({
          path: `${entry.table}[${entry.group}=${bucket}].${metric}`,
          value: String(grouped[metric]),
        });
      }
    }
  }
  return rows;
}

function validateAggregate(value, entry, includeDigest) {
  assertBackup(
    plainObject(value),
    "FINANCIAL_FINGERPRINT_INVALID",
    "Uma metrica financeira e invalida.",
  );
  const keys = [
    "rows",
    ...entry.money.map((column) => `sum_${column}`),
    ...(includeDigest ? ["digest"] : []),
  ];
  assertExactKeys(value, keys);
  assertBackup(
    keys
      .filter((key) => key !== "digest")
      .every(
        (key) =>
          typeof value[key] === "string" && INTEGER_TEXT.test(value[key]),
      ) &&
      (!includeDigest ||
        (typeof value.digest === "string" && MD5.test(value.digest))),
    "FINANCIAL_FINGERPRINT_INVALID",
    "Uma metrica financeira possui valor invalido.",
  );
}

function assertExactKeys(value, expected) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  assertBackup(
    actual.length === wanted.length &&
      actual.every((key, index) => key === wanted[index]),
    "FINANCIAL_FINGERPRINT_INVALID",
    "A impressao digital financeira possui campos inesperados.",
  );
}

function identifierArray(value, { minimum }) {
  assertBackup(
    Array.isArray(value) && value.length >= minimum && value.length <= 500,
    "FINANCIAL_CATALOG_INVALID",
    "Uma lista de colunas financeiras e invalida.",
  );
  const result = value.map(identifier);
  assertBackup(
    new Set(result).size === result.length,
    "FINANCIAL_CATALOG_INVALID",
    "Uma lista de colunas financeiras possui duplicatas.",
  );
  return result;
}

function identifier(value) {
  assertBackup(
    typeof value === "string" && IDENTIFIER.test(value),
    "FINANCIAL_CATALOG_INVALID",
    "O catalogo financeiro possui identificador inseguro.",
  );
  return value;
}

function quoteIdentifier(value) {
  identifier(value);
  return `"${value}"`;
}

function unique(values) {
  return [...new Set(values)];
}

function plainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (plainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function asFinancialError(error) {
  if (error instanceof BackupError) return error;
  return new BackupError(
    "FINANCIAL_FINGERPRINT_INVALID",
    "A impressao digital financeira nao pode ser validada.",
    { cause: error },
  );
}
