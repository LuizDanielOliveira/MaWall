import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PrismaService } from '../database/prisma.service';
import { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import { MetricsService } from '../observability/metrics.service';
import { PublicRoute } from '../auth/decorators/public-route.decorator';

@PublicRoute(
  'Sondas de liveness/readiness do balanceador, que consulta antes de existir sessao. ' +
    'Nao expoem dado de tenant; /health/operations/outbox exige METRICS_TOKEN internamente.',
)
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
    private readonly outboxObservability: OutboxObservabilityService,
  ) {}

  /** Liveness: responde sem tocar no banco (barato, para load balancers). */
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'restaurant-os-api',
      timestamp: new Date().toISOString(),
    };
  }

  /** Readiness: confirma a conexão com o banco. */
  @Get('ready')
  async ready() {
    const startedAt = performance.now();
    const timeoutMs = this.config.get<number>(
      'HEALTH_DATABASE_TIMEOUT_MS',
      2_000,
    );
    try {
      await this.withTimeout(this.prisma.$queryRaw`SELECT 1`, timeoutMs);
    } catch {
      this.metrics.observeDependency(
        'database',
        false,
        (performance.now() - startedAt) / 1000,
      );
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unavailable',
      });
    }

    const durationMs = performance.now() - startedAt;
    this.metrics.observeDependency('database', true, durationMs / 1000);

    return {
      status: 'ok',
      service: 'restaurant-os-api',
      database: 'connected',
      checks: {
        database: {
          status: 'up',
          durationMs: Number(durationMs.toFixed(2)),
        },
      },
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Saude do outbound. Monitorar sem usar como gatilho de restart da API.
   *
   * Diferente de `/health` e `/health/ready`, esta rota EXECUTA trabalho:
   * `refreshNow()` agrega sobre OutboxEvent, uma tabela de alto volume. Aberta,
   * ela convertia uma requisicao HTTP barata numa agregacao de banco — e ainda
   * revelava a um terceiro se o pipeline de eventos esta degradado, que e
   * inteligencia util para escolher o momento de um ataque.
   *
   * Reusa o mesmo METRICS_TOKEN do endpoint de metricas: e o mesmo publico
   * (a coleta de observabilidade), e em producao falha fechado sem o segredo.
   */
  @Get('operations/outbox')
  async outboxOperations(
    @Headers('authorization') authorization: string | undefined,
  ) {
    this.assertObservabilityAuthorized(authorization);
    const startedAt = performance.now();
    const outboxTimeoutMs = this.config.get<number>(
      'HEALTH_OUTBOX_TIMEOUT_MS',
      2_000,
    );
    try {
      await this.withTimeout(
        this.outboxObservability.refreshNow(),
        outboxTimeoutMs,
      );
    } catch {
      this.metrics.observeDependency(
        'outbox',
        false,
        (performance.now() - startedAt) / 1000,
      );
      throw new ServiceUnavailableException({
        status: 'error',
        component: 'outbox',
        outbox: 'unavailable',
        reason: 'probe_timeout',
      });
    }

    const outbox = this.outboxObservability.getReadiness();
    const outboxDurationSeconds = (performance.now() - startedAt) / 1000;
    this.metrics.observeDependency(
      'outbox',
      outbox.ready,
      outboxDurationSeconds,
    );
    if (!outbox.ready) {
      throw new ServiceUnavailableException({
        status: 'error',
        component: 'outbox',
        outbox: 'unavailable',
        reason: outbox.reason,
        snapshotAgeSeconds: outbox.snapshotAgeSeconds,
      });
    }

    return {
      status: 'ok',
      component: 'outbox',
      outbox: outbox.enabled ? 'operational' : 'disabled',
      reason: outbox.reason,
      snapshotAgeSeconds: outbox.snapshotAgeSeconds,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Mesma politica de `MetricsController`: em producao, sem `METRICS_TOKEN`
   * configurado a rota some (404). Fora de producao, sem token configurado ela
   * fica aberta para nao atrapalhar o desenvolvimento local.
   */
  private assertObservabilityAuthorized(authorization: string | undefined) {
    const configuredToken = this.config.get<string>('METRICS_TOKEN', '').trim();
    if (!configuredToken) {
      if (this.config.get<string>('NODE_ENV', 'development') === 'production') {
        throw new NotFoundException();
      }
      return;
    }

    const providedToken = authorization?.match(/^Bearer (.+)$/i)?.[1] ?? '';
    // Comparacao em tempo constante sobre digests de tamanho fixo: comparar as
    // strings cruas vazaria o comprimento e o prefixo do segredo pelo tempo.
    if (
      !timingSafeEqual(
        createHash('sha256').update(providedToken).digest(),
        createHash('sha256').update(configuredToken).digest(),
      )
    ) {
      throw new NotFoundException();
    }
  }

  private async withTimeout<T>(operation: Promise<T>, timeoutMs: number) {
    let timeout: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('database readiness timeout')),
            timeoutMs,
          );
          timeout.unref();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}
