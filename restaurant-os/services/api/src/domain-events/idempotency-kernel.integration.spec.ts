import type { ConfigService } from '@nestjs/config';
import { IdempotencyKeyStatus, UnitOfMeasure } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { createCommandFingerprint } from './canonical-command-fingerprint';
import { DomainEventsService } from './domain-events.service';
import { decideKernelJournal } from './idempotency-kernel-state';
import { IdempotencyService } from './idempotency.service';

jest.setTimeout(60_000);

describe('transactional idempotency kernel database contract', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
  let contextA: TenantContextService;
  let contextB: TenantContextService;
  let contextControl: TenantContextService;
  let serviceA: IdempotencyService;
  let serviceB: IdempotencyService;
  const tenantIds = new Set<string>();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    contextA = new TenantContextService();
    contextB = new TenantContextService();
    contextControl = new TenantContextService();
    prismaA = new PrismaService(config, contextA);
    prismaB = new PrismaService(config, contextB);
    prismaControl = new PrismaService(config, contextControl);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
    serviceA = new IdempotencyService(prismaA);
    serviceB = new IdempotencyService(prismaB);
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    for (const tenantId of tenantIds) {
      await controlWithin(tenantId, () =>
        prismaControl.outboxEvent.deleteMany({ where: { tenantId } }),
      );
      await controlWithin(tenantId, () =>
        prismaControl.eventStoreEntry.deleteMany({ where: { tenantId } }),
      );
      await controlWithin(tenantId, () =>
        prismaControl.auditLog.deleteMany({
          where: { tenantId, entity: 'IdempotencyKernelProof' },
        }),
      );
      await controlWithin(tenantId, () =>
        prismaControl.idempotencyKey.deleteMany({ where: { tenantId } }),
      );
      await controlWithin(tenantId, () =>
        prismaControl.stockMovement.deleteMany({ where: { tenantId } }),
      );
      await controlWithin(tenantId, () =>
        prismaControl.ingredient.deleteMany({ where: { tenantId } }),
      );
      await contextControl.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Remover tenant do banco descartável IDEM-02',
        },
        () => prismaControl.tenant.deleteMany({ where: { id: tenantId } }),
      );
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  it('applies IDEM-01 then PUB-01 without creating a new enum label and scrubs public receipts into legacy OUTCOME_UNKNOWN', async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error('DATABASE_URL is required');
    const schema = `idem_pub_migration_${randomUUID().replaceAll('-', '')}`;
    const client = new Client({ connectionString: databaseUrl });
    const idemMigration = await readFile(
      join(
        process.cwd(),
        'prisma/migrations/20260812020000_idempotency_transaction_kernel/migration.sql',
      ),
      'utf8',
    );
    const pubMigration = await readFile(
      join(
        process.cwd(),
        'prisma/migrations/20260812045000_pub01_public_order_idempotency/migration.sql',
      ),
      'utf8',
    );

    await client.connect();
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET search_path TO "${schema}"`);
      await client.query(`
        CREATE TYPE "IdempotencyKeyStatus" AS ENUM (
          'IN_PROGRESS', 'COMPLETED', 'FAILED'
        );
        CREATE TABLE "IdempotencyKey" (
          "id" TEXT PRIMARY KEY,
          "tenantId" TEXT NOT NULL,
          "branchId" TEXT,
          "scope" TEXT NOT NULL,
          "key" TEXT NOT NULL,
          "requestHash" TEXT,
          "status" "IdempotencyKeyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
          "response" JSONB,
          "resourceType" TEXT,
          "resourceId" TEXT,
          "expiresAt" TIMESTAMP(3) NOT NULL,
          "leaseExpiresAt" TIMESTAMP(3),
          "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE ("tenantId", "scope", "key")
        );
        CREATE TABLE "PublicOrderTicket" ("id" TEXT PRIMARY KEY);
      `);
      await client.query(
        `INSERT INTO "IdempotencyKey" (
          "id", "tenantId", "branchId", "scope", "key", "requestHash",
          "status", "response", "expiresAt"
        ) VALUES ($1, $2, $3, $4, $5, $6, 'COMPLETED', $7::jsonb, $8)`,
        [
          'public-completed-legacy',
          'tenant-1',
          'branch-1',
          'branch:branch-1:public-order.create',
          'public-key-legacy',
          'b'.repeat(64),
          JSON.stringify({ trackingToken: 'legacy-secret' }),
          new Date('9999-12-31T23:59:59.999Z'),
        ],
      );

      await client.query(idemMigration);
      await client.query(
        `INSERT INTO "IdempotencyKey" (
          "id", "tenantId", "branchId", "scope", "key", "requestHash",
          "fingerprintVersion", "receiptVersion", "status", "response",
          "expiresAt", "attemptCount", "completedAt"
        ) VALUES ($1, $2, $3, $4, $5, $6, 1, 2, 'COMPLETED', $7::jsonb,
          $8, 1, CURRENT_TIMESTAMP)`,
        [
          'public-completed-versioned',
          'tenant-1',
          'branch-1',
          'branch:branch-1:public-order.create',
          'public-key-versioned',
          'c'.repeat(64),
          JSON.stringify({ trackingToken: 'versioned-secret' }),
          new Date('9999-12-31T23:59:59.999Z'),
        ],
      );
      await client.query(
        `INSERT INTO "IdempotencyKey" (
          "id", "tenantId", "branchId", "scope", "key", "requestHash",
          "fingerprintVersion", "receiptVersion", "status", "response",
          "expiresAt", "attemptCount", "failedAt", "lastFailureCode"
        ) VALUES ($1, $2, $3, $4, $5, $6, 1, 1, 'FAILED', NULL,
          $7, 1, CURRENT_TIMESTAMP, 'COMMAND_FAILED')`,
        [
          'kernel-failed-versioned',
          'tenant-1',
          'branch-1',
          'branch:branch-1:proof.retryable',
          'kernel-key-versioned',
          'd'.repeat(64),
          new Date('9999-12-31T23:59:59.999Z'),
        ],
      );

      const legacyUpdatedAt = new Date('2000-01-01T00:00:00.000Z');
      await client.query(
        `UPDATE "IdempotencyKey"
         SET "updatedAt" = $1
         WHERE "id" LIKE 'public-completed-%'`,
        [legacyUpdatedAt],
      );

      await client.query(pubMigration);

      const publicRows = await client.query<{
        id: string;
        status: string;
        response: unknown;
        fingerprintVersion: number | null;
        receiptVersion: number | null;
        failedAt: Date | null;
        lastFailureCode: string | null;
        requestHash: string | null;
        updatedAt: Date;
      }>(`
        SELECT "id", "status"::text AS "status", "response",
          "fingerprintVersion", "receiptVersion", "failedAt",
          "lastFailureCode", "requestHash", "updatedAt"
        FROM "IdempotencyKey"
        WHERE "id" LIKE 'public-completed-%'
        ORDER BY "id"
      `);
      expect(publicRows.rows).toHaveLength(2);
      for (const row of publicRows.rows) {
        expect(row).toMatchObject({
          status: 'FAILED',
          response: null,
          fingerprintVersion: null,
          receiptVersion: null,
          lastFailureCode: 'PUB01_LEGACY_BEARER_SCRUBBED',
        });
        expect(row.failedAt).toBeInstanceOf(Date);
        expect(row.updatedAt.getTime()).toBeGreaterThan(
          legacyUpdatedAt.getTime(),
        );
        expect(
          decideKernelJournal(
            {
              status: 'FAILED',
              requestHash: row.requestHash,
              fingerprintVersion: row.fingerprintVersion,
              leaseExpiresAt: null,
            },
            { requestHash: 'f'.repeat(64), fingerprintVersion: 1 },
            new Date(),
          ),
        ).toEqual({ action: 'OUTCOME_UNKNOWN' });
      }

      await expect(
        client.query(`
          UPDATE "IdempotencyKey"
          SET "status" = 'COMPLETED',
              "response" = '{"trackingToken":"older-replica-secret"}'::jsonb
          WHERE "id" = 'public-completed-legacy'
        `),
      ).rejects.toMatchObject({ code: '23514' });

      const retryable = await client.query<{
        status: string;
        fingerprintVersion: number | null;
      }>(`
        SELECT "status"::text AS "status", "fingerprintVersion"
        FROM "IdempotencyKey"
        WHERE "id" = 'kernel-failed-versioned'
      `);
      expect(retryable.rows).toEqual([
        { status: 'FAILED', fingerprintVersion: 1 },
      ]);

      const enumLabels = await client.query<{ enumlabel: string }>(
        `SELECT e.enumlabel
         FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
         JOIN pg_namespace n ON n.oid = t.typnamespace
         WHERE n.nspname = $1 AND t.typname = 'IdempotencyKeyStatus'
         ORDER BY e.enumsortorder`,
        [schema],
      );
      expect(enumLabels.rows.map(({ enumlabel }) => enumlabel)).toEqual([
        'IN_PROGRESS',
        'COMPLETED',
        'FAILED',
      ]);
      const forbiddenRows = await client.query<{ count: string }>(`
        SELECT COUNT(*)::text AS "count"
        FROM "IdempotencyKey"
        WHERE "status"::text = 'FAILED_RETRYABLE'
      `);
      expect(forbiddenRows.rows[0]?.count).toBe('0');
    } finally {
      await client.query('SET search_path TO public');
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await client.end();
    }
  });

  it('commits exactly one effect/audit/outbox for 50 requests across two replicas', async () => {
    const fixture = await seedTenant(prismaControl, contextControl, 'fifty');
    tenantIds.add(fixture.tenantId);
    const key = `kernel-${randomUUID()}`;
    let handlerInvocations = 0;
    const handler = async ({
      id,
      tx,
    }: Parameters<
      Parameters<IdempotencyService['runTransactional']>[0]['handler']
    >[0]) => {
      handlerInvocations += 1;
      await tx.auditLog.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          userId: 'actor-1',
          action: 'idempotency.kernel_effect',
          entity: 'IdempotencyKernelProof',
          entityId: id,
        },
      });
      await tx.outboxEvent.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          aggregateType: 'IdempotencyKernelProof',
          aggregateId: id,
          eventType: 'idempotency.kernel_effect',
          topic: 'internal.idempotency.kernel-effect.v1',
          partitionKey: `${fixture.tenantId}:${fixture.branchId}`,
          payload: { commandId: id },
        },
      });
      return {
        commandId: id,
        accepted: true,
        committedAt: new Date('2026-08-12T12:00:00.000Z'),
      };
    };
    const options = {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      actorId: 'actor-1',
      scope: 'proof.execute',
      key,
      request: {
        totalCents: 3_000,
        items: [{ productId: 'burger', quantity: 1 }],
      },
      handler,
    };

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        index % 2 === 0
          ? contextA.runWithTenant(fixture.tenantId, () =>
              serviceA.runTransactional(options),
            )
          : contextB.runWithTenant(fixture.tenantId, () =>
              serviceB.runTransactional(options),
            ),
      ),
    );

    expect(handlerInvocations).toBe(1);
    expect(new Set(results.map((result) => result.commandId)).size).toBe(1);
    expect(results.every((result) => result.accepted)).toBe(true);
    expect(
      results.every(
        (result) => result.committedAt === '2026-08-12T12:00:00.000Z',
      ),
    ).toBe(true);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: {
            tenantId: fixture.tenantId,
            entity: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.idempotencyKey.findMany({
          where: { tenantId: fixture.tenantId },
          select: {
            status: true,
            attemptCount: true,
            fingerprintVersion: true,
            receiptVersion: true,
            leaseOwner: true,
            leaseExpiresAt: true,
            response: true,
          },
        }),
      ),
    ).resolves.toEqual([
      expect.objectContaining({
        status: IdempotencyKeyStatus.COMPLETED,
        attemptCount: 1,
        fingerprintVersion: 1,
        receiptVersion: 1,
        leaseOwner: null,
        leaseExpiresAt: null,
        response: expect.objectContaining({
          kind: 'mawall.idempotency-command-receipt',
        }) as unknown,
      }),
    ]);
  });

  it('routes a real nested stock service into the journal transaction across two replicas', async () => {
    const fixture = await seedTenant(
      prismaControl,
      contextControl,
      'ambient-stock',
    );
    tenantIds.add(fixture.tenantId);
    const ingredient = await controlWithin(fixture.tenantId, () =>
      prismaControl.ingredient.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          name: 'Farinha',
          unit: UnitOfMeasure.KG,
          currentStock: 0,
          minimumStock: 0,
          averageCostCents: 700,
        },
      }),
    );
    const user: JwtPayload = {
      sub: 'stock-operator',
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      email: 'stock@mawall.invalid',
    };
    const stockA = buildStockService(prismaA);
    const stockB = buildStockService(prismaB);
    const key = `stock-${randomUUID()}`;
    let handlerInvocations = 0;
    const invoke = (replica: 'A' | 'B') => {
      const context = replica === 'A' ? contextA : contextB;
      const kernel = replica === 'A' ? serviceA : serviceB;
      const stock = replica === 'A' ? stockA : stockB;
      return context.runWithTenant(fixture.tenantId, () =>
        kernel.runTransactional({
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          actorId: user.sub,
          scope: 'stock.manual-in',
          key,
          request: {
            ingredientId: ingredient.id,
            quantity: 5,
            unitCostCents: 700,
            reason: 'Reposição',
          },
          // 50 chamadas iguais entram em fila atras da primeira. Com a suite
          // de integracao inteira rodando numa maquina de 4 nucleos, a fila
          // passava da espera padrao (5 s) e os ultimos recebiam "em
          // processamento" (gate:attest de 12/10/2026; sozinho, 3 de 3
          // verdes). Este teste prova uma execucao so e o journal na mesma
          // transacao entre replicas, nao o prazo da espera: ele usa o teto
          // que o kernel aceita (30 s), cabendo no jest.setTimeout de 60 s.
          waitTimeoutMs: 30_000,
          handler: async () => {
            handlerInvocations += 1;
            return stock.manualIn(user, {
              ingredientId: ingredient.id,
              quantity: 5,
              unitCostCents: 700,
              reason: 'Reposição',
            });
          },
        }),
      );
    };

    const settled = await Promise.allSettled(
      Array.from({ length: 50 }, (_, index) =>
        invoke(index % 2 === 0 ? 'A' : 'B'),
      ),
    );
    const failures = settled.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(failures).toEqual([]);
    const results = settled
      .filter(
        (
          result,
        ): result is PromiseFulfilledResult<
          Awaited<ReturnType<typeof invoke>>
        > => result.status === 'fulfilled',
      )
      .map((result) => result.value);

    expect(handlerInvocations).toBe(1);
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(
      Number(
        (
          await controlWithin(fixture.tenantId, () =>
            prismaControl.ingredient.findUniqueOrThrow({
              where: { id: ingredient.id },
              select: { currentStock: true },
            }),
          )
        ).currentStock,
      ),
    ).toBe(5);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.stockMovement.count({
          where: { tenantId: fixture.tenantId, ingredientId: ingredient.id },
        }),
      ),
    ).resolves.toBe(1);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: { tenantId: fixture.tenantId, action: 'stock.manual_in' },
        }),
      ),
    ).resolves.toBe(1);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.outboxEvent.count({
          where: { tenantId: fixture.tenantId, eventType: 'stock.manual_in' },
        }),
      ),
    ).resolves.toBe(1);
  });

  it('rolls back a nested stock effect, audit and outbox before retrying once', async () => {
    const fixture = await seedTenant(
      prismaControl,
      contextControl,
      'ambient-rollback',
    );
    tenantIds.add(fixture.tenantId);
    const ingredient = await controlWithin(fixture.tenantId, () =>
      prismaControl.ingredient.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          name: 'Açúcar',
          unit: UnitOfMeasure.KG,
          currentStock: 0,
          minimumStock: 0,
        },
      }),
    );
    const user: JwtPayload = {
      sub: 'stock-operator',
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      email: 'stock@mawall.invalid',
    };
    const stock = buildStockService(prismaA);
    const key = `stock-${randomUUID()}`;
    const options = {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      actorId: user.sub,
      scope: 'stock.manual-in',
      key,
      request: { ingredientId: ingredient.id, quantity: 2 },
    };

    await expect(
      contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.runTransactional({
          ...options,
          handler: async () => {
            await stock.manualIn(user, {
              ingredientId: ingredient.id,
              quantity: 2,
            });
            throw new Error('simulated response construction failure');
          },
        }),
      ),
    ).rejects.toThrow('simulated response construction failure');
    await expect(
      controlWithin(fixture.tenantId, () =>
        stockProof(prismaControl, fixture, ingredient.id),
      ),
    ).resolves.toEqual({ stock: 0, movements: 0, audits: 0, outbox: 0 });

    await contextA.runWithTenant(fixture.tenantId, () =>
      serviceA.runTransactional({
        ...options,
        handler: () =>
          stock.manualIn(user, {
            ingredientId: ingredient.id,
            quantity: 2,
          }),
      }),
    );
    await expect(
      controlWithin(fixture.tenantId, () =>
        stockProof(prismaControl, fixture, ingredient.id),
      ),
    ).resolves.toEqual({ stock: 2, movements: 1, audits: 1, outbox: 1 });
  });

  it('replays the committed receipt when the first caller loses the response', async () => {
    const fixture = await seedTenant(
      prismaControl,
      contextControl,
      'lost-response',
    );
    tenantIds.add(fixture.tenantId);
    const key = `kernel-${randomUUID()}`;
    let handlerInvocations = 0;
    const options = {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      actorId: 'actor-1',
      scope: 'proof.lost-response',
      key,
      request: { operation: 'commit-before-http-response' },
      handler: async ({
        id,
        tx,
      }: Parameters<
        Parameters<IdempotencyService['runTransactional']>[0]['handler']
      >[0]) => {
        handlerInvocations += 1;
        await createProofEffects(tx, fixture, id);
        return {
          commandId: id,
          committedAt: new Date('2026-08-12T12:00:00.000Z'),
        };
      },
    };

    // O caller pode desaparecer depois que o COMMIT aconteceu e antes de
    // observar a resposta. Uma nova replica precisa consultar o receipt, nao
    // executar o handler outra vez.
    await contextA.runWithTenant(fixture.tenantId, () =>
      serviceA.runTransactional(options),
    );
    const replay = await contextB.runWithTenant(fixture.tenantId, () =>
      serviceB.runTransactional(options),
    );

    expect(handlerInvocations).toBe(1);
    expect(replay).toEqual({
      commandId: expect.any(String) as string,
      committedAt: '2026-08-12T12:00:00.000Z',
    });
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: {
            tenantId: fixture.tenantId,
            entity: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
  });

  it('returns 409 for different items with the same total and creates no second effect', async () => {
    const fixture = await seedTenant(
      prismaControl,
      contextControl,
      'fingerprint',
    );
    tenantIds.add(fixture.tenantId);
    const key = `kernel-${randomUUID()}`;
    const execute = (request: unknown) =>
      contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.runTransactional({
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          actorId: 'actor-1',
          scope: 'proof.fingerprint',
          key,
          request,
          handler: async ({ id, tx }) => {
            await tx.auditLog.create({
              data: {
                tenantId: fixture.tenantId,
                branchId: fixture.branchId,
                action: 'idempotency.kernel_effect',
                entity: 'IdempotencyKernelProof',
                entityId: id,
              },
            });
            return { commandId: id };
          },
        }),
      );

    await execute({
      totalCents: 3_000,
      items: [{ productId: 'burger', quantity: 1 }],
    });
    await expect(
      execute({
        totalCents: 3_000,
        items: [{ productId: 'pasta', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'IDEMPOTENCY_FINGERPRINT_MISMATCH' },
    });
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: {
            tenantId: fixture.tenantId,
            entity: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
  });

  it('rolls back effect and outbox, persists versioned FAILED, then completes attempt 2', async () => {
    const fixture = await seedTenant(prismaControl, contextControl, 'rollback');
    tenantIds.add(fixture.tenantId);
    const key = `kernel-${randomUUID()}`;
    const request = { operation: 'rollback-proof' };
    const invoke = (
      handler: Parameters<IdempotencyService['runTransactional']>[0]['handler'],
    ) =>
      contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.runTransactional({
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          actorId: 'actor-1',
          scope: 'proof.rollback',
          key,
          request,
          handler,
        }),
      );
    const failure = new Error('simulated pre-commit response failure');

    await expect(
      invoke(async ({ id, tx }) => {
        await createProofEffects(tx, fixture, id);
        throw failure;
      }),
    ).rejects.toBe(failure);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: {
            tenantId: fixture.tenantId,
            entity: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(0);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(0);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.idempotencyKey.findFirstOrThrow({
          where: { tenantId: fixture.tenantId },
          select: { status: true, attemptCount: true, lastFailureCode: true },
        }),
      ),
    ).resolves.toEqual({
      status: IdempotencyKeyStatus.FAILED,
      attemptCount: 1,
      lastFailureCode: 'COMMAND_FAILED',
    });

    // FAILED versionado pertence ao dreno automatico do kernel: nao consome o
    // teto legado, nao aparece na fila humana e nao pode ser reconciliado para
    // COMPLETED por fora (o que eliminaria a tentativa segura numero 2).
    await expect(
      contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.ambiguousLoad(fixture.tenantId, fixture.branchId),
      ),
    ).resolves.toMatchObject({ count: 0 });
    await expect(
      contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.listAmbiguous(fixture.tenantId, fixture.branchId),
      ),
    ).resolves.toEqual([]);
    const retryable = await controlWithin(fixture.tenantId, () =>
      prismaControl.idempotencyKey.findFirstOrThrow({
        where: { tenantId: fixture.tenantId, key },
        select: { id: true },
      }),
    );
    await expect(
      contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.reconcileAmbiguous({
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          actorId: 'actor-1',
          id: retryable.id,
          confirmation: 'RECONCILE_IDEMPOTENCY|versioned-not-visible',
          reason: 'Journal versionado deve retornar somente ao kernel.',
        }),
      ),
    ).rejects.toThrow('Comando idempotente nao encontrado.');
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: {
            tenantId: fixture.tenantId,
            entity: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(0);

    const recovered = await invoke(async ({ id, attempt, tx }) => {
      await createProofEffects(tx, fixture, id);
      return { commandId: id, attempt };
    });
    expect(recovered).toMatchObject({ attempt: 2 });
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.idempotencyKey.findFirstOrThrow({
          where: { tenantId: fixture.tenantId },
          select: { status: true, attemptCount: true },
        }),
      ),
    ).resolves.toEqual({
      status: IdempotencyKeyStatus.COMPLETED,
      attemptCount: 2,
    });
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.auditLog.count({
          where: {
            tenantId: fixture.tenantId,
            entity: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'IdempotencyKernelProof',
          },
        }),
      ),
    ).resolves.toBe(1);
  });

  it('reclaims an expired IN_PROGRESS journal with a new fencing owner', async () => {
    const fixture = await seedTenant(prismaControl, contextControl, 'expired');
    tenantIds.add(fixture.tenantId);
    const key = `kernel-${randomUUID()}`;
    const scope = 'proof.expired';
    const request = { operation: 'recover-expired' };
    const fingerprint = createCommandFingerprint({
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      actorId: 'actor-1',
      scope,
      payload: request,
    });
    const expiredLease = new Date(Date.now() - 1_000);
    await controlWithin(fixture.tenantId, () =>
      prismaControl.idempotencyKey.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          scope: `branch:${fixture.branchId}:${scope}`,
          key,
          requestHash: fingerprint.digest,
          fingerprintVersion: fingerprint.version,
          receiptVersion: 1,
          status: IdempotencyKeyStatus.IN_PROGRESS,
          expiresAt: new Date('9999-12-31T23:59:59.999Z'),
          leaseOwner: randomUUID(),
          lockedAt: new Date(expiredLease.getTime() - 30_000),
          leaseExpiresAt: expiredLease,
          attemptCount: 1,
        },
      }),
    );

    const result = await contextB.runWithTenant(fixture.tenantId, () =>
      serviceB.runTransactional({
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        actorId: 'actor-1',
        scope,
        key,
        request,
        handler: async ({ id, attempt, tx }) => {
          await createProofEffects(tx, fixture, id);
          return { commandId: id, attempt };
        },
      }),
    );

    expect(result).toMatchObject({ attempt: 2 });
    await expect(
      controlWithin(fixture.tenantId, () =>
        prismaControl.idempotencyKey.findFirstOrThrow({
          where: { tenantId: fixture.tenantId },
          select: {
            status: true,
            attemptCount: true,
            leaseOwner: true,
            leaseExpiresAt: true,
          },
        }),
      ),
    ).resolves.toEqual({
      status: IdempotencyKeyStatus.COMPLETED,
      attemptCount: 2,
      leaseOwner: null,
      leaseExpiresAt: null,
    });
  });

  it.each([false, true])(
    'presence lookup observes uncommitted lock and commit/rollback without journal/effect writes (rollback=%s)',
    async (rollback) => {
      const fixture = await seedTenant(
        prismaControl,
        contextControl,
        'presence',
      );
      tenantIds.add(fixture.tenantId);
      const input = { ...fixture, scope: 'proof.presence', key: randomUUID() };
      const inspect = () =>
        contextB.runWithTenant(fixture.tenantId, () =>
          serviceB.inspectTransactionalPresence(input),
        );
      await expect(inspect()).resolves.toBe('ABSENT');
      expect(
        await controlWithin(fixture.tenantId, () =>
          prismaControl.idempotencyKey.count({
            where: { tenantId: fixture.tenantId },
          }),
        ),
      ).toBe(0);
      let entered!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const pending = contextA.runWithTenant(fixture.tenantId, () =>
        serviceA.runTransactional({
          ...input,
          actorId: null,
          request: { proof: true },
          handler: async ({ tx }) => {
            await tx.auditLog.create({
              data: {
                tenantId: fixture.tenantId,
                branchId: fixture.branchId,
                action: 'proof.presence',
                entity: 'IdempotencyKernelProof',
                entityId: input.key,
              },
            });
            entered();
            await barrier;
            if (rollback) throw new Error('rollback presence proof');
            return { accepted: true };
          },
        }),
      );
      const settled = pending.then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      await started;
      try {
        await expect(inspect()).resolves.toBe('IN_PROGRESS');
        // La transaccion no confirmada no es visible, aun asi no se declara ABSENT.
        expect(
          await controlWithin(fixture.tenantId, () =>
            prismaControl.auditLog.count({
              where: { tenantId: fixture.tenantId, action: 'proof.presence' },
            }),
          ),
        ).toBe(0);
      } finally {
        release();
      }
      const result = await settled;
      expect('error' in result).toBe(rollback);
      await expect(inspect()).resolves.toBe(
        rollback ? 'IN_PROGRESS' : 'COMPLETED',
      );
      const before = await controlWithin(fixture.tenantId, () =>
        prismaControl.idempotencyKey.findMany({
          where: { tenantId: fixture.tenantId },
        }),
      );
      await inspect();
      await inspect();
      const after = await controlWithin(fixture.tenantId, () =>
        prismaControl.idempotencyKey.findMany({
          where: { tenantId: fixture.tenantId },
        }),
      );
      expect(after).toEqual(before);
      expect(
        await controlWithin(fixture.tenantId, () =>
          prismaControl.auditLog.count({
            where: { tenantId: fixture.tenantId, action: 'proof.presence' },
          }),
        ),
      ).toBe(rollback ? 0 : 1);
      await expect(
        contextB.runWithTenant(fixture.tenantId, () =>
          serviceB.inspectTransactionalPresence({
            ...input,
            branchId: randomUUID(),
          }),
        ),
      ).resolves.toBe('ABSENT');
    },
  );

  function controlWithin<T>(tenantId: string, operation: () => T): T {
    return contextControl.runWithTenant(tenantId, operation);
  }
});

async function createProofEffects(
  tx: Parameters<IdempotencyService['runTransactional']>[0]['handler'] extends (
    context: infer T,
  ) => Promise<unknown>
    ? T extends { tx: infer TTransaction }
      ? TTransaction
      : never
    : never,
  fixture: { tenantId: string; branchId: string },
  commandId: string,
) {
  await tx.auditLog.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      action: 'idempotency.kernel_effect',
      entity: 'IdempotencyKernelProof',
      entityId: commandId,
    },
  });
  await tx.outboxEvent.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      aggregateType: 'IdempotencyKernelProof',
      aggregateId: commandId,
      eventType: 'idempotency.kernel_effect',
      topic: 'internal.idempotency.kernel-effect.v1',
      partitionKey: `${fixture.tenantId}:${fixture.branchId}`,
      payload: { commandId },
    },
  });
}

function buildStockService(prisma: PrismaService) {
  const config = configService(process.env.DATABASE_URL ?? '');
  return new StockService(
    prisma,
    new AuditLogService(prisma),
    new RealtimeService(prisma),
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        allowNegativeStock: false,
      }),
    } as never,
    undefined,
    new DomainEventsService(prisma, config),
  );
}

async function stockProof(
  prisma: PrismaService,
  fixture: { tenantId: string; branchId: string },
  ingredientId: string,
) {
  const [ingredient, movements, audits, outbox] = await Promise.all([
    prisma.ingredient.findUniqueOrThrow({
      where: { id: ingredientId },
      select: { currentStock: true },
    }),
    prisma.stockMovement.count({
      where: { tenantId: fixture.tenantId, ingredientId },
    }),
    prisma.auditLog.count({
      where: { tenantId: fixture.tenantId, action: 'stock.manual_in' },
    }),
    prisma.outboxEvent.count({
      where: { tenantId: fixture.tenantId, eventType: 'stock.manual_in' },
    }),
  ]);
  return { stock: Number(ingredient.currentStock), movements, audits, outbox };
}

async function seedTenant(
  prisma: PrismaService,
  context: TenantContextService,
  slug: string,
) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  await context.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant no banco descartável IDEM-02',
    },
    () =>
      prisma.tenant.create({
        data: {
          id: tenantId,
          name: `Idempotency kernel ${slug}`,
          slug: `idempotency-${slug}-${randomUUID()}`,
          branches: {
            create: {
              id: branchId,
              name: 'Principal',
              slug: `idempotency-branch-${randomUUID()}`,
            },
          },
        },
      }),
  );
  return { tenantId, branchId };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'TENANT_GUARD_MODE') return 'enforce';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
