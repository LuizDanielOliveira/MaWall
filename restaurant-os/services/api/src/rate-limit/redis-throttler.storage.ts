import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type ThrottlerModuleOptions,
  type ThrottlerOptionsFactory,
  ThrottlerStorageService,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import Redis from 'ioredis';

type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorageService['increment']>
>;

export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly fallback = new ThrottlerStorageService();
  private readonly redis: Redis | null;

  constructor(configService: ConfigService) {
    const redisUrl = configService.get<string>('REDIS_URL', '');

    this.redis = redisUrl
      ? new Redis(redisUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        })
      : null;
  }

  async close() {
    if (!this.redis || this.redis.status === 'end') {
      return;
    }

    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    if (!this.redis) {
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }

    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }

      const hitsKey = this.redisKey('hits', throttlerName, key);
      const blockKey = this.redisKey('block', throttlerName, key);
      const result = (await this.redis.eval(
        `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockDuration = tonumber(ARGV[3])
local blockedTtl = redis.call('pttl', blockKey)

if blockedTtl > 0 then
  local currentHits = tonumber(redis.call('get', hitsKey) or limit + 1)
  local currentTtl = redis.call('pttl', hitsKey)
  return { currentHits, currentTtl, 1, blockedTtl }
end

local hits = redis.call('incr', hitsKey)
if hits == 1 then
  redis.call('pexpire', hitsKey, ttl)
end

local expiresIn = redis.call('pttl', hitsKey)
if hits > limit then
  redis.call('set', blockKey, '1', 'PX', blockDuration)
  return { hits, expiresIn, 1, blockDuration }
end

return { hits, expiresIn, 0, 0 }
        `,
        2,
        hitsKey,
        blockKey,
        ttl,
        limit,
        blockDuration,
      )) as [number, number, number, number];

      return {
        totalHits: Number(result[0] ?? 0),
        timeToExpire: this.msToSeconds(Number(result[1] ?? ttl)),
        isBlocked: Number(result[2] ?? 0) === 1,
        timeToBlockExpire: this.msToSeconds(Number(result[3] ?? 0)),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Redis throttler unavailable, falling back to memory: ${message}`,
      );
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
  }

  private redisKey(kind: 'hits' | 'block', throttlerName: string, key: string) {
    return `restaurant-os:throttle:${kind}:${throttlerName}:${key}`;
  }

  private msToSeconds(value: number) {
    if (value <= 0) return 0;
    return Math.ceil(value / 1000);
  }
}

@Injectable()
export class RedisThrottlerOptionsFactory
  implements ThrottlerOptionsFactory, OnModuleDestroy
{
  private readonly storage: RedisThrottlerStorage;

  constructor(configService: ConfigService) {
    this.storage = new RedisThrottlerStorage(configService);
  }

  createThrottlerOptions(): ThrottlerModuleOptions {
    return {
      storage: this.storage,
      getTracker: (req: {
        headers?: Record<string, string | string[] | undefined>;
        ip?: string;
        socket?: { remoteAddress?: string };
      }) => {
        const forwardedFor = req.headers?.['x-forwarded-for'];
        if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
          return forwardedFor.split(',')[0].trim();
        }
        if (Array.isArray(forwardedFor) && forwardedFor[0]) {
          return forwardedFor[0].split(',')[0].trim();
        }
        return String(req.ip ?? req.socket?.remoteAddress ?? 'unknown');
      },
      throttlers: [{ ttl: 60_000, limit: 100 }],
    };
  }

  async onModuleDestroy() {
    await this.storage.close();
  }
}
