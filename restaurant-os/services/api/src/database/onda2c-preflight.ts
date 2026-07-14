import { Client } from 'pg';

export const ONDA2C_PREFLIGHT_PHASES = ['pre-migration', 'strict'] as const;

export type Onda2cPreflightPhase = (typeof ONDA2C_PREFLIGHT_PHASES)[number];

export type Onda2cFinding = { edge: string; violations: number };

export const ONDA2C_QUIESCED_WRITER_FLAGS = [
  'PATTERN_MONITOR_ENABLED',
  'CONSOLIDATION_MONITOR_ENABLED',
  'ALERTS_ENGINE_ENABLED',
  'DEADLINE_MONITOR_ENABLED',
  'OUTCOME_MONITOR_ENABLED',
  'INITIATIVE_MONITOR_ENABLED',
] as const;

export interface Onda2cPreflightResult {
  ready: boolean;
  phase: Onda2cPreflightPhase;
  databaseMode: 'bootstrap' | 'existing-database';
  findings: Onda2cFinding[];
}

export interface Onda2cStrictWaitResult {
  result: Onda2cPreflightResult;
  attempts: number;
  timedOut: boolean;
}

export interface Onda2cStrictWaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  inspect?: (
    configuredUrl: string,
    phase: Onda2cPreflightPhase,
  ) => Promise<Onda2cPreflightResult>;
}

type Queryable = Pick<Client, 'query'>;

const SAFE_SCHEMA = /^[a-z_][a-z0-9_]{0,62}$/;
const PREFLIGHT_RELATIONS = [
  'Branch',
  'AiInsight',
  'AiForecast',
  'OperationalMetricSnapshot',
  'OperationalAlert',
] as const;

const STRICT_TABLES = [
  ...PREFLIGHT_RELATIONS,
  'BackgroundJobLease',
  'BackgroundJobWatermark',
] as const;

type ColumnExpectation = {
  table: string;
  column: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  datetimePrecision?: number;
  defaultExpression?: string;
};

const STRICT_COLUMNS: readonly ColumnExpectation[] = [
  {
    table: 'AiInsight',
    column: 'stateKey',
    dataType: 'text',
    udtName: 'text',
    nullable: true,
  },
  {
    table: 'AiForecast',
    column: 'slotStartsAt',
    dataType: 'timestamp without time zone',
    udtName: 'timestamp',
    nullable: true,
    datetimePrecision: 3,
  },
  ...requiredJobColumns(
    'BackgroundJobLease',
    ['name', 'text', 'text'],
    ['ownerToken', 'text', 'text'],
    ['fence', 'bigint', 'int8', '0'],
    ['heartbeatAt', 'timestamp without time zone', 'timestamp', undefined, 3],
    [
      'leaseExpiresAt',
      'timestamp without time zone',
      'timestamp',
      undefined,
      3,
    ],
    ['updatedAt', 'timestamp without time zone', 'timestamp', undefined, 3],
  ),
  ...requiredJobColumns(
    'BackgroundJobWatermark',
    ['name', 'text', 'text'],
    ['lastClaimedAt', 'timestamp without time zone', 'timestamp', undefined, 3],
    [
      'lastCompletedAt',
      'timestamp without time zone',
      'timestamp',
      undefined,
      3,
      true,
    ],
    ['updatedAt', 'timestamp without time zone', 'timestamp', undefined, 3],
  ),
];

type ForeignKeyExpectation = {
  table: string;
  name: string;
  columns: string[];
  parentTable: string;
  parentColumns: string[];
};

const STRICT_FOREIGN_KEYS: readonly ForeignKeyExpectation[] = [
  {
    table: 'AiInsight',
    name: 'AiInsight_tenantId_branchId_fkey',
    columns: ['tenantId', 'branchId'],
    parentTable: 'Branch',
    parentColumns: ['tenantId', 'id'],
  },
  {
    table: 'AiForecast',
    name: 'AiForecast_tenantId_branchId_fkey',
    columns: ['tenantId', 'branchId'],
    parentTable: 'Branch',
    parentColumns: ['tenantId', 'id'],
  },
  {
    table: 'OperationalMetricSnapshot',
    name: 'OperationalMetricSnapshot_tenantId_branchId_fkey',
    columns: ['tenantId', 'branchId'],
    parentTable: 'Branch',
    parentColumns: ['tenantId', 'id'],
  },
];

type IndexExpectation = {
  table: string;
  name: string;
  columns: string[];
  unique: boolean;
  predicate?: 'active-operational-alert';
};

const STRICT_INDEXES: readonly IndexExpectation[] = [
  {
    table: 'AiInsight',
    name: 'AiInsight_tenantId_branchId_stateKey_key',
    columns: ['tenantId', 'branchId', 'stateKey'],
    unique: true,
  },
  {
    table: 'AiForecast',
    name: 'AiForecast_tenantId_branchId_targetType_slotStartsAt_key',
    columns: ['tenantId', 'branchId', 'targetType', 'slotStartsAt'],
    unique: true,
  },
  {
    table: 'OperationalAlert',
    name: 'OperationalAlert_active_entity_key',
    columns: ['tenantId', 'branchId', 'type', 'entity', 'entityId'],
    unique: true,
    predicate: 'active-operational-alert',
  },
  {
    table: 'BackgroundJobLease',
    name: 'BackgroundJobLease_leaseExpiresAt_idx',
    columns: ['leaseExpiresAt'],
    unique: false,
  },
  {
    table: 'BackgroundJobWatermark',
    name: 'BackgroundJobWatermark_lastClaimedAt_idx',
    columns: ['lastClaimedAt'],
    unique: false,
  },
];

export function parseOnda2cPreflightPhase(
  value: string | undefined,
): Onda2cPreflightPhase | null {
  return ONDA2C_PREFLIGHT_PHASES.includes(value as Onda2cPreflightPhase)
    ? (value as Onda2cPreflightPhase)
    : null;
}

export function inspectOnda2cWriterQuiescence(
  environment: Record<string, string | undefined>,
): Onda2cFinding[] {
  return ONDA2C_QUIESCED_WRITER_FLAGS.filter(
    (name) => environment[name] !== 'false',
  ).map((name) => ({
    edge: `configuration.writer.${name}`,
    violations: 1,
  }));
}

export async function runOnda2cPreflight(
  configuredUrl: string,
  phase: Onda2cPreflightPhase,
): Promise<Onda2cPreflightResult> {
  const url = new URL(configuredUrl);
  const schema = url.searchParams.get('schema');
  url.searchParams.delete('schema');
  if (schema && !SAFE_SCHEMA.test(schema)) {
    throw new Error('DATABASE_URL schema is invalid');
  }

  const client = new Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 5_000,
    query_timeout: 35_000,
  });
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN READ ONLY');
    transactionOpen = true;
    await client.query(`SET LOCAL statement_timeout = '30s'`);
    if (schema) {
      const schemaState = await client.query<{ present: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_namespace WHERE nspname = $1
         ) AS present`,
        [schema],
      );
      if (!schemaState.rows[0]?.present) {
        await client.query('ROLLBACK');
        transactionOpen = false;
        return {
          ready: false,
          phase,
          databaseMode: 'bootstrap',
          findings: [{ edge: 'schema.missing', violations: 1 }],
        };
      }
      await client.query(`SET LOCAL search_path TO "${schema}"`);
    }

    const result = await inspectOnda2cDatabase(client, phase);
    await client.query('ROLLBACK');
    transactionOpen = false;
    return result;
  } finally {
    if (transactionOpen) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    await client.end();
  }
}

export async function waitForOnda2cStrict(
  configuredUrl: string,
  options: Onda2cStrictWaitOptions = {},
): Promise<Onda2cStrictWaitResult> {
  const timeoutMs = options.timeoutMs ?? 180_000;
  const intervalMs = options.intervalMs ?? 2_000;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const inspect = options.inspect ?? runOnda2cPreflight;
  const deadline = now() + timeoutMs;
  let attempts = 0;
  let lastResult: Onda2cPreflightResult | undefined;
  let lastError: unknown;

  while (true) {
    attempts += 1;
    try {
      lastResult = await inspect(configuredUrl, 'strict');
      lastError = undefined;
      if (lastResult.ready) {
        return { result: lastResult, attempts, timedOut: false };
      }
    } catch (error: unknown) {
      lastError = error;
    }

    const remainingMs = deadline - now();
    if (remainingMs <= 0) {
      if (lastResult) {
        return { result: lastResult, attempts, timedOut: true };
      }
      throw lastError;
    }
    await sleep(Math.min(intervalMs, remainingMs));
  }
}

export async function inspectOnda2cDatabase(
  client: Queryable,
  phase: Onda2cPreflightPhase,
): Promise<Onda2cPreflightResult> {
  const relationState = await client.query<{
    relation: (typeof PREFLIGHT_RELATIONS)[number];
    present: boolean;
  }>(
    `SELECT relation, to_regclass(format('%I', relation)) IS NOT NULL AS present
     FROM unnest($1::text[]) AS relation`,
    [[...PREFLIGHT_RELATIONS]],
  );
  const present = new Set(
    relationState.rows.filter((row) => row.present).map((row) => row.relation),
  );
  const findings: Onda2cFinding[] = [];

  await inspectTenantDrift(client, present, findings);
  await inspectActiveAlertDuplicates(client, present, findings);

  if (phase === 'strict') {
    await inspectStateBackfills(client, present, findings);
    await inspectStrictCatalog(client, findings);
  }

  const violations = findings.filter((finding) => finding.violations > 0);
  return {
    ready: violations.length === 0,
    phase,
    databaseMode: present.size === 0 ? 'bootstrap' : 'existing-database',
    findings: violations,
  };
}

async function inspectTenantDrift(
  client: Queryable,
  present: Set<string>,
  findings: Onda2cFinding[],
) {
  const tenantEdges = [
    ['AiInsight', 'AiInsight.branch'],
    ['AiForecast', 'AiForecast.branch'],
    ['OperationalMetricSnapshot', 'OperationalMetricSnapshot.branch'],
  ] as const;
  const existingChildren = tenantEdges.filter(([table]) => present.has(table));
  if (existingChildren.length > 0 && !present.has('Branch')) {
    findings.push({
      edge: 'schema.Branch.missing',
      violations: existingChildren.length,
    });
    return;
  }
  if (!present.has('Branch') || existingChildren.length === 0) return;

  const union = existingChildren
    .map(
      ([table, edge]) => `
        SELECT '${edge}' AS edge
        FROM "${table}" AS child
        LEFT JOIN "Branch" AS parent ON parent."id" = child."branchId"
        WHERE parent."id" IS NULL
           OR child."tenantId" IS DISTINCT FROM parent."tenantId"`,
    )
    .join('\nUNION ALL\n');
  const drift = await client.query<{ edge: string; violations: string }>(`
    SELECT edge, COUNT(*)::text AS violations
    FROM (${union}) AS violations
    GROUP BY edge
    ORDER BY edge
  `);
  findings.push(
    ...drift.rows.map((row) => ({
      edge: row.edge,
      violations: Number(row.violations),
    })),
  );
}

async function inspectActiveAlertDuplicates(
  client: Queryable,
  present: Set<string>,
  findings: Onda2cFinding[],
) {
  if (!present.has('OperationalAlert')) return;
  const duplicates = await client.query<{ groups: string }>(`
    SELECT COUNT(*)::text AS groups
    FROM (
      SELECT 1
      FROM "OperationalAlert"
      WHERE "status" IN ('OPEN', 'ACKNOWLEDGED')
        AND "entity" IS NOT NULL
        AND "entityId" IS NOT NULL
      GROUP BY "tenantId", "branchId", "type", "entity", "entityId"
      HAVING COUNT(*) > 1
    ) AS duplicate_groups
  `);
  findings.push({
    edge: 'OperationalAlert.active-entity-duplicates',
    violations: Number(duplicates.rows[0]?.groups ?? 0),
  });
}

async function inspectStateBackfills(
  client: Queryable,
  present: Set<string>,
  findings: Onda2cFinding[],
) {
  const stateColumns = await client.query<{ column_name: string }>(`
    SELECT table_name || '.' || column_name AS column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND (table_name, column_name) IN (
        ('AiInsight', 'stateKey'),
        ('AiForecast', 'slotStartsAt'),
        ('AiForecast', 'targetId')
      )
  `);
  const columns = new Set(stateColumns.rows.map((row) => row.column_name));
  if (present.has('AiInsight') && columns.has('AiInsight.stateKey')) {
    const drift = await client.query<{ violations: string }>(`
      WITH ranked AS (
        SELECT
          "stateKey",
          "title",
          ROW_NUMBER() OVER (
            PARTITION BY "tenantId", "branchId", "title"
            ORDER BY "createdAt" DESC, "id" DESC
          ) AS rank
        FROM "AiInsight"
        WHERE "type" = 'GENERAL'::"AiInsightType"
          AND "title" IN ('branch-operating-profile', 'hypotheses')
      )
      SELECT COUNT(*)::text AS violations
      FROM ranked
      WHERE (rank = 1 AND "stateKey" IS DISTINCT FROM "title")
         OR (rank > 1 AND "stateKey" IS NOT NULL)
    `);
    findings.push({
      edge: 'AiInsight.state-winner-drift',
      violations: Number(drift.rows[0]?.violations ?? 0),
    });
  }
  if (
    present.has('AiForecast') &&
    columns.has('AiForecast.slotStartsAt') &&
    columns.has('AiForecast.targetId')
  ) {
    const drift = await client.query<{ violations: string }>(`
      WITH candidates AS (
        SELECT
          "slotStartsAt",
          date_trunc('hour', "startsAt")
            + FLOOR(EXTRACT(MINUTE FROM "startsAt") / 10)::int
              * INTERVAL '10 minutes' AS expected_slot,
          ROW_NUMBER() OVER (
            PARTITION BY
              "tenantId",
              "branchId",
              "targetType",
              date_trunc('hour', "startsAt")
                + FLOOR(EXTRACT(MINUTE FROM "startsAt") / 10)::int
                  * INTERVAL '10 minutes'
            ORDER BY "startsAt" DESC, "createdAt" DESC, "id" DESC
          ) AS rank
        FROM "AiForecast"
        WHERE "targetType" = 'occupancy'
          AND "targetId" IS NULL
      )
      SELECT COUNT(*)::text AS violations
      FROM candidates
      WHERE (rank = 1 AND "slotStartsAt" IS DISTINCT FROM expected_slot)
         OR (rank > 1 AND "slotStartsAt" IS NOT NULL)
    `);
    findings.push({
      edge: 'AiForecast.occupancy-slot-winner-drift',
      violations: Number(drift.rows[0]?.violations ?? 0),
    });
  }
}

async function inspectStrictCatalog(
  client: Queryable,
  findings: Onda2cFinding[],
) {
  await inspectTables(client, findings);
  await inspectColumns(client, findings);
  await inspectForeignKeys(client, findings);
  await inspectPrimaryKeys(client, findings);
  await inspectIndexes(client, findings);
  await inspectRemovedLegacyConstraints(client, findings);
}

async function inspectTables(client: Queryable, findings: Onda2cFinding[]) {
  const rows = await client.query<{
    tableName: string;
    relationKind: string;
    persistence: string;
  }>(
    `SELECT relation.relname AS "tableName",
            relation.relkind AS "relationKind",
            relation.relpersistence AS persistence
       FROM pg_class AS relation
       JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = current_schema()
        AND relation.relname = ANY($1::text[])`,
    [[...STRICT_TABLES]],
  );
  const byName = new Map(rows.rows.map((row) => [row.tableName, row]));
  for (const table of STRICT_TABLES) {
    const row = byName.get(table);
    if (!row || row.relationKind !== 'r' || row.persistence !== 'p') {
      addCatalogFinding(findings, `table.${table}`);
    }
  }
}

async function inspectColumns(client: Queryable, findings: Onda2cFinding[]) {
  const tables = [...new Set(STRICT_COLUMNS.map((column) => column.table))];
  const result = await client.query<{
    tableName: string;
    columnName: string;
    dataType: string;
    udtName: string;
    nullable: boolean;
    datetimePrecision: number | null;
    defaultExpression: string | null;
  }>(
    `SELECT table_name AS "tableName",
            column_name AS "columnName",
            data_type AS "dataType",
            udt_name AS "udtName",
            is_nullable = 'YES' AS nullable,
            datetime_precision AS "datetimePrecision",
            column_default AS "defaultExpression"
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = ANY($1::text[])`,
    [tables],
  );
  const rows = new Map(
    result.rows.map((row) => [`${row.tableName}.${row.columnName}`, row]),
  );
  for (const expected of STRICT_COLUMNS) {
    const key = `${expected.table}.${expected.column}`;
    const actual = rows.get(key);
    if (
      !actual ||
      actual.dataType !== expected.dataType ||
      actual.udtName !== expected.udtName ||
      actual.nullable !== expected.nullable ||
      (expected.datetimePrecision !== undefined &&
        actual.datetimePrecision !== expected.datetimePrecision) ||
      normalizeDefault(actual.defaultExpression) !==
        normalizeDefault(expected.defaultExpression ?? null)
    ) {
      addCatalogFinding(findings, `column.${key}`);
    }
  }
}

async function inspectForeignKeys(
  client: Queryable,
  findings: Onda2cFinding[],
) {
  for (const expected of STRICT_FOREIGN_KEYS) {
    const result = await client.query<{
      constraintType: string;
      validated: boolean;
      deferrable: boolean;
      matchType: string;
      updateAction: string;
      deleteAction: string;
      parentTable: string;
      columns: string[];
      parentColumns: string[];
    }>(
      `SELECT constraint_record.contype AS "constraintType",
              constraint_record.convalidated AS validated,
              constraint_record.condeferrable AS deferrable,
              constraint_record.confmatchtype AS "matchType",
              constraint_record.confupdtype AS "updateAction",
              constraint_record.confdeltype AS "deleteAction",
              parent.relname AS "parentTable",
              ARRAY(
                SELECT attribute.attname
                  FROM unnest(constraint_record.conkey) WITH ORDINALITY
                    AS key(attnum, position)
                  JOIN pg_attribute AS attribute
                    ON attribute.attrelid = constraint_record.conrelid
                   AND attribute.attnum = key.attnum
                 ORDER BY key.position
              )::text[] AS columns,
              ARRAY(
                SELECT attribute.attname
                  FROM unnest(constraint_record.confkey) WITH ORDINALITY
                    AS key(attnum, position)
                  JOIN pg_attribute AS attribute
                    ON attribute.attrelid = constraint_record.confrelid
                   AND attribute.attnum = key.attnum
                 ORDER BY key.position
              )::text[] AS "parentColumns"
         FROM pg_constraint AS constraint_record
         JOIN pg_class AS child ON child.oid = constraint_record.conrelid
         JOIN pg_namespace AS child_namespace
           ON child_namespace.oid = child.relnamespace
         LEFT JOIN pg_class AS parent ON parent.oid = constraint_record.confrelid
         LEFT JOIN pg_namespace AS parent_namespace
           ON parent_namespace.oid = parent.relnamespace
        WHERE child_namespace.nspname = current_schema()
          AND child.relname = $1
          AND constraint_record.conname = $2
          AND (
            parent_namespace.nspname IS NULL
            OR parent_namespace.nspname = current_schema()
          )`,
      [expected.table, expected.name],
    );
    const actual = result.rows[0];
    if (
      !actual ||
      actual.constraintType !== 'f' ||
      !actual.validated ||
      actual.deferrable ||
      actual.matchType !== 's' ||
      actual.updateAction !== 'c' ||
      actual.deleteAction !== 'c' ||
      actual.parentTable !== expected.parentTable ||
      !sameArray(actual.columns, expected.columns) ||
      !sameArray(actual.parentColumns, expected.parentColumns)
    ) {
      addCatalogFinding(findings, `constraint.${expected.name}`);
    }
  }
}

async function inspectPrimaryKeys(
  client: Queryable,
  findings: Onda2cFinding[],
) {
  const expected = [
    ['BackgroundJobLease', 'BackgroundJobLease_pkey'],
    ['BackgroundJobWatermark', 'BackgroundJobWatermark_pkey'],
  ] as const;
  for (const [table, name] of expected) {
    const result = await client.query<{
      constraintType: string;
      validated: boolean;
      columns: string[];
    }>(
      `SELECT constraint_record.contype AS "constraintType",
              constraint_record.convalidated AS validated,
              ARRAY(
                SELECT attribute.attname
                  FROM unnest(constraint_record.conkey) WITH ORDINALITY
                    AS key(attnum, position)
                  JOIN pg_attribute AS attribute
                    ON attribute.attrelid = constraint_record.conrelid
                   AND attribute.attnum = key.attnum
                 ORDER BY key.position
              )::text[] AS columns
         FROM pg_constraint AS constraint_record
         JOIN pg_class AS relation ON relation.oid = constraint_record.conrelid
         JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = current_schema()
          AND relation.relname = $1
          AND constraint_record.conname = $2`,
      [table, name],
    );
    const actual = result.rows[0];
    if (
      !actual ||
      actual.constraintType !== 'p' ||
      !actual.validated ||
      !sameArray(actual.columns, ['name'])
    ) {
      addCatalogFinding(findings, `constraint.${name}`);
    }
  }
}

async function inspectIndexes(client: Queryable, findings: Onda2cFinding[]) {
  for (const expected of STRICT_INDEXES) {
    const result = await client.query<{
      tableName: string;
      accessMethod: string;
      unique: boolean;
      valid: boolean;
      ready: boolean;
      live: boolean;
      exclusion: boolean;
      keyCount: number;
      attributeCount: number;
      hasExpressions: boolean;
      predicate: string | null;
      columns: string[];
    }>(
      `SELECT table_record.relname AS "tableName",
              access_method.amname AS "accessMethod",
              index_record.indisunique AS unique,
              index_record.indisvalid AS valid,
              index_record.indisready AS ready,
              index_record.indislive AS live,
              index_record.indisexclusion AS exclusion,
              index_record.indnkeyatts AS "keyCount",
              index_record.indnatts AS "attributeCount",
              index_record.indexprs IS NOT NULL AS "hasExpressions",
              pg_get_expr(
                index_record.indpred,
                index_record.indrelid,
                true
              ) AS predicate,
              ARRAY(
                SELECT attribute.attname
                  FROM unnest(index_record.indkey) WITH ORDINALITY
                    AS key(attnum, position)
                  JOIN pg_attribute AS attribute
                    ON attribute.attrelid = index_record.indrelid
                   AND attribute.attnum = key.attnum
                 WHERE key.position <= index_record.indnkeyatts
                 ORDER BY key.position
              )::text[] AS columns
         FROM pg_index AS index_record
         JOIN pg_class AS index_relation
           ON index_relation.oid = index_record.indexrelid
         JOIN pg_namespace AS index_namespace
           ON index_namespace.oid = index_relation.relnamespace
         JOIN pg_class AS table_record ON table_record.oid = index_record.indrelid
         JOIN pg_namespace AS table_namespace
           ON table_namespace.oid = table_record.relnamespace
         JOIN pg_am AS access_method ON access_method.oid = index_relation.relam
        WHERE index_namespace.nspname = current_schema()
          AND table_namespace.nspname = current_schema()
          AND index_relation.relname = $1`,
      [expected.name],
    );
    const actual = result.rows[0];
    const predicateMatches = expected.predicate
      ? activeAlertPredicateMatches(actual?.predicate ?? null)
      : actual?.predicate === null;
    if (
      !actual ||
      actual.tableName !== expected.table ||
      actual.accessMethod !== 'btree' ||
      actual.unique !== expected.unique ||
      !actual.valid ||
      !actual.ready ||
      !actual.live ||
      actual.exclusion ||
      actual.keyCount !== expected.columns.length ||
      actual.attributeCount !== expected.columns.length ||
      actual.hasExpressions ||
      !predicateMatches ||
      !sameArray(actual.columns, expected.columns)
    ) {
      addCatalogFinding(findings, `index.${expected.name}`);
    }
  }
}

async function inspectRemovedLegacyConstraints(
  client: Queryable,
  findings: Onda2cFinding[],
) {
  const result = await client.query<{ constraintName: string }>(
    `SELECT constraint_record.conname AS "constraintName"
       FROM pg_constraint AS constraint_record
       JOIN pg_class AS relation ON relation.oid = constraint_record.conrelid
       JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = current_schema()
        AND constraint_record.conname = ANY($1::text[])`,
    [['AiInsight_branchId_fkey', 'AiForecast_branchId_fkey']],
  );
  for (const row of result.rows) {
    addCatalogFinding(findings, `legacy-constraint.${row.constraintName}`);
  }
}

function requiredJobColumns(
  table: string,
  ...columns: ReadonlyArray<
    readonly [
      name: string,
      dataType: string,
      udtName: string,
      defaultExpression?: string,
      datetimePrecision?: number,
      nullable?: boolean,
    ]
  >
): ColumnExpectation[] {
  return columns.map(
    ([
      column,
      dataType,
      udtName,
      defaultExpression,
      datetimePrecision,
      nullable = false,
    ]) => ({
      table,
      column,
      dataType,
      udtName,
      nullable,
      ...(defaultExpression === undefined ? {} : { defaultExpression }),
      ...(datetimePrecision === undefined ? {} : { datetimePrecision }),
    }),
  );
}

function normalizeDefault(value: string | null) {
  if (value === null) return null;
  return value
    .replace(/::(?:pg_catalog\.)?[a-zA-Z0-9_".]+/g, '')
    .replace(/[()'\s]/g, '')
    .toLowerCase();
}

function activeAlertPredicateMatches(value: string | null) {
  if (!value) return false;
  const normalized = value
    .replace(/::(?:pg_catalog\.)?[a-zA-Z0-9_".]+/g, '')
    .replace(/[()"\s]/g, '')
    .toLowerCase();
  return (
    normalized ===
    "status=anyarray['open','acknowledged']andentityisnotnullandentityidisnotnull"
  );
}

function sameArray(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function addCatalogFinding(findings: Onda2cFinding[], edge: string) {
  if (!findings.some((finding) => finding.edge === `catalog.${edge}`)) {
    findings.push({ edge: `catalog.${edge}`, violations: 1 });
  }
}
