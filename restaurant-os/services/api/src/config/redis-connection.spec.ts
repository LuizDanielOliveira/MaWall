import type { ConfigService } from '@nestjs/config';
import {
  RedisConfigurationError,
  RedisConnectionFactory,
  redisConfigured,
  resolveRedisConnection,
} from './redis-connection';

function config(values: Record<string, unknown>): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  } as unknown as ConfigService;
}

describe('Redis connection contract', () => {
  it.each([
    {
      name: 'URL',
      values: { REDIS_URL: 'redis://cache.internal:6380/2' },
      expected: { source: 'url', host: 'cache.internal', port: 6380, db: 2 },
    },
    {
      name: 'host/port',
      values: { REDIS_HOST: 'cache.internal', REDIS_PORT: '6381' },
      expected: {
        source: 'host-port',
        host: 'cache.internal',
        port: 6381,
      },
    },
    {
      name: 'URL e host/port coerentes',
      values: {
        REDIS_URL: 'rediss://user:secret@CACHE.internal:6382/3',
        REDIS_HOST: 'cache.internal',
        REDIS_PORT: 6382,
      },
      expected: {
        source: 'url',
        host: 'cache.internal',
        port: 6382,
        username: 'user',
        password: 'secret',
        db: 3,
        tls: {},
      },
    },
  ])('resolve $name', ({ values, expected }) => {
    const resolved = resolveRedisConnection(config(values));

    expect(resolved).toMatchObject(expected);
    expect(redisConfigured(config(values))).toBe(true);
  });

  it('distingue Redis ausente de configuracao invalida', () => {
    expect(resolveRedisConnection(config({}))).toBeNull();
    expect(redisConfigured(config({}))).toBe(false);

    expect(() =>
      resolveRedisConnection(config({ REDIS_HOST: 'cache.internal' })),
    ).toThrow(RedisConfigurationError);
    expect(() =>
      resolveRedisConnection(
        config({ REDIS_HOST: 'cache.internal', REDIS_PORT: 0 }),
      ),
    ).toThrow('REDIS_PORT');
  });

  it.each([
    {
      REDIS_URL: 'http://cache.internal:6379',
    },
    {
      REDIS_URL: 'redis://cache.internal:6379/not-a-db',
    },
    {
      REDIS_URL: 'redis://cache.internal:6379?host=other.internal',
    },
    {
      REDIS_URL: 'redis://cache.internal:6379',
      REDIS_HOST: 'other.internal',
      REDIS_PORT: 6379,
    },
    {
      REDIS_URL: 'redis://cache.internal:6379',
      REDIS_HOST: 'cache.internal',
    },
  ])('falha fechado para configuracao invalida %#', (values) => {
    expect(() => resolveRedisConnection(config(values))).toThrow(
      RedisConfigurationError,
    );
  });

  it('a factory entrega as mesmas opcoes canonicas para BullMQ e ioredis', () => {
    const factory = new RedisConnectionFactory(
      config({ REDIS_HOST: 'cache.internal', REDIS_PORT: 6383 }),
    );
    const options = factory.requireConnectionOptions({
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    const client = factory.createClient({
      lazyConnect: true,
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });

    expect(options).toMatchObject({
      host: 'cache.internal',
      port: 6383,
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    expect(client).not.toBeNull();
    expect(client?.options).toMatchObject(options);
    client?.disconnect();
  });

  it('requireConnectionOptions falha explicitamente quando Redis esta ausente', () => {
    const factory = new RedisConnectionFactory(config({}));

    expect(factory.connectionOptions()).toBeNull();
    expect(() => factory.requireConnectionOptions()).toThrow(
      'Redis nao configurado',
    );
    expect(factory.createClient()).toBeNull();
  });
});
