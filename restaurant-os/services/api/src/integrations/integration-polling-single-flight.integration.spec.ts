import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { IntegrationSyncRunStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { lockIntegrationSyncStream } from './integration-sync.service';

jest.setTimeout(60_000);

/**
 * Prova do P0 no Postgres real.
 *
 * O primeiro caso ignora o servico de proposito: se dois escritores tentarem
 * furar a disciplina do advisory lock, o indice parcial ainda deixa somente
 * uma linha PENDING/RUNNING. O segundo prova o caminho do scheduler com duas
 * pools independentes e transacoes que chegam juntas ao mesmo par.
 */
describe('polling single-flight por conexao e stream', () => {
  const harness = new TenantIntegrationHarness();
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let control: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;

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
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    control = harness.createPrisma(config);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      control.onModuleInit(),
    ]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    await harness.createTenant(control, {
      data: {
        id: tenantId,
        name: 'Polling single-flight',
        slug: `polling-single-flight-${randomUUID()}`,
      },
    });
    await harness.runInTenant(tenantId, async () => {
      await control.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `polling-branch-${randomUUID()}`,
        },
      });
      await control.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'iFood',
          mode: 'READ_ONLY',
          status: 'ACTIVE',
        },
      });
    });
  });

  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await control.integrationConnection.deleteMany({ where: { tenantId } });
      await control.branch.deleteMany({ where: { tenantId } });
      await control.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      control.onModuleDestroy(),
    ]);
  });

  it('o banco recusa duas execucoes ativas do mesmo par, mesmo sem helper', async () => {
    await harness.runInTenant(tenantId, async () => {
      const data = {
        tenantId,
        branchId,
        connectionId,
        stream: 'orders',
        trigger: 'test:constraint',
      };
      const attempts = await Promise.allSettled([
        prismaA.integrationSyncRun.create({ data }),
        prismaB.integrationSyncRun.create({ data }),
      ]);

      expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = attempts.find((result) => result.status === 'rejected');
      expect(rejected).toMatchObject({
        status: 'rejected',
        reason: { code: 'P2002' },
      });
      await expect(
        control.integrationSyncRun.count({
          where: {
            connectionId,
            stream: 'orders',
            status: {
              in: [
                IntegrationSyncRunStatus.PENDING,
                IntegrationSyncRunStatus.RUNNING,
              ],
            },
          },
        }),
      ).resolves.toBe(1);
    });
  });

  it('dois schedulers concorrentes convergem para o mesmo run', async () => {
    await harness.runInTenant(tenantId, async () => {
      let arrived = 0;
      let release!: () => void;
      const together = new Promise<void>((resolve) => {
        release = resolve;
      });
      const rendezvous = async () => {
        arrived += 1;
        if (arrived === 2) release();
        await together;
      };

      const enqueue = (db: PrismaService) =>
        db.$transaction(async (tx) => {
          await rendezvous();
          await lockIntegrationSyncStream(tx, connectionId, 'orders');
          const active = await tx.integrationSyncRun.findFirst({
            where: {
              connectionId,
              stream: 'orders',
              status: {
                in: [
                  IntegrationSyncRunStatus.PENDING,
                  IntegrationSyncRunStatus.RUNNING,
                ],
              },
            },
          });
          if (active) return { id: active.id, created: false };
          // Mantem a janela check-create aberta: sem o lock/indice, o outro
          // contender atravessaria e criaria a segunda linha.
          await new Promise((resolve) => setTimeout(resolve, 25));
          const created = await tx.integrationSyncRun.create({
            data: {
              tenantId,
              branchId,
              connectionId,
              stream: 'orders',
              trigger: 'schedule:channel-poll',
            },
          });
          return { id: created.id, created: true };
        });

      const results = await Promise.all([enqueue(prismaA), enqueue(prismaB)]);
      expect(results.filter((result) => result.created)).toHaveLength(1);
      expect(new Set(results.map((result) => result.id))).toHaveSize(1);
    });
  });

  it('streams diferentes da mesma conexao mantem slots independentes', async () => {
    await harness.runInTenant(tenantId, async () => {
      await Promise.all([
        prismaA.integrationSyncRun.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            stream: 'orders',
            trigger: 'test:orders',
          },
        }),
        prismaB.integrationSyncRun.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            stream: 'catalog',
            trigger: 'test:catalog',
          },
        }),
      ]);
      await expect(
        control.integrationSyncRun.count({
          where: {
            connectionId,
            status: {
              in: [
                IntegrationSyncRunStatus.PENDING,
                IntegrationSyncRunStatus.RUNNING,
              ],
            },
          },
        }),
      ).resolves.toBe(2);
    });
  });
});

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
