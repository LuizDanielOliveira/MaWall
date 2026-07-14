import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { BackgroundJobLeaseService } from './background-job-lease.service';
import { BackgroundJobWatermarkService } from './background-job-watermark.service';
import { BackgroundJobName } from './background-jobs.types';

describe('durable background job lease database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const schema = process.env.TEST_DATABASE_SCHEMA;
    if (!databaseUrl || !schema || !/^mawall_test_[a-z0-9_]+$/i.test(schema)) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl, 180);
    prismaA = new PrismaService(config);
    prismaB = new PrismaService(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  afterAll(async () => {
    await Promise.all(
      [prismaA, prismaB]
        .filter((prisma): prisma is PrismaService => Boolean(prisma))
        .map((prisma) => prisma.onModuleDestroy()),
    );
  });

  it('renova alem do TTL e impede efeitos simultaneos entre duas replicas', async () => {
    const name = `lease-integration-${randomUUID()}`;
    const config = configService(process.env.DATABASE_URL!, 180);
    const leaseA = new BackgroundJobLeaseService(prismaA, config);
    const leaseB = new BackgroundJobLeaseService(prismaB, config);
    const entered = deferred<void>();
    const release = deferred<void>();
    let activeEffects = 0;
    let maxActiveEffects = 0;

    const first = leaseA.runExclusive(name, async () => {
      activeEffects += 1;
      maxActiveEffects = Math.max(maxActiveEffects, activeEffects);
      entered.resolve();
      await release.promise;
      activeEffects -= 1;
      return 'first';
    });
    await entered.promise;

    // Espera mais que o TTL inicial: sem heartbeat a segunda replica entraria.
    await delay(360);
    const secondEffect = jest.fn();
    await expect(leaseB.runExclusive(name, secondEffect)).resolves.toEqual({
      acquired: false,
    });
    expect(secondEffect).not.toHaveBeenCalled();

    release.resolve();
    await expect(first).resolves.toEqual({ acquired: true, value: 'first' });
    await expect(
      leaseB.runExclusive(name, () => Promise.resolve('second')),
    ).resolves.toEqual({ acquired: true, value: 'second' });
    expect(maxActiveEffects).toBe(1);
  });

  it('impede que retry antigo ultrapasse um slot mais novo concluido', async () => {
    const watermarkA = new BackgroundJobWatermarkService(prismaA);
    const watermarkB = new BackgroundJobWatermarkService(prismaB);
    const first = new Date('2026-07-14T10:00:00.000Z');
    const newer = new Date('2026-07-14T10:30:00.000Z');

    await expect(
      watermarkA.claim(BackgroundJobName.SinapsePatternRefresh, first),
    ).resolves.toBe(true);
    await watermarkA.complete(BackgroundJobName.SinapsePatternRefresh, first);
    await expect(
      watermarkB.claim(BackgroundJobName.SinapsePatternRefresh, first),
    ).resolves.toBe(false);

    await expect(
      watermarkB.claim(BackgroundJobName.SinapsePatternRefresh, newer),
    ).resolves.toBe(true);
    await watermarkB.complete(BackgroundJobName.SinapsePatternRefresh, newer);
    await expect(
      watermarkA.lastCompletedAt([
        BackgroundJobName.SinapsePatternRefresh,
        BackgroundJobName.SinapseOutcomeEvaluate,
      ]),
    ).resolves.toEqual(
      new Map([[BackgroundJobName.SinapsePatternRefresh, newer]]),
    );
    await expect(
      watermarkA.claim(BackgroundJobName.SinapsePatternRefresh, first),
    ).resolves.toBe(false);
  });
});

function configService(
  databaseUrl: string,
  leaseTimeoutMs: number,
): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      if (key === 'NODE_ENV') return 'test' as T;
      if (key === 'BACKGROUND_JOBS_LEASE_TIMEOUT_MS') {
        return leaseTimeoutMs as T;
      }
      return fallback as T;
    },
  } as ConfigService;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
