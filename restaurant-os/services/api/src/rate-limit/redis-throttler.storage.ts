import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  type ThrottlerModuleOptions,
  type ThrottlerOptionsFactory,
  ThrottlerStorageService,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import Redis from 'ioredis';
import { RedisConnectionFactory } from '../config/redis-connection';
import { MetricsService } from '../observability/metrics.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { ipBucketOf } from '../security/client-ip';
import { JwtService } from '@nestjs/jwt';
import type { ExecutionContext } from '@nestjs/common';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from '../auth/jwt.constants';
import { staffSessionTracker } from './staff-session.tracker';
import { createHash } from 'node:crypto';
import {
  RATE_LIMIT_FAILURE_MODE_KEY,
  type RateLimitFailureMode,
} from './rate-limit-failure-policy.decorator';

type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorageService['increment']>
>;

/**
 * Uma linha de aviso por queda, e nao uma por requisicao: o caminho degradado e
 * exatamente o caminho em que o volume esta alto, e um log por request durante
 * uma queda de Redis afoga a coleta bem na hora em que ela e util. Mesma
 * decisao ja escrita em `RedisQuoteQuotaStore.warnOnce`.
 */
const DEGRADED_WARN_INTERVAL_MS = 30_000;
export const FAIL_CLOSED_KEY_PREFIX = 'closed:';

export function buildSharedRateLimitKey(input: {
  controller: string;
  handler: string;
  throttlerName: string;
  tracker: string;
  failureMode: RateLimitFailureMode;
}) {
  const digest = createHash('sha256')
    .update(
      [
        input.controller,
        input.handler,
        input.throttlerName,
        input.tracker,
      ].join('|'),
    )
    .digest('hex');
  return input.failureMode === 'closed'
    ? `${FAIL_CLOSED_KEY_PREFIX}${digest}`
    : digest;
}

export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly fallback = new ThrottlerStorageService();
  private readonly redis: Redis | null;
  private lastWarnAtMs = 0;

  /**
   * Esta classe NAO e `@Injectable`: ela nasce a mao, dentro de
   * `RedisThrottlerOptionsFactory` (que e injetavel) e dentro de specs. Por
   * isso `metrics` e opcional no TypeScript e obrigatorio no unico ponto que
   * atravessa o container — a fabrica. Um spec que nao olha para metrica
   * continua construindo com um argumento; producao nunca fica muda.
   */
  constructor(
    configService: ConfigService,
    private readonly metrics?: MetricsService,
  ) {
    this.redis = new RedisConnectionFactory(configService).createClient({
      lazyConnect: true,
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
  }

  async close() {
    // The in-memory fallback is instantiated manually, so Nest cannot invoke
    // its lifecycle hook. Clear its TTL timers explicitly on shutdown.
    this.fallback.onApplicationShutdown();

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
      return this.onRedisUnavailable(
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
      // O BURACO QUE ESTA LINHA FECHA.
      //
      // A degradacao acontecia em silencio: o contador saia do Redis
      // compartilhado e passava para a memoria DESTE processo, e nada no painel
      // dizia que aconteceu. Com N instancias da API, "5 pedidos por 10 minutos
      // por IP" vira 5xN — o teto continua existindo no codigo e deixa de
      // existir na pratica, que e o pior dos dois mundos, porque quem le a
      // configuracao acredita nele.
      //
      // Cair para memoria continua sendo a decisao certa (falhar fechado
      // derrubaria toda rota protegida por causa de um contador). O que faltava
      // era CONTAR, exatamente como a cota de cotacao ja fazia com
      // `restaurant_os_public_quote_quota_degraded_total`. A metrica sobe uma
      // vez por requisicao degradada, e nao uma por queda: e o numero de
      // requisicoes que passaram por um teto enfraquecido que dimensiona o
      // estrago — o log e que e resumido, para nao afogar a coleta.
      this.warnOnce(error);
      return this.onRedisUnavailable(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
  }

  private onRedisUnavailable(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    if (key.startsWith(FAIL_CLOSED_KEY_PREFIX)) {
      this.metrics?.observeRateLimitDependencyDenied();
      throw new ServiceUnavailableException({
        code: 'RATE_LIMIT_DEPENDENCY_UNAVAILABLE',
        message: 'Protecao de taxa temporariamente indisponivel.',
      });
    }
    this.metrics?.observeRateLimitDegraded();
    return this.fallback.increment(
      key,
      ttl,
      limit,
      blockDuration,
      throttlerName,
    );
  }

  private warnOnce(error: unknown) {
    const now = Date.now();
    if (now - this.lastWarnAtMs < DEGRADED_WARN_INTERVAL_MS) return;
    this.lastWarnAtMs = now;
    this.logger.warn(
      JSON.stringify({
        event: 'redis_throttler_degraded',
        fallback: 'process-memory',
        ...safeErrorDescriptor(error),
      }),
    );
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

  /**
   * `MetricsService` entra por injecao normal, e nao como opcional: este e o
   * unico ponto do caminho de producao que constroi o armazenamento, entao e
   * aqui que a contagem tem de ser garantida. Ele vem de `ObservabilityModule`,
   * que e `@Global` — nenhum modulo precisa ser alterado para isto resolver.
   */
  private readonly jwt = new JwtService();

  constructor(
    private readonly configService: ConfigService,
    metrics: MetricsService,
    private readonly reflector: Reflector,
  ) {
    this.storage = new RedisThrottlerStorage(configService, metrics);
  }

  /** A mesma conferencia de assinatura do `JwtAuthGuard`, sem ir ao banco. */
  private verifiesAccessToken(token: string): boolean {
    const secret = this.configService.get<string>('JWT_ACCESS_SECRET');
    if (!secret) return false;
    try {
      this.jwt.verify(token, {
        secret,
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      return true;
    } catch {
      return false;
    }
  }

  createThrottlerOptions(): ThrottlerModuleOptions {
    return {
      storage: this.storage,
      getTracker: (
        req: {
          headers?: Record<string, string | string[] | undefined>;
          cookies?: Record<string, unknown>;
          ip?: string;
          socket?: { remoteAddress?: string };
        },
        context?: ExecutionContext,
      ) => {
        // Rota da equipe com token valido: um balde por aparelho, e nao um
        // balde para o restaurante inteiro atras do mesmo NAT. Ver
        // `staffSessionTracker`.
        const staff = staffSessionTracker(req, context, this.reflector, (t) =>
          this.verifiesAccessToken(t),
        );
        if (staff) return staff;
        /*
         * O BALDE, e nao o endereco cru (seg m10, onda R3): IPv6 conta por /64,
         * porque o aparelho na rede movel gira o endereco temporario dentro do
         * mesmo /64 e escaparia de todo `@Throttle`. IPv4 sai igual a antes, e
         * o que nao se le cai no balde `unknown` de sempre.
         */
        return ipBucketOf(req.ip ?? req.socket?.remoteAddress);
      },
      generateKey: (context, tracker, throttlerName) => {
        const mode =
          this.reflector.getAllAndOverride<RateLimitFailureMode>(
            RATE_LIMIT_FAILURE_MODE_KEY,
            [context.getHandler(), context.getClass()],
          ) ?? 'degraded';
        return buildSharedRateLimitKey({
          controller: context.getClass().name,
          handler: context.getHandler().name,
          throttlerName,
          tracker,
          failureMode: mode,
        });
      },
      throttlers: [{ ttl: 60_000, limit: 100 }],
    };
  }

  async onModuleDestroy() {
    await this.storage.close();
  }
}
