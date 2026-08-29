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
  type IfoodMisuseApplicationMetric,
  type IfoodMisuseConnectionMetric,
  type IfoodMisuseMetricSnapshot,
  type IntegrationMetricSnapshot,
} from '../observability/metrics.service';
import {
  ifoodApplicationRef,
  IFOOD_APPLICATION_REF_UNKNOWN,
  IFOOD_ENDPOINT_FAMILIES,
  IFOOD_MISUSE_VIOLATION_TYPES,
  IFOOD_MISUSE_WARNING_TYPES,
} from './ifood-misuse-metrics';
import { ifoodApplicationMaterial } from './ifood-application-identity';
import {
  IfoodMisuseMetricsService,
  type IfoodApplicationMisuseReport,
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

/**
 * TETO DE APLICACOES POR CICLO. O agregado de uma aplicacao nao pode ser
 * derivado das series por conexao (releitura do MESMO pedido em duas conexoes
 * soma, e taxa nao se soma): cada uma custa uma passada pelo espelho no Redis
 * a cada 30 s. O teto limita esse custo e, junto, a cardinalidade.
 *
 * A ORDEM E POR NUMERO DE CONEXOES, decrescente: se o teto morder, o que
 * sobrevive e o aplicativo cujo bloqueio derruba mais lojas. E
 * `applicationsObserved` sai na metrica justamente para que o teto agindo
 * apareca, em vez de esconder aplicacao em silencio.
 *
 * A CONTA DA CARDINALIDADE deste bloco do /metrics, por ciclo (29/08/2026,
 * com as series de AVISO ja somadas):
 *
 * - por CONEXAO, 97 series: 16 familias x (1 requests + 3 errors + 1 taxa) =
 *   80, mais 7 series de conexao inteira (recebidos, confirmados, reentregues,
 *   ack ratio, pedidos relidos, maior releitura, menor intervalo), mais 5 de
 *   violacao e 5 de aviso;
 * - por APLICACAO, 19 series: 1 de conexoes + 7 familias com limiar na
 *   politica + 1 de ack ratio + 5 de violacao + 5 de aviso;
 * - mais 1 global (`applications_observed`).
 *
 * Ou seja `conexoes x 97 + aplicacoes x 19 + 1`, com o segundo termo preso em
 * 50 x 19 = 950 pelo teto. Numa instalacao onde ninguem compartilha
 * credencial, o termo de aplicacao e ZERO — aplicativo com uma conexao so nem
 * chega a ser sondado.
 */
const IFOOD_APPLICATION_METRIC_LIMIT = 50;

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
    let reports: IfoodMisuseReport[];
    try {
      reports = await this.ifoodMisuse.snapshotAll();
    } catch {
      this.logger.warn('ifood_misuse_probe_failed');
      return;
    }
    // O AGREGADO DEGRADA SOZINHO. Ele depende do banco (so ele sabe quais
    // conexoes formam um aplicativo) e a serie por conexao nao: um `catch`
    // unico em volta dos dois apagaria TODAS as series do iFood do painel
    // porque a consulta de credencial falhou — trocando um retrato incompleto
    // por nenhum retrato.
    let applications: IfoodApplicationMisuseReport[] = [];
    let observed = 0;
    try {
      ({ applications, observed } = await this.ifoodApplicationReports());
    } catch {
      this.logger.warn('ifood_application_misuse_probe_failed');
    }
    this.metrics.observeIfoodMisuse(
      toIfoodMisuseMetricSnapshot(reports, applications, observed),
    );
  }

  /**
   * O RETRATO DA APLICACAO PARA A METRICA.
   *
   * Quem sabe quais conexoes formam um aplicativo e quem tem banco; o
   * gravador so conhece conexao. Esta consulta faz a traducao e joga fora o
   * material de credencial no MESMO passo em que o le: o que sai daqui e
   * `applicationRef`, a impressao digital irreversivel.
   *
   * ESCOPO GLOBAL, e nao por tenant — ao contrario da rota e do alerta, que
   * pertencem a um contratante. Aqui nao ha dono: o rotulo e a impressao
   * digital, e agrupar por tenant faria a MESMA aplicacao sair duas vezes com
   * o mesmo conjunto de rotulos, que e serie duplicada no scrape. Somar
   * global tambem e o que o parceiro faz — ele conta por Client ID, nao por
   * cliente nosso.
   *
   * SO ACTIVE/DEGRADED, como no motor de alertas: sao as conexoes que de fato
   * chamam a API, e a serie precisa contar a mesma historia do alerta que ela
   * acompanha.
   */
  private async ifoodApplicationReports(): Promise<{
    applications: IfoodApplicationMisuseReport[];
    observed: number;
  }> {
    if (!this.ifoodMisuse) return { applications: [], observed: 0 };
    const rows = await this.prisma.$queryRaw<IfoodConnectionRow[]>(Prisma.sql`
      SELECT "id", "config", "secretRef"
      FROM "IntegrationConnection"
      WHERE "provider" = 'ifood'
        AND "status" IN ('ACTIVE', 'DEGRADED')
    `);
    const byApplication = new Map<string, string[]>();
    for (const row of rows) {
      const ref = ifoodApplicationRef(ifoodApplicationMaterial(row));
      // Conexao sem material identificavel nao vira aplicacao: juntar
      // credenciais possivelmente diferentes inventaria uma taxa que nenhum
      // aplicativo tem.
      if (ref === IFOOD_APPLICATION_REF_UNKNOWN) continue;
      const bucket = byApplication.get(ref) ?? [];
      bucket.push(row.id);
      byApplication.set(ref, bucket);
    }
    // Aplicacao com UMA conexao so fica de fora: o agregado seria a copia da
    // serie por conexao. E o que mantem a cardinalidade em ZERO na instalacao
    // onde ninguem compartilha credencial, que e a esmagadora maioria.
    const shared = [...byApplication.entries()]
      .filter(([, ids]) => ids.length > 1)
      .sort(
        ([leftRef, left], [rightRef, right]) =>
          right.length - left.length || leftRef.localeCompare(rightRef),
      );
    const applications: IfoodApplicationMisuseReport[] = [];
    for (const [ref, ids] of shared.slice(0, IFOOD_APPLICATION_METRIC_LIMIT)) {
      applications.push(
        await this.ifoodMisuse.snapshotApplication(ref, [...ids].sort()),
      );
    }
    return { applications, observed: shared.length };
  }
}

/** Retrato do gravador -> so os numeros que viram serie. Exportado para o spec. */
export function toIfoodMisuseMetricSnapshot(
  reports: readonly IfoodMisuseReport[],
  applicationReports: readonly IfoodApplicationMisuseReport[] = [],
  /**
   * Quantas aplicacoes compartilhadas existiam antes do teto por ciclo.
   * Separado da lista de proposito: e o unico jeito de o painel saber que o
   * teto mordeu, em vez de a aplicacao sumir calada.
   */
  applicationsObserved = applicationReports.length,
): IfoodMisuseMetricSnapshot {
  const connections: IfoodMisuseConnectionMetric[] = reports.map((report) => {
    const violations = {} as Record<string, 0 | 1>;
    for (const type of IFOOD_MISUSE_VIOLATION_TYPES) violations[type] = 0;
    for (const violation of report.violations) violations[violation.type] = 1;
    const warnings = warningFlags(report.warnings);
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
      warnings,
    };
  });
  const applications: IfoodMisuseApplicationMetric[] = applicationReports.map(
    (report) => {
      const violations = {} as Record<string, 0 | 1>;
      for (const type of IFOOD_MISUSE_VIOLATION_TYPES) violations[type] = 0;
      for (const violation of report.violations) violations[violation.type] = 1;
      return {
        applicationRef: report.applicationRef,
        connections: report.connectionIds.length,
        // So as familias com limiar na politica. Uma familia sem limiar nao
        // tem "perto do corte" para o painel desenhar, e publicar as 16 levaria
        // este bloco de 19 para 28 series por aplicacao (quase metade a mais)
        // sem responder pergunta nenhuma. Os numeros crus das outras nove
        // continuam visiveis por conexao.
        families: IFOOD_ENDPOINT_FAMILIES.filter(
          (family) => report.families[family].thresholdPct !== null,
        ).map((family) => ({
          family,
          errorRatePct: report.families[family].errorRatePct,
        })),
        ackRatioPct: report.ack.ratioPct,
        violations,
        warnings: warningFlags(report.warnings),
      };
    },
  );
  return {
    observedAtMs: Date.now(),
    connections,
    applications,
    applicationsObserved,
  };
}

/**
 * Lista de avisos -> tipo: 0|1, com TODOS os tipos presentes.
 *
 * Zerado tambem sai, pela mesma razao das violacoes: serie que aparece e some
 * conforme o defeito nao deixa nem o painel desenhar uma linha continua nem o
 * `> 0` do Prometheus ter contra o que comparar — e "sumiu" passaria a
 * significar tanto "melhorou" quanto "a sonda cegou".
 *
 * Uma funcao para as duas unidades: o retrato da aplicacao e o mesmo formato
 * do retrato da conexao, e duas copias divergiriam sem nada acusando.
 */
function warningFlags(
  warnings: readonly { type: string }[],
): Record<string, 0 | 1> {
  const flags = {} as Record<string, 0 | 1>;
  for (const type of IFOOD_MISUSE_WARNING_TYPES) flags[type] = 0;
  for (const warning of warnings) flags[warning.type] = 1;
  return flags;
}

type ConnectionRow = { status: string; total: bigint };
type IfoodConnectionRow = {
  id: string;
  config: Prisma.JsonValue | null;
  secretRef: string | null;
};
type OldestSyncRow = { ageSeconds: number | null };
type CommandRow = {
  type: string;
  total: bigint;
  oldestDueAgeSeconds: number | null;
};
type UnconfirmedRow = { type: string; total: bigint };
