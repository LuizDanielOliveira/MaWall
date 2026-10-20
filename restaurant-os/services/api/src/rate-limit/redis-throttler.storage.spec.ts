import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from '../auth/jwt.constants';
import { MetricsService } from '../observability/metrics.service';
import {
  buildSharedRateLimitKey,
  FAIL_CLOSED_KEY_PREFIX,
  RedisThrottlerOptionsFactory,
  RedisThrottlerStorage,
} from './redis-throttler.storage';
import { RateLimitFailClosed } from './rate-limit-failure-policy.decorator';
import { handlerOf } from '../testing/controller-metadata';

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

  it('fails closed before a critical handler can run when Redis is absent', async () => {
    const config = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;
    const metrics = new MetricsService();
    const storage = new RedisThrottlerStorage(config, metrics);

    await expect(
      storage.increment(
        `${FAIL_CLOSED_KEY_PREFIX}auth-login`,
        60_000,
        5,
        0,
        'default',
      ),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({
        code: 'RATE_LIMIT_DEPENDENCY_UNAVAILABLE',
      }),
    });
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rate_limit_dependency_denied_total 1',
    );
    expect(jest.getTimerCount()).toBe(0);
    await storage.close();
  });

  it('fails closed when a configured Redis becomes unavailable', async () => {
    const config = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;
    const metrics = new MetricsService();
    const storage = new RedisThrottlerStorage(config, metrics);
    const unavailableRedis = {
      status: 'ready',
      eval: jest.fn().mockRejectedValue(
        Object.assign(new Error('socket refused at redis.internal'), {
          code: 'ECONNREFUSED',
        }),
      ),
      quit: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn(),
    };
    (storage as unknown as { redis: typeof unavailableRedis }).redis =
      unavailableRedis;

    await expect(
      storage.increment(
        `${FAIL_CLOSED_KEY_PREFIX}order-create`,
        60_000,
        5,
        0,
        'default',
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rate_limit_dependency_denied_total 1',
    );
    expect(jest.getTimerCount()).toBe(0);
    await storage.close();
  });

  it('derives the same shared key in two API replicas', async () => {
    class CriticalController {
      criticalOrder() {}
    }
    const descriptor = Object.getOwnPropertyDescriptor(
      CriticalController.prototype,
      'criticalOrder',
    );
    RateLimitFailClosed()(
      CriticalController.prototype,
      'criticalOrder',
      descriptor!,
    );
    const handler = handlerOf(CriticalController.prototype, 'criticalOrder');
    const context = {
      getClass: () => CriticalController,
      getHandler: () => handler,
    };
    const config = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;
    const replicaA = new RedisThrottlerOptionsFactory(
      config,
      new MetricsService(),
      new Reflector(),
    );
    const replicaB = new RedisThrottlerOptionsFactory(
      config,
      new MetricsService(),
      new Reflector(),
    );
    type KeyOptions = {
      generateKey?: (
        context: never,
        tracker: string,
        throttlerName: string,
      ) => string;
    };
    const optionsA = replicaA.createThrottlerOptions() as unknown as KeyOptions;
    const optionsB = replicaB.createThrottlerOptions() as unknown as KeyOptions;

    expect(
      optionsA.generateKey?.(context as never, '203.0.113.10', 'login'),
    ).toBe(optionsB.generateKey?.(context as never, '203.0.113.10', 'login'));
    expect(
      optionsA.generateKey?.(context as never, '203.0.113.10', 'login'),
    ).toMatch(/^closed:[0-9a-f]{64}$/);
    await replicaA.onModuleDestroy();
    await replicaB.onModuleDestroy();
  });

  /*
   * IPv6 CONTA POR /64 (seg m10, onda R3): o aparelho na rede movel gira o
   * endereco temporario dentro do mesmo /64, e contado por /128 escaparia de
   * todo `@Throttle`. IPv4 continua sendo o proprio texto (chaves antigas
   * seguem valendo).
   */
  it('o tracker poe dois IPv6 do mesmo /64 no MESMO balde, e o IPv4 fica igual', async () => {
    const config = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;
    const factory = new RedisThrottlerOptionsFactory(
      config,
      new MetricsService(),
      new Reflector(),
    );
    type TrackerOptions = {
      getTracker: (req: {
        ip?: string;
        socket?: { remoteAddress?: string };
      }) => string;
    };
    const { getTracker } =
      factory.createThrottlerOptions() as unknown as TrackerOptions;

    const a = getTracker({ ip: '2804:1b3:a:b:1111:2222:3333:4444' });
    const b = getTracker({ ip: '2804:01b3:000a:000b:aaaa::1' });
    expect(a).toBe('2804:1b3:a:b::/64');
    expect(b).toBe(a);
    expect(getTracker({ ip: '2804:1b3:a:c::1' })).not.toBe(a);
    expect(getTracker({ ip: '187.180.162.21' })).toBe('187.180.162.21');
    expect(getTracker({ ip: '::ffff:187.180.162.21' })).toBe('187.180.162.21');
    expect(getTracker({ socket: { remoteAddress: '2804:1b3:a:b::9' } })).toBe(
      a,
    );
    expect(getTracker({})).toBe('unknown');
    await factory.onModuleDestroy();
  });

  it('shares one Redis counter across two storage replicas', async () => {
    const hits = new Map<string, number>();
    const sharedRedis = {
      status: 'ready',
      eval: jest.fn(
        (
          _script: string,
          _keyCount: number,
          hitsKey: string,
          _blockKey: string,
          ttl: number,
          limit: number,
          blockDuration: number,
        ) => {
          const total = (hits.get(hitsKey) ?? 0) + 1;
          hits.set(hitsKey, total);
          return [
            total,
            ttl,
            total > limit ? 1 : 0,
            total > limit ? blockDuration : 0,
          ];
        },
      ),
      quit: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn(),
    };
    const config = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;
    const replicaA = new RedisThrottlerStorage(config);
    const replicaB = new RedisThrottlerStorage(config);
    (replicaA as unknown as { redis: typeof sharedRedis }).redis = sharedRedis;
    (replicaB as unknown as { redis: typeof sharedRedis }).redis = sharedRedis;
    const key = buildSharedRateLimitKey({
      controller: 'OrdersController',
      handler: 'create',
      throttlerName: 'default',
      tracker: '203.0.113.10',
      failureMode: 'closed',
    });

    await expect(
      replicaA.increment(key, 60_000, 2, 60_000, 'default'),
    ).resolves.toMatchObject({ totalHits: 1, isBlocked: false });
    await expect(
      replicaB.increment(key, 60_000, 2, 60_000, 'default'),
    ).resolves.toMatchObject({ totalHits: 2, isBlocked: false });
    await expect(
      replicaA.increment(key, 60_000, 2, 60_000, 'default'),
    ).resolves.toMatchObject({ totalHits: 3, isBlocked: true });
    expect(hits.size).toBe(1);

    await replicaA.close();
    await replicaB.close();
  });

  it('keeps route, tracker and fail-closed mode inside the key fingerprint', () => {
    const baseline = buildSharedRateLimitKey({
      controller: 'OrdersController',
      handler: 'create',
      throttlerName: 'default',
      tracker: '203.0.113.10',
      failureMode: 'closed',
    });

    expect(baseline).not.toBe(
      buildSharedRateLimitKey({
        controller: 'OrdersController',
        handler: 'cancel',
        throttlerName: 'default',
        tracker: '203.0.113.10',
        failureMode: 'closed',
      }),
    );
    expect(baseline).not.toBe(
      buildSharedRateLimitKey({
        controller: 'OrdersController',
        handler: 'create',
        throttlerName: 'default',
        tracker: '203.0.113.11',
        failureMode: 'closed',
      }),
    );
    expect(baseline).not.toBe(
      buildSharedRateLimitKey({
        controller: 'OrdersController',
        handler: 'create',
        throttlerName: 'default',
        tracker: '203.0.113.10',
        failureMode: 'degraded',
      }),
    );
  });
});

/*
 * NAT DA CASA (19/10/2026): caixa, KDS, gerente e garcons saem pelo MESMO IP
 * publico. Em rota autenticada o balde passa a ser a pessoa naquele IP; rota
 * publica e token de assinatura invalida seguem no balde do IP.
 */
describe('RedisThrottlerOptionsFactory tracker autenticado', () => {
  const SECRET = 'segredo-de-teste-do-throttler-com-32-bytes!!';
  const jwt = new JwtService({
    signOptions: {
      algorithm: JWT_ALGORITHM,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    },
    verifyOptions: {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    },
  });
  const config = {
    get: jest.fn().mockReturnValue(''),
    getOrThrow: jest.fn().mockReturnValue(SECRET),
  } as unknown as ConfigService;

  class MesasController {
    listar() {}
  }
  class SenhaController {
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    trocar() {}
  }
  class LoginController {
    @PublicRoute('Porta de entrada da sessao, protegida por teto proprio.')
    entrar() {}
  }
  const contextOf = (controller: new () => object, handler: string) =>
    ({
      getClass: () => controller,
      getHandler: () => handlerOf(controller.prototype, handler as never),
    }) as never;

  type TrackerOptions = {
    getTracker: (
      req: Record<string, unknown>,
      context: never,
    ) => string | Promise<string>;
  };

  function trackerOf() {
    const factory = new RedisThrottlerOptionsFactory(
      config,
      new MetricsService(),
      new Reflector(),
      jwt,
    );
    const { getTracker } =
      factory.createThrottlerOptions() as unknown as TrackerOptions;
    return { factory, getTracker };
  }

  const tokenOf = (sub: string, secret = SECRET) =>
    jwt.sign({ sub, tenantId: 't', branchId: 'b' }, { secret });

  it('duas pessoas atras do mesmo IP contam em baldes separados, cada um dentro do IP', async () => {
    const { factory, getTracker } = trackerOf();
    const mesas = contextOf(MesasController, 'listar');
    const garcom = await getTracker(
      { ip: '187.180.162.21', cookies: { access_token: tokenOf('garcom') } },
      mesas,
    );
    const caixa = await getTracker(
      {
        ip: '187.180.162.21',
        headers: { authorization: `Bearer ${tokenOf('caixa')}` },
      },
      mesas,
    );
    expect(garcom).toMatch(/^user:garcom:[0-9a-f]{16}\|187\.180\.162\.21$/);
    expect(caixa).toMatch(/^user:caixa:[0-9a-f]{16}\|187\.180\.162\.21$/);
    await factory.onModuleDestroy();
  });

  it('dois quiosques com a MESMA conta contam em baldes separados', async () => {
    const { factory, getTracker } = trackerOf();
    const mesas = contextOf(MesasController, 'listar');
    const kdsA = await getTracker(
      { ip: '187.180.162.21', cookies: { access_token: tokenOf('cozinha') } },
      mesas,
    );
    const tokenB = jwt.sign(
      { sub: 'cozinha', tenantId: 't', branchId: 'b', nonce: 'kds-b' },
      { secret: SECRET },
    );
    const kdsB = await getTracker(
      { ip: '187.180.162.21', cookies: { access_token: tokenB } },
      mesas,
    );
    expect(kdsA).toMatch(/^user:cozinha:/);
    expect(kdsB).toMatch(/^user:cozinha:/);
    expect(kdsB).not.toBe(kdsA);
    await factory.onModuleDestroy();
  });

  it('rota com @Throttle proprio segue no balde do IP mesmo logada', async () => {
    const { factory, getTracker } = trackerOf();
    await expect(
      getTracker(
        { ip: '187.180.162.21', cookies: { access_token: tokenOf('garcom') } },
        contextOf(SenhaController, 'trocar'),
      ),
    ).resolves.toBe('187.180.162.21');
    await factory.onModuleDestroy();
  });

  it('token de assinatura invalida e rota publica seguem no balde do IP', async () => {
    const { factory, getTracker } = trackerOf();
    const forjado = tokenOf(
      'qualquer-um',
      'outro-segredo-qualquer-com-32-bytes!!',
    );
    await expect(
      getTracker(
        { ip: '187.180.162.21', cookies: { access_token: forjado } },
        contextOf(MesasController, 'listar'),
      ),
    ).resolves.toBe('187.180.162.21');
    await expect(
      getTracker(
        { ip: '187.180.162.21', cookies: { access_token: tokenOf('garcom') } },
        contextOf(LoginController, 'entrar'),
      ),
    ).resolves.toBe('187.180.162.21');
    expect(
      getTracker(
        { ip: '187.180.162.21' },
        contextOf(MesasController, 'listar'),
      ),
    ).toBe('187.180.162.21');
    await factory.onModuleDestroy();
  });
});
