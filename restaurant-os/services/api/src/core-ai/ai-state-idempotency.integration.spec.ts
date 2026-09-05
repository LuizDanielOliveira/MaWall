import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { ConsolidationService } from './consolidation/consolidation.service';
import { ForecastService } from './patterns/forecast.service';
import {
  PatternService,
  PROFILE_STATE_KEY,
  type OperatingProfile,
} from './patterns/pattern.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';

const PROFILE_WITH_SIGNAL: OperatingProfile = {
  version: 2,
  timeZone: 'UTC',
  occupancyMeta: {
    method: 'duration-weighted',
    coverage: 'closed-shift-hours',
    truncated: false,
    sampleDates: {},
  },
  computedAt: '2026-07-13T18:00:00.000Z',
  windowDays: 60,
  sessionsSampled: 80,
  stayByBucket: {},
  stayOverallMin: 80,
  cleaningMedianMin: 6,
  paymentMedianMin: 10,
  prepByStation: {},
  ticketByDaypart: {
    almoco: { avgCents: 3_000, sample: 40 },
    jantar: { avgCents: 5_000, sample: 40 },
  },
  occupancyCurve: {},
};

describe('CoreAI idempotency database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  let branchId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);

    tenantId = randomUUID();
    branchId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'AI idempotency tenant',
        slug: `ai-idempotency-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(() =>
      prismaA.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'AI idempotency branch',
          slug: `ai-idempotency-${randomUUID()}`,
        },
      }),
    );
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'mantém um único perfil mesmo com duas réplicas concorrentes',
    async () => {
      const patternsA = new PatternService(prismaA);
      const patternsB = new PatternService(prismaB);
      const scheduledAt = new Date('2026-07-13T20:00:00.000Z');

      await Promise.all([
        patternsA.computeAndStore(tenantId, branchId, scheduledAt),
        patternsB.computeAndStore(tenantId, branchId, scheduledAt),
      ]);

      await expect(
        prismaA.aiInsight.count({
          where: { tenantId, branchId, stateKey: PROFILE_STATE_KEY },
        }),
      ).resolves.toBe(1);

      // Duas execuções posteriores terminam em ordem não garantida. A trava e a
      // releitura devem manter o maior scheduledAt, nunca a última a terminar.
      await Promise.all([
        patternsA.computeAndStore(
          tenantId,
          branchId,
          new Date('2026-07-13T21:00:00.000Z'),
        ),
        patternsB.computeAndStore(
          tenantId,
          branchId,
          new Date('2026-07-13T22:00:00.000Z'),
        ),
      ]);
      const persisted = await prismaA.aiInsight.findUniqueOrThrow({
        where: {
          tenantId_branchId_stateKey: {
            tenantId,
            branchId,
            stateKey: PROFILE_STATE_KEY,
          },
        },
        select: { data: true },
      });
      expect((persisted.data as { computedAt: string }).computedAt).toBe(
        '2026-07-13T22:00:00.000Z',
      );

      const lateOlder = await patternsA.computeAndStore(
        tenantId,
        branchId,
        new Date('2026-07-13T21:30:00.000Z'),
      );
      expect(lateOlder.computedAt).toBe('2026-07-13T22:00:00.000Z');
    },
  );

  ti(
    'colapsa retries do mesmo slot de forecast e devolve o mesmo cálculo',
    async () => {
      const patternsA = new PatternService(prismaA);
      const patternsB = new PatternService(prismaB);
      const forecastsA = new ForecastService(prismaA, patternsA);
      const forecastsB = new ForecastService(prismaB, patternsB);

      const [first, retry] = await Promise.all([
        forecastsA.computeAndStore(
          tenantId,
          branchId,
          new Date('2026-07-13T20:01:00.000Z'),
        ),
        forecastsB.computeAndStore(
          tenantId,
          branchId,
          new Date('2026-07-13T20:09:59.999Z'),
        ),
      ]);

      expect(first).toEqual(retry);
      expect(first.generatedAt).toBe('2026-07-13T20:00:00.000Z');
      const rows = await prismaA.aiForecast.findMany({
        where: { tenantId, branchId, targetType: 'occupancy' },
        select: { slotStartsAt: true, startsAt: true },
      });
      expect(rows).toEqual([
        {
          slotStartsAt: new Date('2026-07-13T20:00:00.000Z'),
          startsAt: new Date('2026-07-13T20:00:00.000Z'),
        },
      ]);

      await prismaA.restaurantTable.create({
        data: {
          tenantId,
          branchId,
          code: `AI-${randomUUID()}`,
          capacity: 4,
        },
      });
      const lateRetry = await forecastsA.computeAndStore(
        tenantId,
        branchId,
        new Date('2026-07-13T20:05:00.000Z'),
      );
      expect(lateRetry).toEqual(first);
      expect(lateRetry.totalTables).toBe(0);
      await expect(
        prismaA.aiForecast.count({
          where: { tenantId, branchId, targetType: 'occupancy' },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'serializa consolidation e não cria recorrência em retry concorrente',
    async () => {
      const profile = {
        getProfile: jest.fn().mockResolvedValue(PROFILE_WITH_SIGNAL),
      };
      const consolidationA = new ConsolidationService(
        prismaA,
        profile as never,
      );
      const consolidationB = new ConsolidationService(
        prismaB,
        profile as never,
      );
      const scheduledAt = new Date('2026-07-13T20:00:00.000Z');

      const [first, retry] = await Promise.all([
        consolidationA.consolidate(tenantId, branchId, scheduledAt),
        consolidationB.consolidate(tenantId, branchId, scheduledAt),
      ]);

      expect(first.items).toEqual(retry.items);
      expect(first.items.every((item) => item.seenCount === 1)).toBe(true);
      await expect(
        prismaA.aiInsight.count({
          where: { tenantId, branchId, stateKey: 'hypotheses' },
        }),
      ).resolves.toBe(1);

      const next = await consolidationA.consolidate(
        tenantId,
        branchId,
        new Date('2026-07-14T02:00:00.000Z'),
      );
      expect(next.items.every((item) => item.seenCount === 2)).toBe(true);

      const lateOlder = await consolidationB.consolidate(
        tenantId,
        branchId,
        new Date('2026-07-13T23:00:00.000Z'),
      );
      expect(lateOlder.items).toEqual(next.items);
      expect(lateOlder.computedAt).toBe(next.computedAt);
      expect(lateOlder.items.every((item) => item.seenCount === 2)).toBe(true);
    },
  );

  ti(
    'não impõe unicidade global a episódios nem a insights sem stateKey',
    async () => {
      await prismaA.aiInsight.createMany({
        data: [
          {
            tenantId,
            branchId,
            type: 'GENERAL',
            title: 'episode',
            summary: 'episódio A',
          },
          {
            tenantId,
            branchId,
            type: 'GENERAL',
            title: 'episode',
            summary: 'episódio B',
          },
          {
            tenantId,
            branchId,
            type: 'GENERAL',
            title: 'mesmo título histórico',
            summary: 'insight A',
          },
          {
            tenantId,
            branchId,
            type: 'GENERAL',
            title: 'mesmo título histórico',
            summary: 'insight B',
          },
        ],
      });

      await expect(
        prismaA.aiInsight.count({
          where: { tenantId, branchId, title: 'episode', stateKey: null },
        }),
      ).resolves.toBe(2);
      await expect(
        prismaA.aiInsight.count({
          where: {
            tenantId,
            branchId,
            title: 'mesmo título histórico',
            stateKey: null,
          },
        }),
      ).resolves.toBe(2);
    },
  );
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
