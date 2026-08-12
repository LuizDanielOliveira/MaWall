import type { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { RedisThrottlerStorage } from './redis-throttler.storage';

describe('RedisThrottlerStorage com duas replicas reais', () => {
  const redisUrl = process.env.REDIS_URL ?? '';

  it('compartilha o mesmo contador e bloqueio entre processos', async () => {
    if (!redisUrl) throw new Error('REDIS_URL_REQUIRED_FOR_RATE_LIMIT_PROOF');
    const config = {
      get: jest.fn((key: string) =>
        key === 'REDIS_URL' ? redisUrl : undefined,
      ),
    } as unknown as ConfigService;
    const replicaA = new RedisThrottlerStorage(config);
    const replicaB = new RedisThrottlerStorage(config);
    const inspector = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    const key = `job01-${randomUUID()}`;
    const throttler = 'job01-replicas';
    const hitsKey = `restaurant-os:throttle:hits:${throttler}:${key}`;
    const blockKey = `restaurant-os:throttle:block:${throttler}:${key}`;

    try {
      await expect(
        replicaA.increment(key, 30_000, 2, 30_000, throttler),
      ).resolves.toMatchObject({ totalHits: 1, isBlocked: false });
      await expect(
        replicaB.increment(key, 30_000, 2, 30_000, throttler),
      ).resolves.toMatchObject({ totalHits: 2, isBlocked: false });
      await expect(
        replicaA.increment(key, 30_000, 2, 30_000, throttler),
      ).resolves.toMatchObject({ totalHits: 3, isBlocked: true });
      await expect(
        replicaB.increment(key, 30_000, 2, 30_000, throttler),
      ).resolves.toMatchObject({ totalHits: 3, isBlocked: true });
    } finally {
      await inspector.del(hitsKey, blockKey);
      inspector.disconnect();
      await Promise.all([replicaA.close(), replicaB.close()]);
    }
  });
});
