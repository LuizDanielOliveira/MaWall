import {
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  Prisma,
  ProviderCommandType,
} from '@prisma/client';
import { resolveBackgroundJobsRuntime } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  MetricsService,
  type IfoodMisuseConnectionMetric,
  type IfoodMisuseMetricSnapshot,
  type IntegrationMetricSnapshot,
} from '../observability/metrics.service';
import {
  IFOOD_ENDPOINT_FAMILIES,
  IFOOD_MISUSE_VIOLATION_TYPES,
} from './ifood-misuse-metrics';
import {
  IfoodMisuseMetricsService,
  type IfoodMisuseReport,
} from './ifood-misuse-metrics.service';

/**
 * Intervalo e tolerancia sao constantes, nao variaveis de ambiente: a sonda
 * nao tem operacao configuravel (nao ha o que ajustar por instalacao) e cada
 * chave nova exigiria entrada no schema de env sob pena de virar leitura
 * morta — o ConfigService so enxerga o objeto validado.
 */
const INTEGRATION_PROBE_INTERVAL_MS = 30_000;
const INTEGRATION_SNAPSHOT_MAX_AGE_SECONDS = 90;

function emptyByStatus(): Record<IntegrationConnectionStatus, number> {
  const result = {} as Record<IntegrationConnectionStatus, number>;
  for (const status of Object.values(IntegrationConnectionStatus)) {
    result[status] = 0;
  }
  return result;
}

function emptyByCommandType<T>(value: T): Record<ProviderCommandType, T> {
  const result = {} as Record<ProviderCommandType, T>;
  for (const type of Object.values(ProviderCommandType)) {
    result[type] = value;
  }
  return result;
}

function emptySnapshot(): IntegrationMetricSnapshot {
  return {
    observedAtMs: null,
    maxSnapshotAgeSeconds: INTEGRATION_SNAPSHOT_MAX_AGE_SECONDS,
    probeReady: false,
    connections: emptyByStatus(),
    oldestSuccessfulSyncAgeSeconds: null,
    pendingCommands: emptyByCommandType(0),
    oldestDueCommandAgeSeconds: emptyByCommandType<number | null>(null),
    unconfirmedCommands: emptyByCommandType(0),
  };
}

/**
 * Sonda que traduz o estado das integracoes de canal em metrica.
 *
 * POR QUE E SONDA NO BANCO, e nao contador incrementado no envio. O job de
 * sincronizacao roda no worker da lane Outbound (`dist/worker`), enquanto o
 * `/metrics` e servido pela API: um contador tocado durante o `sendCommand`
 * viveria na memoria do processo errado e nunca apareceria no scrape. Por
 * isso o early-return quando o papel e `worker` — o mesmo de
 * `OutboxObservabilityService`.
 *
 * O QUE ELA PROVA. Um comando que nunca chegou a ser TENTADO nao e um comando
 * que falhou: ele fica PENDING com `attempts=0` e `nextAttemptAt=null`, fora
 * de qualquer contagem de FAILED ou de tentativas esgotadas. A unica evidencia
 * possivel e a IDADE do comando ja devido e ainda nao enviado — e e ela que
 * denuncia o iFood parando de receber pedido em silencio.
 */
@Injectable()
export class IntegrationObservabilityService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(IntegrationObservabilityService.name);
  private timer: NodeJS.Timeout | null = null;
  private refreshPromise: Promise<void> | null = null;
  private enabled = false;
  private snapshot: IntegrationMetricSnapshot = emptySnapshot();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    // Opcional: o spec constroi a sonda sem ele e as series do iFood
    // simplesmente nao saem.
    @Optional()
    private readonly ifoodMisuse?: IfoodMisuseMetricsService,
  ) {}

  onModuleInit() {
    if (resolveBackgroundJobsRuntime(this.config).role === 'worker') return;
    this.enabled = true;
    // Publica as series ZERADAS ja no boot. Sem isto, uma instalacao sem
    // integracao nenhuma nao emitiria serie alguma e o alerta nao conseguiria
    // separar "nada a reportar" de "a metrica sumiu".
    this.metrics.observeIntegrations(this.snapshot);
    this.timer = setInterval(
      () => this.requestRefresh(),
      INTEGRATION_PROBE_INTERVAL_MS,
    );
    this.timer.unref?.();
    this.requestRefresh();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.refreshPromise) await this.refreshPromise;
  }

  async refreshNow() {
    if (!this.enabled) return;
    if (!this.refreshPromise) {
      const operation = this.refresh().finally(() => {
        if (this.refreshPromise === operation) this.refreshPromise = null;
      });
      this.refreshPromise = operation;
    }
    await this.refreshPromise;
  }

  private requestRefresh() {
    void this.refreshNow();
  }

  private async refresh() {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'integration-observability',
        owner: 'IntegrationObservabilityService.refresh',
        reason:
          'Agregar saúde das integrações de todos os tenants para métricas',
      },
      () => this.refreshWithinSystemScope(),
    );
  }

  private async refreshWithinSystemScope() {
    if (!this.enabled) return;
    try {
      const [connectionRows, [syncRow], commandRows, unconfirmedRows] =
        await Promise.all([
          this.prisma.$queryRaw<ConnectionRow[]>(Prisma.sql`
          SELECT "status"::text AS "status", COUNT(*)::bigint AS "total"
          FROM "IntegrationConnection"
          GROUP BY "status"
        `),
          // Conexao viva que NUNCA sincronizou e o pior caso, nao o caso neutro:
          // sem o COALESCE ela sairia do MIN por ser NULL e a serie mostraria
          // saude. Medir desde a criacao mantem a conexao recem-ligada com idade
          // pequena e faz a que nunca funcionou envelhecer.
          this.prisma.$queryRaw<OldestSyncRow[]>(Prisma.sql`
          SELECT EXTRACT(EPOCH FROM (
            CURRENT_TIMESTAMP - MIN(COALESCE("lastSuccessfulSyncAt", "createdAt"))
          ))::double precision AS "ageSeconds"
          FROM "IntegrationConnection"
          WHERE "status" IN ('ACTIVE', 'DEGRADED')
        `),
          // A idade e medida a partir de quando o comando ficou DEVIDO
          // (`nextAttemptAt`, ou a criacao quando imediato) e nao da criacao
          // pura: um comando em backoff legitimo de retentativa continua velho
          // por definicao, e medi-lo pela criacao produziria alerta a toa toda
          // vez que o provedor devolvesse um erro transitorio.
          this.prisma.$queryRaw<CommandRow[]>(Prisma.sql`
          SELECT
            "type"::text AS "type",
            COUNT(*)::bigint AS "total",
            EXTRACT(EPOCH FROM (
              CURRENT_TIMESTAMP - MIN(COALESCE("nextAttemptAt", "createdAt")) FILTER (
                WHERE "nextAttemptAt" IS NULL OR "nextAttemptAt" <= CURRENT_TIMESTAMP
              )
            ))::double precision AS "oldestDueAgeSeconds"
          FROM "ProviderCommandJournal"
          WHERE "status" = 'PENDING'
          GROUP BY "type"
        `),
          // FALHADO NAO E "NAO ACONTECEU". Pelo contrato do proprio schema,
          // `FAILED` significa efeito DESCONHECIDO no provedor — e desde que o
          // diario parou de reenviar comando que nao converge por reenvio, e aqui
          // que ele para. Sem esta serie, a correcao teria trocado um efeito
          // duplicado (barulhento) por um comando parado (silencioso), que e a
          // troca ruim. `REJECTED` fica de fora de proposito: ali o parceiro
          // respondeu recusando e nao ha nada a conferir.
          this.prisma.$queryRaw<UnconfirmedRow[]>(Prisma.sql`
          SELECT "type"::text AS "type", COUNT(*)::bigint AS "total"
          FROM "ProviderCommandJournal"
          WHERE "status" = 'FAILED'
          GROUP BY "type"
        `),
        ]);

      const connections = emptyByStatus();
      for (const row of connectionRows) {
        if (row.status in connections) {
          connections[row.status as IntegrationConnectionStatus] = Number(
            row.total,
          );
        }
      }

      const pendingCommands = emptyByCommandType(0);
      const oldestDueCommandAgeSeconds = emptyByCommandType<number | null>(
        null,
      );
      for (const row of commandRows) {
        if (!(row.type in pendingCommands)) continue;
        const type = row.type as ProviderCommandType;
        pendingCommands[type] = Number(row.total);
        oldestDueCommandAgeSeconds[type] =
          row.oldestDueAgeSeconds === null
            ? null
            : Math.max(0, Number(row.oldestDueAgeSeconds));
      }

      const unconfirmedCommands = emptyByCommandType(0);
      for (const row of unconfirmedRows) {
        if (!(row.type in unconfirmedCommands)) continue;
        unconfirmedCommands[row.type as ProviderCommandType] = Number(
          row.total,
        );
      }

      this.snapshot = {
        ...this.snapshot,
        observedAtMs: Date.now(),
        probeReady: true,
        connections,
        oldestSuccessfulSyncAgeSeconds:
          syncRow?.ageSeconds === null || syncRow?.ageSeconds === undefined
            ? null
            : Math.max(0, Number(syncRow.ageSeconds)),
        pendingCommands,
        oldestDueCommandAgeSeconds,
        unconfirmedCommands,
      };
    } catch {
      // Sonda cega precisa DIZER que esta cega: mantendo o snapshot anterior
      // com `probeReady: false`, o alerta de metrica ausente acorda alguem em
      // vez de o painel congelar no ultimo numero bom.
      this.snapshot = {
        ...this.snapshot,
        observedAtMs: Date.now(),
        probeReady: false,
      };
      this.logger.warn('integration_observability_probe_failed');
    }

    this.metrics.observeIntegrations(this.snapshot);
    await this.refreshIfoodMisuse();
  }

  /**
   * Uso da API do iFood -> serie. Separado do retrato do banco porque a
   * fonte e outra (o gravador + o espelho no Redis) e uma falha aqui nao
   * pode marcar a sonda de integracoes como cega.
   */
  private async refreshIfoodMisuse() {
    if (!this.ifoodMisuse) return;
    try {
      const reports = await this.ifoodMisuse.snapshotAll();
      this.metrics.observeIfoodMisuse(toIfoodMisuseMetricSnapshot(reports));
    } catch {
      this.logger.warn('ifood_misuse_probe_failed');
    }
  }
}

/** Retrato do gravador -> so os numeros que viram serie. Exportado para o spec. */
export function toIfoodMisuseMetricSnapshot(
  reports: readonly IfoodMisuseReport[],
): IfoodMisuseMetricSnapshot {
  const connections: IfoodMisuseConnectionMetric[] = reports.map((report) => {
    const violations = {} as Record<string, 0 | 1>;
    for (const type of IFOOD_MISUSE_VIOLATION_TYPES) violations[type] = 0;
    for (const violation of report.violations) violations[violation.type] = 1;
    return {
      connectionId: report.connectionId,
      families: IFOOD_ENDPOINT_FAMILIES.map((family) => {
        const stats = report.families[family];
        return {
          family,
          requests: stats.requests,
          errors4xx: stats.errors4xx,
          errors5xx: stats.errors5xx,
          transportFailures: stats.transportFailures,
          errorRatePct: stats.errorRatePct,
        };
      }),
      eventsReceived: report.ack.eventsReceived,
      eventsAcknowledged: report.ack.eventsAcknowledged,
      redeliveredEvents: report.ack.redeliveredEvents,
      ackRatioPct: report.ack.ratioPct,
      orderDetailOverReadOrders: report.orderDetail.overReadOrders,
      orderDetailMaxReads: report.orderDetail.maxReadsPerOrder,
      pollingMinIntervalMs: report.polling.minIntervalMs,
      violations,
    };
  });
  return { observedAtMs: Date.now(), connections };
}

type ConnectionRow = { status: string; total: bigint };
type OldestSyncRow = { ageSeconds: number | null };
type CommandRow = {
  type: string;
  total: bigint;
  oldestDueAgeSeconds: number | null;
};
type UnconfirmedRow = { type: string; total: bigint };
