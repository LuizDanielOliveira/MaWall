import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';

import { inspectOnda2cDatabase } from './onda2c-preflight';

type CrossTenantInsert = {
  table: string;
  constraint: string;
  sql: string;
  values: (tenantId: string, branchId: string) => unknown[];
};

const CROSS_TENANT_INSERTS: CrossTenantInsert[] = [
  {
    table: 'AiInsight',
    constraint: 'AiInsight_tenantId_branchId_fkey',
    sql: `INSERT INTO "AiInsight"
      ("id", "tenantId", "branchId", "type", "title", "summary")
      VALUES ($1, $2, $3, 'GENERAL', 'isolation-probe', 'must fail')`,
    values: (tenantId, branchId) => [randomUUID(), tenantId, branchId],
  },
  {
    table: 'AiForecast',
    constraint: 'AiForecast_tenantId_branchId_fkey',
    sql: `INSERT INTO "AiForecast"
      ("id", "tenantId", "branchId", "targetType", "startsAt", "endsAt", "prediction")
      VALUES ($1, $2, $3, 'isolation-probe', NOW(), NOW() + INTERVAL '10 minutes', '{}'::jsonb)`,
    values: (tenantId, branchId) => [randomUUID(), tenantId, branchId],
  },
  {
    table: 'OperationalMetricSnapshot',
    constraint: 'OperationalMetricSnapshot_tenantId_branchId_fkey',
    sql: `INSERT INTO "OperationalMetricSnapshot"
      ("id", "tenantId", "branchId", "riskLevel")
      VALUES ($1, $2, $3, 'isolation-probe')`,
    values: (tenantId, branchId) => [randomUUID(), tenantId, branchId],
  },
];

describe('AI and operational database boundaries', () => {
  let client: Client;
  let baseConnectionString: string;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const url = new URL(connectionString);
    url.searchParams.delete('schema');
    baseConnectionString = url.toString();
    client = new Client({ connectionString: baseConnectionString });
    await client.connect();
    // Banco descartavel proprio: as tabelas nascem no `public` dele, e a URL ja
    // aponta para o banco certo. Fixar search_path num nome de schema que nao
    // existe mais deixaria a conexao cega para as proprias tabelas.
    await client.query(`SET search_path TO public`);
  });

  afterAll(async () => {
    await client.end();
  });

  it('accepts a clean migrated catalog in strict mode', async () => {
    const result = await inspectOnda2cDatabase(client, 'strict');

    expect(result).toMatchObject({
      ready: true,
      phase: 'strict',
      databaseMode: 'existing-database',
      findings: [],
    });
  });

  it('accepts bootstrap only before migrations', async () => {
    const fixtureSchema = `mawall_fixture_${randomUUID().replaceAll('-', '')}`;
    const fixture = new Client({ connectionString: baseConnectionString });
    await fixture.connect();

    try {
      await fixture.query(`CREATE SCHEMA "${fixtureSchema}"`);
      await fixture.query(`SET search_path TO "${fixtureSchema}"`);

      await expect(
        inspectOnda2cDatabase(fixture, 'pre-migration'),
      ).resolves.toMatchObject({
        ready: true,
        databaseMode: 'bootstrap',
        findings: [],
      });
      const strict = await inspectOnda2cDatabase(fixture, 'strict');
      expect(strict.ready).toBe(false);
      expect(strict.findings).toContainEqual({
        edge: 'catalog.table.Branch',
        violations: 1,
      });
    } finally {
      await fixture.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await fixture.end();
    }
  });

  it('keeps pre-migration recovery-safe while strict detects partial backfill', async () => {
    const tenantId = randomUUID();
    const branchId = randomUUID();

    await client.query('BEGIN');
    try {
      await insertTenant(tenantId, 'partial-backfill');
      await client.query(
        `INSERT INTO "Branch"
          ("id", "tenantId", "name", "slug", "updatedAt")
         VALUES ($1, $2, 'Partial backfill', $3, NOW())`,
        [branchId, tenantId, `partial-${randomUUID()}`],
      );
      await client.query(
        `INSERT INTO "AiInsight"
          ("id", "tenantId", "branchId", "type", "title", "summary", "stateKey")
         VALUES ($1, $2, $3, 'GENERAL', 'branch-operating-profile', 'partial', NULL)`,
        [randomUUID(), tenantId, branchId],
      );
      await client.query(
        `INSERT INTO "AiForecast"
          ("id", "tenantId", "branchId", "targetType", "targetId", "slotStartsAt",
           "startsAt", "endsAt", "prediction")
         VALUES ($1, $2, $3, 'occupancy', NULL, NULL,
                 '2026-07-14T10:03:00Z', '2026-07-14T12:00:00Z', '{}'::jsonb)`,
        [randomUUID(), tenantId, branchId],
      );

      await expect(
        inspectOnda2cDatabase(client, 'pre-migration'),
      ).resolves.toMatchObject({ ready: true, findings: [] });

      const strict = await inspectOnda2cDatabase(client, 'strict');
      expect(strict.ready).toBe(false);
      expect(strict.findings).toEqual(
        expect.arrayContaining([
          {
            edge: 'AiInsight.state-winner-drift',
            violations: 1,
          },
          {
            edge: 'AiForecast.occupancy-slot-winner-drift',
            violations: 1,
          },
        ]),
      );
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('rejects an index with the expected name but the wrong predicate', async () => {
    await client.query('BEGIN');
    try {
      await client.query(`
        DROP INDEX "OperationalAlert_active_entity_key";
        CREATE UNIQUE INDEX "OperationalAlert_active_entity_key"
          ON "OperationalAlert"(
            "tenantId", "branchId", "type", "entity", "entityId"
          )
          WHERE "status" = 'OPEN'
            AND "entity" IS NOT NULL
            AND "entityId" IS NOT NULL;
      `);

      const strict = await inspectOnda2cDatabase(client, 'strict');
      expect(strict.ready).toBe(false);
      expect(strict.findings).toContainEqual({
        edge: 'catalog.index.OperationalAlert_active_entity_key',
        violations: 1,
      });
      await expect(
        inspectOnda2cDatabase(client, 'pre-migration'),
      ).resolves.toMatchObject({ ready: true, findings: [] });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it.each(CROSS_TENANT_INSERTS)(
    'rejects a cross-tenant branch in $table',
    async ({ constraint, sql, values }) => {
      const tenantA = randomUUID();
      const tenantB = randomUUID();
      const branchB = randomUUID();

      await client.query('BEGIN');
      try {
        await insertTenant(tenantA, 'child');
        await insertTenant(tenantB, 'branch-owner');
        await client.query(
          `INSERT INTO "Branch"
            ("id", "tenantId", "name", "slug", "updatedAt")
           VALUES ($1, $2, 'Foreign branch', $3, NOW())`,
          [branchB, tenantB, `foreign-${randomUUID()}`],
        );

        await expect(
          client.query(sql, values(tenantA, branchB)),
        ).rejects.toMatchObject({
          code: '23503',
          constraint,
        });
      } finally {
        await client.query('ROLLBACK');
      }
    },
  );

  it('executes the migration preflight against a real legacy mismatch', async () => {
    const migration = await readFile(
      join(
        process.cwd(),
        'prisma',
        'migrations',
        '20260714004000_background_job_coordination_and_tenant_ai',
        'migration.sql',
      ),
      'utf8',
    );
    const preflight = migration.match(/DO \$\$[\s\S]*?END \$\$;/)?.[0];
    expect(preflight).toBeDefined();

    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const branchB = randomUUID();

    await client.query('BEGIN');
    try {
      // The fixture reproduces the state immediately before this migration:
      // branch ownership was checked only by branchId, not by tenantId.
      await client.query(
        `ALTER TABLE "AiInsight"
         DROP CONSTRAINT "AiInsight_tenantId_branchId_fkey"`,
      );
      await insertTenant(tenantA, 'preflight-child');
      await insertTenant(tenantB, 'preflight-parent');
      await client.query(
        `INSERT INTO "Branch"
          ("id", "tenantId", "name", "slug", "updatedAt")
         VALUES ($1, $2, 'Preflight branch', $3, NOW())`,
        [branchB, tenantB, `preflight-${randomUUID()}`],
      );
      await client.query(
        `INSERT INTO "AiInsight"
          ("id", "tenantId", "branchId", "type", "title", "summary")
         VALUES ($1, $2, $3, 'GENERAL', 'preflight-probe', 'must fail closed')`,
        [randomUUID(), tenantA, branchB],
      );

      let preflightFailure: unknown;
      try {
        await client.query(preflight!);
      } catch (error: unknown) {
        preflightFailure = error;
      }
      expect(preflightFailure).toBeInstanceOf(Error);
      const databaseError = preflightFailure as Error & { code?: string };
      expect(databaseError.code).toBe('23514');
      expect(databaseError.message).toContain(
        'Tenant isolation preflight failed at AiInsight.branch',
      );
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('fails closed on a same-named FK with the wrong definition before removing the legacy FK', async () => {
    const migration = await readFile(
      join(
        process.cwd(),
        'prisma',
        'migrations',
        '20260714004000_background_job_coordination_and_tenant_ai',
        'migration.sql',
      ),
      'utf8',
    );

    await client.query('BEGIN');
    try {
      await client.query(`
        ALTER TABLE "AiInsight"
          DROP CONSTRAINT "AiInsight_tenantId_branchId_fkey";
        ALTER TABLE "AiInsight"
          ADD CONSTRAINT "AiInsight_tenantId_branchId_fkey"
          FOREIGN KEY ("branchId") REFERENCES "Branch"("id")
          ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
        ALTER TABLE "AiInsight"
          ADD CONSTRAINT "AiInsight_branchId_fkey"
          FOREIGN KEY ("branchId") REFERENCES "Branch"("id")
          ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
      `);
      await client.query('SAVEPOINT wrong_same_named_constraint');

      let migrationFailure: unknown;
      try {
        await client.query(migration);
      } catch (error: unknown) {
        migrationFailure = error;
      }
      expect(migrationFailure).toBeInstanceOf(Error);
      const databaseError = migrationFailure as Error & { code?: string };
      expect(databaseError.code).toBe('23514');
      expect(databaseError.message).toContain(
        'Tenant isolation constraint definition mismatch at AiInsight.branch',
      );

      await client.query('ROLLBACK TO SAVEPOINT wrong_same_named_constraint');
      const remainingConstraints = await client.query<{ conname: string }>(
        `SELECT conname
         FROM pg_constraint
        WHERE conrelid = '"AiInsight"'::regclass
           AND conname = ANY($1::text[])
         ORDER BY conname`,
        [['AiInsight_branchId_fkey', 'AiInsight_tenantId_branchId_fkey']],
      );
      expect(remainingConstraints.rows).toEqual([
        { conname: 'AiInsight_branchId_fkey' },
        { conname: 'AiInsight_tenantId_branchId_fkey' },
      ]);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('backfills deterministic winners without deleting legacy history', async () => {
    const fixtureSchema = `mawall_fixture_${randomUUID().replaceAll('-', '')}`;
    const fixture = new Client({ connectionString: baseConnectionString });
    await fixture.connect();

    try {
      await fixture.query(`CREATE SCHEMA "${fixtureSchema}"`);
      await fixture.query(`SET search_path TO "${fixtureSchema}"`);
      await fixture.query(`
        CREATE TYPE "AiInsightType" AS ENUM ('GENERAL');
        CREATE TABLE "AiInsight" (
          "id" TEXT PRIMARY KEY,
          "tenantId" TEXT NOT NULL,
          "branchId" TEXT NOT NULL,
          "type" "AiInsightType" NOT NULL,
          "title" TEXT NOT NULL,
          "summary" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL
        );
        CREATE TABLE "AiForecast" (
          "id" TEXT PRIMARY KEY,
          "tenantId" TEXT NOT NULL,
          "branchId" TEXT NOT NULL,
          "targetType" TEXT NOT NULL,
          "targetId" TEXT,
          "startsAt" TIMESTAMP(3) NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL
        );
        INSERT INTO "AiInsight"
          ("id", "tenantId", "branchId", "type", "title", "summary", "createdAt")
        VALUES
          ('insight-old', 'tenant-a', 'branch-a', 'GENERAL', 'branch-operating-profile', 'old', '2026-07-13T19:00:00Z'),
          ('insight-new', 'tenant-a', 'branch-a', 'GENERAL', 'branch-operating-profile', 'new', '2026-07-13T20:00:00Z'),
          ('insight-history', 'tenant-a', 'branch-a', 'GENERAL', 'episode', 'history', '2026-07-13T21:00:00Z');
        INSERT INTO "AiForecast"
          ("id", "tenantId", "branchId", "targetType", "targetId", "startsAt", "createdAt")
        VALUES
          ('forecast-old', 'tenant-a', 'branch-a', 'occupancy', NULL, '2026-07-13T20:00:00Z', '2026-07-13T20:00:01Z'),
          ('forecast-new', 'tenant-a', 'branch-a', 'occupancy', NULL, '2026-07-13T20:09:59Z', '2026-07-13T20:10:00Z'),
          ('forecast-directed-legacy', 'tenant-a', 'branch-a', 'occupancy', 'floor-a', '2026-07-13T20:09:59.900Z', '2026-07-13T20:11:00Z'),
          ('forecast-history', 'tenant-a', 'branch-a', 'revenue', NULL, '2026-07-13T20:05:00Z', '2026-07-13T20:05:01Z');
      `);

      const migration = await readFile(
        join(
          process.cwd(),
          'prisma',
          'migrations',
          '20260714003000_ai_state_idempotency',
          'migration.sql',
        ),
        'utf8',
      );
      await executeMigrationAsPrismaBatch(fixture, migration);

      const insights = await fixture.query<{
        id: string;
        stateKey: string | null;
      }>(
        `SELECT "id", "stateKey"
         FROM "AiInsight"
         ORDER BY "id"`,
      );
      expect(insights.rows).toEqual([
        { id: 'insight-history', stateKey: null },
        { id: 'insight-new', stateKey: 'branch-operating-profile' },
        { id: 'insight-old', stateKey: null },
      ]);

      const forecasts = await fixture.query<{
        id: string;
        targetId: string | null;
        slot: string | null;
      }>(
        `SELECT "id", "targetId", to_char("slotStartsAt", 'YYYY-MM-DD"T"HH24:MI:SS') AS slot
         FROM "AiForecast"
         ORDER BY "id"`,
      );
      expect(forecasts.rows).toEqual([
        {
          id: 'forecast-directed-legacy',
          targetId: 'floor-a',
          slot: null,
        },
        { id: 'forecast-history', targetId: null, slot: null },
        {
          id: 'forecast-new',
          targetId: null,
          slot: '2026-07-13T20:00:00',
        },
        { id: 'forecast-old', targetId: null, slot: null },
      ]);

      // Reproduz uma aplicação parcial/manual antes do retry: chaves trocadas,
      // perdedor com chave arbitrária e um forecast direcionado em colisão.
      await fixture.query(`
        UPDATE "AiInsight"
        SET "stateKey" = CASE "id"
          WHEN 'insight-old' THEN 'stale-arbitrary-key'
          WHEN 'insight-new' THEN 'hypotheses'
          WHEN 'insight-history' THEN 'branch-operating-profile'
        END
        WHERE "id" IN ('insight-old', 'insight-new', 'insight-history');
        UPDATE "AiForecast"
        SET "slotStartsAt" = '2026-07-13T20:00:00Z'
        WHERE "id" IN ('forecast-old', 'forecast-directed-legacy');
      `);
      await executeMigrationAsPrismaBatch(fixture, migration);

      await fixture.query(`
        CREATE UNIQUE INDEX "AiInsight_tenantId_branchId_stateKey_key"
          ON "AiInsight"("tenantId", "branchId", "stateKey");
        CREATE UNIQUE INDEX "AiForecast_tenantId_branchId_targetType_slotStartsAt_key"
          ON "AiForecast"("tenantId", "branchId", "targetType", "slotStartsAt");
      `);

      // Simula falha parcial + escrita da versão legada antes do retry. A
      // migration precisa mover a chave para o novo vencedor sem apagar linhas.
      await fixture.query(`
        INSERT INTO "AiInsight"
          ("id", "tenantId", "branchId", "type", "title", "summary", "createdAt")
        VALUES
          ('insight-retry-newer', 'tenant-a', 'branch-a', 'GENERAL', 'branch-operating-profile', 'retry newer', '2026-07-13T22:00:00Z');
        INSERT INTO "AiForecast"
          ("id", "tenantId", "branchId", "targetType", "targetId", "slotStartsAt", "startsAt", "createdAt")
        VALUES
          ('forecast-retry-newer', 'tenant-a', 'branch-a', 'occupancy', NULL, NULL, '2026-07-13T20:09:59.500Z', '2026-07-13T22:00:00Z'),
          ('forecast-directed-keyed', 'tenant-a', 'branch-a', 'occupancy', 'floor-b', '2026-07-13T21:00:00Z', '2026-07-13T21:00:00Z', '2026-07-13T22:00:00Z');
      `);
      await executeMigrationAsPrismaBatch(fixture, migration);

      const retriedInsights = await fixture.query<{
        id: string;
        stateKey: string | null;
      }>(
        `SELECT "id", "stateKey"
         FROM "AiInsight"
         WHERE "title" = 'branch-operating-profile'
         ORDER BY "id"`,
      );
      expect(retriedInsights.rows).toEqual([
        { id: 'insight-new', stateKey: null },
        { id: 'insight-old', stateKey: null },
        {
          id: 'insight-retry-newer',
          stateKey: 'branch-operating-profile',
        },
      ]);
      const retriedForecasts = await fixture.query<{
        id: string;
        targetId: string | null;
        slot: string | null;
      }>(
        `SELECT "id", "targetId", to_char("slotStartsAt", 'YYYY-MM-DD"T"HH24:MI:SS') AS slot
         FROM "AiForecast"
         WHERE "targetType" = 'occupancy'
         ORDER BY "id"`,
      );
      expect(retriedForecasts.rows).toEqual([
        {
          id: 'forecast-directed-keyed',
          targetId: 'floor-b',
          slot: '2026-07-13T21:00:00',
        },
        {
          id: 'forecast-directed-legacy',
          targetId: 'floor-a',
          slot: null,
        },
        { id: 'forecast-new', targetId: null, slot: null },
        { id: 'forecast-old', targetId: null, slot: null },
        {
          id: 'forecast-retry-newer',
          targetId: null,
          slot: '2026-07-13T20:00:00',
        },
      ]);

      await expect(
        fixture.query<{ insight: boolean; forecast: boolean }>(`
          SELECT
            to_regprocedure('"_backfill_ai_insight_state_key"()') IS NOT NULL AS insight,
            to_regprocedure('"_backfill_ai_forecast_slot"()') IS NOT NULL AS forecast
        `),
      ).resolves.toMatchObject({
        rows: [{ insight: false, forecast: false }],
      });
    } finally {
      await fixture.query('ROLLBACK').catch(() => undefined);
      await fixture.query('SET search_path TO public');
      await fixture.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await fixture.end();
    }
  });

  it('persists lease fencing and watermark state with the expected indexes', async () => {
    const leaseName = `lease-${randomUUID()}`;
    const watermarkName = `watermark-${randomUUID()}`;

    await client.query('BEGIN');
    try {
      await client.query(
        `INSERT INTO "BackgroundJobLease"
          ("name", "ownerToken", "fence", "heartbeatAt", "leaseExpiresAt", "updatedAt")
         VALUES ($1, $2, $3::bigint, NOW(), NOW() + INTERVAL '30 seconds', NOW())`,
        [leaseName, randomUUID(), '9007199254740993'],
      );
      await client.query(
        `INSERT INTO "BackgroundJobWatermark"
          ("name", "lastClaimedAt", "lastCompletedAt", "updatedAt")
         VALUES ($1, NOW(), NULL, NOW())`,
        [watermarkName],
      );

      await expect(
        client.query<{ fence: string }>(
          `SELECT "fence"::text AS fence
           FROM "BackgroundJobLease"
           WHERE "name" = $1`,
          [leaseName],
        ),
      ).resolves.toMatchObject({
        rows: [{ fence: '9007199254740993' }],
      });

      const indexes = await client.query<{ indexname: string }>(
        `SELECT indexname
         FROM pg_indexes
         WHERE schemaname = current_schema()
           AND indexname = ANY($1::text[])`,
        [
          [
            'BackgroundJobLease_leaseExpiresAt_idx',
            'BackgroundJobWatermark_lastClaimedAt_idx',
          ],
        ],
      );
      expect(indexes.rows.map((row) => row.indexname).sort()).toEqual([
        'BackgroundJobLease_leaseExpiresAt_idx',
        'BackgroundJobWatermark_lastClaimedAt_idx',
      ]);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('allows only one active alert for the same scoped entity key', async () => {
    const tenantId = randomUUID();
    const branchId = randomUUID();
    const entityId = randomUUID();
    const insertAlert = `INSERT INTO "OperationalAlert"
      ("id", "tenantId", "branchId", "severity", "status", "type", "title", "message", "entity", "entityId", "updatedAt")
      VALUES ($1, $2, $3, 'WARNING', $4::"AlertStatus", 'reservation.no_show', 'Probe', 'Probe', 'Reservation', $5, NOW())`;

    await client.query('BEGIN');
    try {
      await insertTenant(tenantId, 'alert');
      await client.query(
        `INSERT INTO "Branch"
          ("id", "tenantId", "name", "slug", "updatedAt")
         VALUES ($1, $2, 'Alert branch', $3, NOW())`,
        [branchId, tenantId, `alert-${randomUUID()}`],
      );
      await client.query(insertAlert, [
        randomUUID(),
        tenantId,
        branchId,
        'OPEN',
        entityId,
      ]);

      await client.query('SAVEPOINT duplicate_active_alert');
      await expect(
        client.query(insertAlert, [
          randomUUID(),
          tenantId,
          branchId,
          'ACKNOWLEDGED',
          entityId,
        ]),
      ).rejects.toMatchObject({
        code: '23505',
        constraint: 'OperationalAlert_active_entity_key',
      });
      await client.query('ROLLBACK TO SAVEPOINT duplicate_active_alert');

      await expect(
        client.query(insertAlert, [
          randomUUID(),
          tenantId,
          branchId,
          'RESOLVED',
          entityId,
        ]),
      ).resolves.toMatchObject({ rowCount: 1 });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  async function insertTenant(id: string, suffix: string) {
    await client.query(
      `INSERT INTO "Tenant" ("id", "name", "slug", "updatedAt")
       VALUES ($1, $2, $3, NOW())`,
      [id, `Boundary ${suffix}`, `${suffix}-${randomUUID()}`],
    );
  }
});

/**
 * Execute the file as one PostgreSQL request, matching Prisma Migrate's
 * production execution semantics. Splitting statements here would hide
 * invalid transaction control inside a procedure when legacy rows exist.
 */
async function executeMigrationAsPrismaBatch(
  client: Client,
  migration: string,
) {
  await client.query(migration);
}
