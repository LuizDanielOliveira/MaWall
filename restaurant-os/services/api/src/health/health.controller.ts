import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { performance } from 'node:perf_hooks';
import {
  CONFIG_FINGERPRINT_KEYS,
  computeConfigFingerprint,
  observabilityAccessGranted,
  resolveBuildIdentity,
} from '../config/build-identity';
import { PrismaService } from '../database/prisma.service';
import { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import { MetricsService } from '../observability/metrics.service';
import { PublicRoute } from '../auth/decorators/public-route.decorator';

@PublicRoute(
  'Sondas de liveness/readiness do balanceador, que consulta antes de existir sessao. ' +
    'Nao expoem dado de tenant; /health/operations/outbox e /health/version exigem ' +
    'METRICS_TOKEN internamente.',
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
   * Identidade do artefato que esta rodando AGORA.
   *
   * "Online" e "e o release aprovado" sao afirmacoes independentes, e a
   * distancia entre as duas e onde a evidencia morre: um frontend servindo
   * cabecalhos que o repositorio nao descreve mais nao acusa nada por conta
   * propria. Com esta rota, a sonda de deploy compara o commit publicado com o
   * commit aprovado e reprova a promocao quando divergem.
   *
   * Fechada pelo mesmo METRICS_TOKEN do outbox, e pela mesma razao: saber a
   * versao exata em producao diz a um terceiro quais vulnerabilidades
   * conhecidas se aplicam. O publico e o mesmo — ferramenta de deploy e
   * observabilidade —, entao nao ha motivo para um segundo segredo.
   */
  @Get('version')
  version(@Headers('authorization') authorization: string | undefined) {
    this.assertObservabilityAuthorized(authorization);
    // Resolucao delegada ao helper unico de release (build-identity.ts):
    // APP_GIT_SHA vence, RAILWAY_GIT_COMMIT_SHA cobre a plataforma e o
    // dist/build-info.json gravado pelo buildCommand fecha o builtAt sem
    // depender de variavel configurada a mao. Workers respondem pela MESMA
    // funcao — divergencia de politica entre processos deixa de ser possivel.
    const identity = resolveBuildIdentity({
      APP_GIT_SHA: this.config.get<string>('APP_GIT_SHA', ''),
      RAILWAY_GIT_COMMIT_SHA: this.config.get<string>(
        'RAILWAY_GIT_COMMIT_SHA',
        '',
      ),
      APP_BUILD_AT: this.config.get<string>('APP_BUILD_AT', ''),
    });
    const configValues: Record<string, unknown> = {};
    for (const key of CONFIG_FINGERPRINT_KEYS) {
      configValues[key] = this.config.get(key);
    }

    return {
      service: 'restaurant-os-api',
      // `null`, e nao `'unknown'`: a sonda precisa distinguir "build sem
      // procedencia" de um commit chamado unknown, e string vazia some no JSON.
      commit: identity.commit ? identity.commit.slice(0, 12) : null,
      commitSource: identity.commitSource,
      // Instante do BUILD. Nunca derivado do uptime: um contêiner reiniciado
      // as 3h nao virou artefato novo, e reportar isso como data de build
      // fabrica exatamente a evidencia que a rota existe para dar.
      builtAt: identity.builtAt,
      // Hash truncado da configuracao NAO-secreta (allowlist explicita em
      // build-identity.ts; segredo nao entra nem por presenca — o spec prova).
      // Responde "o container mudou de configuracao desde ontem?" sem revelar
      // qual configuracao e.
      configFingerprint: computeConfigFingerprint(configValues),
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
   *
   * A decisao vive em `observabilityAccessGranted` (build-identity.ts) porque o
   * servidor de health dos workers expoe `/health/version` FORA do Nest e
   * precisa da politica identica — reimplementa-la la seria o jeito classico de
   * as duas copias divergirem em silencio.
   */
  private assertObservabilityAuthorized(authorization: string | undefined) {
    const granted = observabilityAccessGranted({
      authorization,
      configuredToken: this.config.get<string>('METRICS_TOKEN', ''),
      nodeEnv: this.config.get<string>('NODE_ENV', 'development'),
    });
    if (!granted) {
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
