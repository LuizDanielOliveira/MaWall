import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import type { InboxDelivery } from './domain-events.types';
import {
  InboxEnvelopeConflictError,
  InboxForeignKeyViolationError,
  InboxService,
} from './inbox.service';

describe('transactional Inbox database boundary', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantFixtureA = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantA, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixtureA);
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let lockObserver: Client;
  let disposableDb: string;
  let inboxA: InboxService;
  let inboxB: InboxService;
  let tenantA: string;
  let tenantB: string;
  let branchA: string;
  let branchB: string;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    // Duas instancias e dois pools representam replicas independentes.
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    lockObserver = new Client({ connectionString: pgUrl.toString() });
    await lockObserver.connect();
    inboxA = new InboxService(prismaA, new MetricsService());
    inboxB = new InboxService(prismaB, new MetricsService());

    tenantA = randomUUID();
    tenantB = randomUUID();
    branchA = randomUUID();
    branchB = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantA,
        name: 'Inbox tenant A',
        slug: `inbox-a-${randomUUID()}`,
      },
    });
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantB,
        name: 'Inbox tenant B',
        slug: `inbox-b-${randomUUID()}`,
      },
    });
    await fixture.runInTenant(tenantA, () =>
      prismaA.branch.create({
        data: {
          id: branchA,
          tenantId: tenantA,
          name: 'Inbox branch A',
          slug: `inbox-a-${randomUUID()}`,
        },
      }),
    );
    await fixture.runInTenant(tenantB, () =>
      prismaA.branch.create({
        data: {
          id: branchB,
          tenantId: tenantB,
          name: 'Inbox branch B',
          slug: `inbox-b-${randomUUID()}`,
        },
      }),
    );
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      lockObserver.end(),
    ]);
  });

  ti('serializa duas replicas e confirma somente um efeito', async () => {
    const input = delivery(tenantA, branchA);
    const entered = deferred<void>();
    const release = deferred<void>();
    let handlerCalls = 0;
    const riskLevel = `inbox-concurrent-${randomUUID()}`;

    const first = inboxA.process(input, async (tx) => {
      handlerCalls += 1;
      entered.resolve();
      await release.promise;
      return createEffect(tx, input, riskLevel);
    });
    await entered.promise;

    const second = inboxB.process(input, async (tx) => {
      handlerCalls += 1;
      return createEffect(tx, input, riskLevel);
    });
    await waitForAdvisoryWaiter(lockObserver, disposableDb);
    release.resolve();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.outcome).toBe('processed');
    expect(secondResult.outcome).toBe('duplicate');
    expect(handlerCalls).toBe(1);
    await expect(
      prismaA.operationalMetricSnapshot.count({ where: { riskLevel } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.inboxMessage.count({
        where: { consumer: input.consumer, eventId: input.event.id },
      }),
    ).resolves.toBe(1);
  });

  ti(
    'faz rollback do efeito e do recibo em falha, permitindo retry apos restart',
    async () => {
      const input = delivery(tenantA, branchA);
      const riskLevel = `inbox-crash-${randomUUID()}`;

      await expect(
        inboxA.process(input, async (tx) => {
          await createEffect(tx, input, riskLevel);
          throw new Error('SIMULATED_PROCESS_CRASH');
        }),
      ).rejects.toThrow('SIMULATED_PROCESS_CRASH');

      await expect(
        prismaA.operationalMetricSnapshot.count({ where: { riskLevel } }),
      ).resolves.toBe(0);
      await expect(
        prismaA.inboxMessage.count({
          where: { consumer: input.consumer, eventId: input.event.id },
        }),
      ).resolves.toBe(0);

      await expect(
        inboxB.process(input, (tx) => createEffect(tx, input, riskLevel)),
      ).resolves.toMatchObject({ outcome: 'processed' });
      await expect(
        prismaA.operationalMetricSnapshot.count({ where: { riskLevel } }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'conclui o recibo com o relogio do app adiantado sobre o do banco',
    async () => {
      // Prisma 7 + driver adapter preenche @default(now()) NO CLIENTE, entao
      // receivedAt carrega o relogio do container do worker. A conclusao do
      // recibo roda com o relogio do PostgreSQL. Este teste reproduz a classe
      // do crash-loop de producao (orders.v1 p1 offset 127): app 60s
      // adiantado => antes da correcao, TODO process() morria com P2010/23514
      // em InboxMessage_processing_timestamps.
      const input = delivery(tenantA, branchA);
      const riskLevel = `inbox-clock-skew-${randomUUID()}`;
      const RealDate = Date;
      const skewMs = 60_000;
      class SkewedDate extends RealDate {
        constructor(value?: number | string | Date) {
          if (value === undefined) super(RealDate.now() + skewMs);
          else super(value);
        }
        static now(): number {
          return RealDate.now() + skewMs;
        }
      }
      globalThis.Date = SkewedDate as DateConstructor;
      try {
        await expect(
          inboxA.process(input, (tx) => createEffect(tx, input, riskLevel)),
        ).resolves.toMatchObject({ outcome: 'processed' });
      } finally {
        globalThis.Date = RealDate;
      }

      const receipt = await prismaA.inboxMessage.findUnique({
        where: {
          consumer_eventId: {
            consumer: input.consumer,
            eventId: input.event.id,
          },
        },
        select: { receivedAt: true, processedAt: true },
      });
      expect(receipt).not.toBeNull();
      expect(receipt!.processedAt.getTime()).toBeGreaterThanOrEqual(
        receipt!.receivedAt.getTime(),
      );

      // A reentrega do mesmo envelope continua duplicata inerte.
      const handler = jest.fn();
      await expect(inboxB.process(input, handler)).resolves.toMatchObject({
        outcome: 'duplicate',
      });
      expect(handler).not.toHaveBeenCalled();
    },
  );

  ti(
    'trata redelivery posterior ao commit como duplicata apos troca de replica',
    async () => {
      const input = delivery(tenantA, branchA);
      const riskLevel = `inbox-redelivery-${randomUUID()}`;

      await inboxA.process(input, (tx) => createEffect(tx, input, riskLevel));
      const handler = jest.fn();
      await expect(inboxB.process(input, handler)).resolves.toMatchObject({
        outcome: 'duplicate',
      });

      expect(handler).not.toHaveBeenCalled();
      await expect(
        prismaA.operationalMetricSnapshot.count({ where: { riskLevel } }),
      ).resolves.toBe(1);
    },
  );

  it('rejeita reciclar o mesmo eventId em outro tenant', async () => {
    const original = delivery(tenantA, branchA);
    await tenantFixtureA.runInTenant(() =>
      inboxA.process(original, () => Promise.resolve(undefined)),
    );
    const forged = {
      ...original,
      event: {
        ...original.event,
        tenantId: tenantB,
        branchId: branchB,
      },
    };
    const handler = jest.fn();

    await expect(
      fixture.runInTenant(tenantB, () => inboxB.process(forged, handler)),
    ).rejects.toBeInstanceOf(InboxEnvelopeConflictError);
    expect(handler).not.toHaveBeenCalled();
    await expect(
      tenantFixtureA.runInTenant(() =>
        prismaA.inboxMessage.findUnique({
          where: {
            consumer_eventId: {
              consumer: original.consumer,
              eventId: original.event.id,
            },
          },
          select: { tenantId: true },
        }),
      ),
    ).resolves.toEqual({ tenantId: tenantA });
  });

  ti('rejeita filial cross-tenant antes de executar o handler', async () => {
    const forged = delivery(tenantA, branchB);
    const riskLevel = `inbox-cross-tenant-${randomUUID()}`;
    const handler = jest.fn((tx: Prisma.TransactionClient) =>
      createEffect(tx, forged, riskLevel),
    );

    await expect(inboxA.process(forged, handler)).rejects.toBeInstanceOf(
      InboxForeignKeyViolationError,
    );
    expect(handler).not.toHaveBeenCalled();
    await expect(
      prismaA.operationalMetricSnapshot.count({ where: { riskLevel } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.inboxMessage.count({ where: { eventId: forged.event.id } }),
    ).resolves.toBe(0);
  });
});

function delivery(tenantId: string, branchId: string): InboxDelivery {
  const eventId = randomUUID();
  return {
    consumer: 'orders.projection-v1',
    topic: 'orders.v1',
    partitionKey: `${tenantId}:${branchId}:Order:${eventId}`,
    event: {
      id: eventId,
      tenantId,
      branchId,
      eventType: 'order.sent',
      eventVersion: 1,
      aggregateType: 'Order',
      aggregateId: randomUUID(),
      payload: { proof: 'transactional-inbox' },
      metadata: { source: 'inbox-integration-spec' },
      createdAt: new Date().toISOString(),
    },
  };
}

function createEffect(
  tx: Prisma.TransactionClient,
  input: InboxDelivery,
  riskLevel: string,
) {
  return tx.operationalMetricSnapshot.create({
    data: {
      tenantId: input.event.tenantId,
      branchId: input.event.branchId!,
      riskLevel,
    },
  });
}

async function waitForAdvisoryWaiter(client: Client, databaseName: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await client.query<{ waiters: number }>(
      `SELECT COUNT(*)::int AS "waiters"
       FROM pg_locks
       WHERE locktype = 'advisory'
         AND database = (
           SELECT oid FROM pg_database WHERE datname = $1
         )
         AND granted = false`,
      [databaseName],
    );
    const [row] = result.rows;
    if ((row?.waiters ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Second replica did not wait on the advisory lock');
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
