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
});
