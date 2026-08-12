import type { ConfigService } from '@nestjs/config';
import { IdempotencyKeyStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { createCommandFingerprint } from './canonical-command-fingerprint';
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
        prismaControl.auditLog.deleteMany({
          where: { tenantId, entity: 'IdempotencyKernelProof' },
        }),
      );
      await controlWithin(tenantId, () =>
        prismaControl.idempotencyKey.deleteMany({ where: { tenantId } }),
      );
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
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

  it('commits exactly one effect/audit/outbox for 50 requests across two replicas', async () => {
    const fixture = await seedTenant(prismaControl, 'fifty');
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

  it('replays the committed receipt when the first caller loses the response', async () => {
    const fixture = await seedTenant(prismaControl, 'lost-response');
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
    const fixture = await seedTenant(prismaControl, 'fingerprint');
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

  it('rolls back effect and outbox, persists FAILED_RETRYABLE, then completes attempt 2', async () => {
    const fixture = await seedTenant(prismaControl, 'rollback');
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
      status: IdempotencyKeyStatus.FAILED_RETRYABLE,
      attemptCount: 1,
      lastFailureCode: 'COMMAND_FAILED',
    });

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
    const fixture = await seedTenant(prismaControl, 'expired');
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

async function seedTenant(prisma: PrismaService, slug: string) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  await prisma.tenant.create({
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
  });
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
