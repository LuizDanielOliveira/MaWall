import {
  type ExecutionContext,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  type ThrottlerModuleOptions,
  type ThrottlerOptionsFactory,
  ThrottlerException,
  ThrottlerStorageService,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import Redis from 'ioredis';
import { PUBLIC_ROUTE_KEY } from '../auth/decorators/public-route.decorator';
import { RedisConnectionFactory } from '../config/redis-connection';
import { MetricsService } from '../observability/metrics.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { ipBucketOf } from '../security/client-ip';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  checkCourierRun,
  COURIER_LINK_TOKEN_PATTERN,
  hashRunToken,
  runTokenMatches,
} from '../delivery/courier-run';
import {
  COURIER_POSITION_IP_LOOKUP_LIMIT,
  COURIER_POSITION_RATE_LIMIT_KEY,
  COURIER_POSITION_RATE_LIMIT_WINDOW_MS,
} from './courier-position-rate-limit.decorator';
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

/**
 * Metadado que `@Throttle({ default: ... })` grava (`THROTTLER_LIMIT + name`
 * em `@nestjs/throttler`, que nao exporta a constante pelo indice do pacote).
 */
const ROUTE_THROTTLE_LIMIT_KEY = 'THROTTLER:LIMITdefault';

type ThrottledRequest = {
  headers?: Record<string, string | string[] | undefined>;
  cookies?: Record<string, unknown>;
  ip?: string;
  socket?: { remoteAddress?: string };
  params?: Record<string, unknown>;
};

/** Mesma precedencia do `JwtAuthGuard`: cookie httpOnly, depois Bearer. */
function accessTokenOf(req: ThrottledRequest): string | null {
  const cookie = req.cookies?.access_token;
  if (typeof cookie === 'string' && cookie.length > 0) return cookie;
  const authorization = req.headers?.authorization;
  if (typeof authorization !== 'string') return null;
  const [type, token] = authorization.split(' ');
  return type === 'Bearer' && token ? token : null;
}

export const RATE_LIMIT_MESSAGE =
  'Muitas tentativas seguidas. Aguarde um instante e tente de novo.';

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
  constructor(
    private readonly configService: ConfigService,
    metrics: MetricsService,
    private readonly reflector: Reflector,
    private readonly jwtService?: JwtService,
    private readonly prisma?: PrismaService,
    private readonly tenantContext?: TenantContextService,
  ) {
    this.storage = new RedisThrottlerStorage(configService, metrics);
  }

  /*
   * O BALDE DE QUEM ESTA LOGADO E A PESSOA NAQUELE IP, NAO O IP (19/10/2026).
   *
   * Uma casa tem o computador do caixa, o KDS, o painel do gerente e o celular
   * de cada garcom atras do MESMO IP publico (o NAT do roteador da loja). Com
   * o rastreador so por IP, todas essas telas dividiam o teto global de 100/min
   * por rota: cada evento realtime faz cada tela reler `GET /tables`, e quatro
   * telas num ritmo de um evento a cada 2 s somam 120/min. Medido localmente
   * (5 contas, mesmo IP, 60 s): 20 de 120 leituras de `/tables` voltaram 429 —
   * mesa "presa" no pico, que e o risco que `especificacao-v2.md` deixava como
   * "NAT da casa, NAO MEDIDO".
   *
   * So rota AUTENTICADA muda, e so com token de ASSINATURA valida (mesmo
   * segredo e mesmas travas de algoritmo/emissor/audiencia do `JwtAuthGuard`,
   * via `JwtModule`): um token forjado nao escolhe balde. Rota publica (login,
   * refresh, loja, webhooks) segue contando so por IP, como antes. O IP fica
   * na chave, entao cada balde novo e um SUBCONJUNTO do balde antigo daquele
   * IP: nenhuma requisicao passa a ser barrada onde antes passava.
   *
   * A SESSAO TAMBEM ENTRA NA CHAVE (sha256 do token, 16 hex). Quiosques do
   * KDS costumam logar com a MESMA conta "cozinha": medido no thread de caca
   * a bugs, 6 telas lendo `GET /kitchen/tickets` a cada 3 s (fallback sem
   * tempo real) deram 30 de 130 com 429 so com `sub`; com a sessao, 0 de 129.
   * Cada aparelho logado tem o proprio token; o refresh so troca de balde.
   *
   * Rota com `@Throttle` proprio (MFA, troca de senha, login de suporte...)
   * continua por IP: esses tetos sao apertados de proposito.
   */
  private async authenticatedSubject(
    req: ThrottledRequest,
    context: ExecutionContext,
  ): Promise<string | null> {
    if (
      !this.jwtService ||
      this.isPublicRoute(context) ||
      this.hasRouteThrottle(context)
    )
      return null;
    const token = accessTokenOf(req);
    if (!token) return null;
    try {
      const payload = await this.jwtService.verifyAsync<{ sub?: unknown }>(
        token,
        { secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET') },
      );
      if (typeof payload.sub !== 'string' || payload.sub.length === 0)
        return null;
      const session = createHash('sha256')
        .update(token)
        .digest('hex')
        .slice(0, 16);
      return `${payload.sub}:${session}`;
    } catch {
      return null;
    }
  }

  /** `@Throttle({ default })` grava `THROTTLER:LIMITdefault` na rota. */
  private hasRouteThrottle(context: ExecutionContext) {
    return (
      this.reflector.getAllAndOverride<unknown>(ROUTE_THROTTLE_LIMIT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) !== undefined
    );
  }

  private isPublicRoute(context: ExecutionContext | undefined) {
    if (!context) return true;
    const reason = this.reflector.getAllAndOverride<string>(PUBLIC_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    return typeof reason === 'string' && reason.length > 0;
  }

  private async courierPositionSubject(
    req: ThrottledRequest,
    context: ExecutionContext,
    ipBucket: string,
  ): Promise<string> {
    // A malformed/rotating token cannot buy unlimited database lookups. This
    // separate, bounded IP budget runs BEFORE token resolution. Other public
    // routes and the global quota retain their existing limits and trackers.
    const lookupQuota = await this.storage.increment(
      buildSharedRateLimitKey({
        controller: context.getClass().name,
        handler: context.getHandler().name,
        throttlerName: 'courier-position-ip',
        tracker: ipBucket,
        failureMode: 'degraded',
      }),
      COURIER_POSITION_RATE_LIMIT_WINDOW_MS,
      COURIER_POSITION_IP_LOOKUP_LIMIT,
      COURIER_POSITION_RATE_LIMIT_WINDOW_MS,
      'courier-position-ip',
    );
    if (lookupQuota.isBlocked) {
      context
        .switchToHttp()
        .getResponse<{ header(name: string, value: number): void }>()
        .header('Retry-After', lookupQuota.timeToBlockExpire);
      throw new ThrottlerException(RATE_LIMIT_MESSAGE);
    }
    const token = req.params?.token;
    if (
      typeof token !== 'string' ||
      !COURIER_LINK_TOKEN_PATTERN.test(token) ||
      !this.prisma ||
      !this.tenantContext
    )
      return ipBucket;

    const row = await this.tenantContext.runWithSystemScope(
      {
        name: 'courier-link-resolution',
        owner: 'RedisThrottlerOptionsFactory.courierPositionSubject',
        reason: 'Resolver somente a identidade da cota da telemetria pública',
      },
      () =>
        this.prisma!.courierRunToken.findUnique({
          where: { tokenHash: hashRunToken(token) },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            courierId: true,
            tokenHash: true,
            expiresAt: true,
            revokedAt: true,
            courier: { select: { isActive: true } },
          },
        }),
    );
    const matches = runTokenMatches(
      token,
      row?.tokenHash ?? hashRunToken('courier-link:absent'),
    );
    if (!row || !matches || !row.courier.isActive || !checkCourierRun(row).ok)
      return ipBucket;

    // This selects a quota, never authorizes the request. The normal public
    // guard still checks revocation/expiry and binds tenant context afterward.
    // No positive cache: revocation is observed on the next request.
    return `courier-position:${createHash('sha256')
      .update([row.tenantId, row.branchId, row.courierId, row.id].join(':'))
      .digest('hex')}`;
  }

  createThrottlerOptions(): ThrottlerModuleOptions {
    return {
      storage: this.storage,
      // Esta frase chega ao cliente da loja: sem ela, ele lia "ThrottlerException".
      errorMessage: RATE_LIMIT_MESSAGE,
      getTracker: (req: ThrottledRequest, context: ExecutionContext) => {
        /*
         * O BALDE, e nao o endereco cru (seg m10, onda R3): IPv6 conta por /64,
         * porque o aparelho na rede movel gira o endereco temporario dentro do
         * mesmo /64 e escaparia de todo `@Throttle`. IPv4 sai igual a antes, e
         * o que nao se le cai no balde `unknown` de sempre.
         */
        const bucket = ipBucketOf(req.ip ?? req.socket?.remoteAddress);
        if (
          context &&
          this.reflector.getAllAndOverride<boolean>(
            COURIER_POSITION_RATE_LIMIT_KEY,
            [context.getHandler(), context.getClass()],
          ) === true
        )
          return this.courierPositionSubject(req, context, bucket);
        // Sem token nao ha o que verificar: o caminho anonimo segue sincrono.
        if (!accessTokenOf(req)) return bucket;
        return this.authenticatedSubject(req, context).then((subject) =>
          subject ? `user:${subject}|${bucket}` : bucket,
        );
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
