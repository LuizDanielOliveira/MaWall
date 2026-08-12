import type { ConfigService } from '@nestjs/config';
import { RedisThrottlerStorage } from './redis-throttler.storage';

describe('RedisThrottlerStorage lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('clears fallback TTL timers during shutdown', async () => {
    const config = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;
    const storage = new RedisThrottlerStorage(config);

    await storage.increment('health-check', 60_000, 100, 0, 'default');
    expect(jest.getTimerCount()).toBe(1);

    await storage.close();

    expect(jest.getTimerCount()).toBe(0);
  });

  it('usa REDIS_HOST/REDIS_PORT pela factory compartilhada', async () => {
    const config = {
      get: jest.fn((key: string, fallback?: unknown) => {
        const values: Record<string, unknown> = {
          REDIS_HOST: 'cache.internal',
          REDIS_PORT: 6384,
        };
        return values[key] ?? fallback;
      }),
    } as unknown as ConfigService;
    const storage = new RedisThrottlerStorage(config);
    const redis = (
      storage as unknown as {
        redis: { options: Record<string, unknown>; disconnect(): void } | null;
      }
    ).redis;

    expect(redis).not.toBeNull();
    expect(redis?.options).toMatchObject({
      host: 'cache.internal',
      port: 6384,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    redis?.disconnect();
    await storage.close();
  });
});
