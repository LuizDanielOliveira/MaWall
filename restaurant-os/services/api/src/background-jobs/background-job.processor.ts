import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Job } from 'bullmq';
import {
  shouldScheduleAlertsEngine,
  shouldScheduleConsolidationMonitor,
  shouldScheduleLoadMonitor,
  shouldScheduleOutcomeMonitor,
  shouldScheduleOutboxRelay,
  shouldSchedulePatternMonitor,
} from '../config/runtime-flags';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { OutcomeEvaluationRunner } from '../core-ai/outcomes/outcome-evaluation.runner';
import { PatternCycleService } from '../core-ai/patterns/pattern-cycle.service';
import { ConsolidationCycleService } from '../core-ai/consolidation/consolidation-cycle.service';
import { DeadlineService } from '../deadlines/deadline.service';
import { TenantContextService } from '../database/tenant-context.service';
import { OutboxService } from '../domain-events/outbox.service';
import { RedisRealtimeEffectPublisher } from '../domain-events/redis-realtime-effect.publisher';
import { AlertsEngineService } from '../operational-alerts/alerts-engine.service';
import { LoadMonitorService } from '../operational-load/load-monitor.service';
import { ProjectionScheduler } from '../projections/projection.scheduler';
import { PublicOrderExpiryService } from '../public-store/public-order-expiry.service';
import { WebhookDeliveryService } from '../webhooks/webhook-delivery.service';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import {
  type BackgroundJobLeaseExecutionContext,
  BackgroundJobLeaseService,
  BackgroundJobLeaseUnavailableError,
} from './background-job-lease.service';
import { BackgroundJobWatermarkService } from './background-job-watermark.service';
import { resolveBackgroundJobSchedule } from './background-job-schedule';
import {
  BackgroundJobName,
  isBackgroundJobWatermarked,
  type BackgroundJobData,
} from './background-jobs.types';

export type BackgroundJobResult =
  | { executed: false; reason: 'lease-held' | 'disabled' | 'superseded' }
  | { executed: true; detail: Record<string, unknown> };

@Injectable()
export class BackgroundJobProcessor {
  private readonly tracer = trace.getTracer('restaurant-os-background-jobs');

  constructor(
    private readonly config: ConfigService,
    private readonly projections: ProjectionScheduler,
    private readonly deadlines: DeadlineService,
    private readonly outbox: OutboxService,
    private readonly loadMonitor: LoadMonitorService,
    private readonly alertsEngine: AlertsEngineService,
    private readonly patternCycle: PatternCycleService,
    private readonly outcomeEvaluation: OutcomeEvaluationRunner,
    private readonly consolidationCycle: ConsolidationCycleService,
    private readonly lease: BackgroundJobLeaseService,
    private readonly watermark: BackgroundJobWatermarkService,
    @Optional()
    private readonly realtimeEffects?: RedisRealtimeEffectPublisher,
    @Optional()
    private readonly webhookDelivery?: WebhookDeliveryService,
    @Optional()
    private readonly integrationSync?: IntegrationSyncService,
    @Optional()
    private readonly publicOrderExpiry?: PublicOrderExpiryService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  async process(
    job: Job<BackgroundJobData, BackgroundJobResult>,
  ): Promise<BackgroundJobResult> {
    if (!this.isKnownJob(job.name)) {
      throw new Error('Unknown background job');
    }
    return this.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        reason: `Executar job global allowlisted ${job.name}`,
        subject: job.name,
      },
      () => this.processWithinSystemScope(job),
    );
  }

  private async processWithinSystemScope(
    job: Job<BackgroundJobData, BackgroundJobResult>,
  ): Promise<BackgroundJobResult> {
    const jobName = job.name;
    // `process` valida antes de abrir SystemScope; este cast estreita a chave
    // no restante do pipeline sem permitir job desconhecido dentro do bypass.
    if (!this.isKnownJob(jobName)) throw new Error('Unknown background job');

    return this.tracer.startActiveSpan(
      `background.${jobName}`,
      { kind: SpanKind.CONSUMER },
      async (span) => {
        try {
          const result = await this.executeKnownJob(
            jobName,
            this.scheduledAt(job),
            job.attemptsStarted ?? 0,
          );
          span.setStatus({ code: SpanStatusCode.OK });
          return result;
        } catch (error) {
          // Não registra exception: mensagens e stacks podem conter dados.
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  private async executeKnownJob(
    jobName: BackgroundJobName,
    scheduledAt: Date,
    attemptsStarted: number,
  ): Promise<BackgroundJobResult> {
    if (!this.isEnabled(jobName)) {
      return { executed: false, reason: 'disabled' };
    }

    if (jobName === BackgroundJobName.OutboxRelay) {
      // O claim com FOR UPDATE SKIP LOCKED e lockedBy e a barreira correta
      // para o relay. Nao mantemos uma transacao/advisory lock aberta durante
      // I/O com Kafka.
      const result = await this.outbox.flushPending();
      return { executed: true, detail: result };
    }

    if (jobName === BackgroundJobName.WebhookDelivery) {
      if (!this.webhookDelivery) {
        throw new Error('Webhook delivery worker is unavailable');
      }
      const result = await this.webhookDelivery.processDue();
      return { executed: true, detail: result };
    }

    if (jobName === BackgroundJobName.IntegrationSync) {
      if (!this.integrationSync) {
        throw new Error('Integration sync worker is unavailable');
      }
      const configuredLimit = Number(
        this.config.get<number | string>('INTEGRATION_SYNC_BATCH_SIZE', 10),
      );
      if (
        !Number.isSafeInteger(configuredLimit) ||
        configuredLimit < 1 ||
        configuredLimit > 100
      ) {
        throw new Error('Invalid integration sync batch size');
      }
      const limit = configuredLimit;
      // ENFILEIRA antes de consumir. `processPending` so executa o que ja
      // existe; ate aqui, quem criava execucao era o botao da tela — ou seja,
      // pedido de marketplace so chegava por clique. No iFood o custo e duplo:
      // sem polling periodico a loja sai do ar para o consumidor.
      //
      // Falha ao enfileirar nao impede o consumo: execucoes ja pendentes
      // precisam rodar mesmo que a varredura de conexoes tropece.
      let enqueued = 0;
      try {
        enqueued = (await this.integrationSync.enqueueDueConnections())
          .enqueued;
      } catch {
        /* o proximo ciclo tenta de novo; o que ja esta na fila segue */
      }
      const result = await this.integrationSync.processPending(limit);
      return {
        executed: true,
        detail: { enqueued, processed: result.length },
      };
    }

    const watermarked = isBackgroundJobWatermarked(jobName);
    const operation = async (execution: BackgroundJobLeaseExecutionContext) => {
      execution.signal.throwIfAborted();
      // A espera de recuperacao pode durar ate o TTL da lease. Revalida a
      // chave antes de qualquer efeito para honrar uma desativacao no periodo.
      if (!this.isEnabled(jobName)) {
        return { disabled: true, superseded: false, detail: {} };
      }
      if (watermarked && !(await this.watermark.claim(jobName, scheduledAt))) {
        return { disabled: false, superseded: true, detail: {} };
      }

      execution.signal.throwIfAborted();
      const detail = await this.executeHandler(jobName, scheduledAt, execution);
      execution.signal.throwIfAborted();
      if (watermarked) {
        await this.watermark.complete(jobName, scheduledAt);
      }
      return { disabled: false, superseded: false, detail };
    };
    // `attemptsStarted > 1` identifica que o mesmo job voltou a active (por
    // stall/retry). Somente essa retomada espera a lease fantasma; jobs novos
    // sobrepostos coalescem sem ocupar toda a concorrencia do worker.
    const recovering = watermarked && attemptsStarted > 1;
    const leased = recovering
      ? await this.lease.runExclusive(jobName, operation, {
          waitForAvailability: true,
        })
      : await this.lease.runExclusive(jobName, operation);

    if (!leased.acquired) {
      if (recovering) throw new BackgroundJobLeaseUnavailableError();
      return { executed: false, reason: 'lease-held' };
    }
    if (leased.value.disabled) {
      return { executed: false, reason: 'disabled' };
    }
    if (leased.value.superseded) {
      return { executed: false, reason: 'superseded' };
    }
    return { executed: true, detail: leased.value.detail };
  }

  private async executeHandler(
    jobName: BackgroundJobName,
    scheduledAt: Date,
    execution: BackgroundJobLeaseExecutionContext,
  ): Promise<Record<string, unknown>> {
    switch (jobName) {
      case BackgroundJobName.ProjectionCatchUp: {
        const result = await this.projections.tick({
          throwOnFailure: true,
          execution,
        });
        return {
          projections: result.projections,
          applied: result.applied,
        };
      }
      case BackgroundJobName.DeadlineScan: {
        const result = await this.deadlines.scanBreaches(
          new Date(),
          200,
          execution,
        );
        return { scanned: result.scanned, breached: result.breached };
      }
      case BackgroundJobName.OperationalLoadCapture: {
        return {
          ...(await this.loadMonitor.tick(scheduledAt, {
            throwOnFailure: true,
            execution,
          })),
        };
      }
      case BackgroundJobName.OperationalAlertsScan: {
        const result = await this.alertsEngine.runAllChecks({
          throwOnFailure: true,
          now: scheduledAt,
          execution,
        });
        if (this.realtimeEffects) {
          const effectId = createHash('sha256')
            .update(
              `${BackgroundJobName.OperationalAlertsScan}:${scheduledAt.toISOString()}`,
            )
            .digest('hex')
            .slice(0, 24);
          await this.realtimeEffects.publishOperationalAlertsInvalidated(
            scheduledAt,
            effectId,
          );
        }
        return { ...result };
      }
      case BackgroundJobName.PublicOrderExpire: {
        if (!this.publicOrderExpiry) {
          throw new Error('Public order expiry worker is unavailable');
        }
        /*
         * LIBERAR ANTES DE EXPIRAR, e a ordem e a regra e nao uma coincidencia
         * de leitura.
         *
         * As duas varreduras olham o MESMO conjunto — ticket `PENDING_REVIEW` —
         * e um ticket pago que vence neste slot esta nas duas. `expireDue`
         * move o status, e `releaseAfterPayment` exige `PENDING_REVIEW`: expirar
         * primeiro fecharia a porta justamente para o pedido que tinha o melhor
         * direito de passar, e o cliente que pagou receberia um estorno em vez
         * do jantar.
         *
         * Uma falha na liberacao NAO impede a expiracao: sao dois efeitos
         * independentes sobre linhas diferentes, e deixar de expirar tickets
         * velhos porque uma filial falhou em liberar seria trocar um problema
         * por outro maior.
         */
        /*
         * RECONSULTAR ANTES DE LIBERAR, pela mesma razao que liberar vem antes
         * de expirar: cada passo so alcanca o que o anterior deixou pronto.
         *
         * `releaseStrandedPaid` resgata ticket retido cuja cobranca ja esta
         * `PAID`. A cobranca de CARTAO presa em `PENDING` nunca chegava la — o
         * trilho do cartao nao tinha conciliacao nenhuma, entao para ela o
         * dinheiro "nao tinha entrado" e o ticket ficava retido para sempre.
         * Esta chamada e o elo que faltava: pergunta ao provedor, escreve
         * `PAID`, e ai a liberacao logo abaixo enxerga o ticket.
         */
        const reconciledResult =
          await this.publicOrderExpiry.reconcileStuckCardCharges(
            scheduledAt,
            execution,
          );
        const releasedResult = await this.publicOrderExpiry.releaseStrandedPaid(
          scheduledAt,
          execution,
        );
        // `scheduledAt`, nao `new Date()`: o instante logico do slot e o mesmo
        // para todas as filiais da varredura.
        const result = await this.publicOrderExpiry.expireDue(
          scheduledAt,
          execution,
        );
        return {
          ...result,
          cardReconciled: reconciledResult.reconciled,
          cardReconcileFailed: reconciledResult.failed,
          released: releasedResult.released,
          releaseFailed: releasedResult.failed,
        };
      }
      case BackgroundJobName.SinapsePatternRefresh: {
        return {
          ...(await this.patternCycle.tick(scheduledAt, {
            throwOnFailure: true,
            execution,
          })),
        };
      }
      case BackgroundJobName.SinapseOutcomeEvaluate: {
        return {
          ...(await this.outcomeEvaluation.run(scheduledAt, {
            throwOnFailure: true,
            execution,
          })),
        };
      }
      case BackgroundJobName.SinapseConsolidationRun: {
        return {
          ...(await this.consolidationCycle.tick(scheduledAt, {
            throwOnFailure: true,
            execution,
          })),
        };
      }
      case BackgroundJobName.SinapseInitiativeScan: {
        // Defesa em profundidade: o rollout permanece bloqueado mesmo se um
        // job residual for injetado manualmente na fila.
        throw new Error('Initiative rollout is blocked');
      }
      default:
        throw new Error('Unknown background job after validation');
    }
  }

  private isEnabled(jobName: BackgroundJobName): boolean {
    switch (jobName) {
      case BackgroundJobName.ProjectionCatchUp:
        return (
          this.config.get<string>('PROJECTIONS_SCHEDULER_ENABLED', 'auto') !==
          'false'
        );
      case BackgroundJobName.DeadlineScan:
        return (
          this.config.get<string>('DEADLINE_MONITOR_ENABLED', 'auto') !==
          'false'
        );
      case BackgroundJobName.OutboxRelay:
        return shouldScheduleOutboxRelay(this.config);
      case BackgroundJobName.WebhookDelivery:
        return (
          resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
            .INTEGRATION_WRITES_ENABLED &&
          this.config.get<string>('WEBHOOKS_ENABLED', 'false') === 'true'
        );
      case BackgroundJobName.IntegrationSync:
        return (
          resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
            .INTEGRATION_WRITES_ENABLED &&
          this.config.get<string>('INTEGRATION_SYNC_ENABLED', 'false') ===
            'true'
        );
      case BackgroundJobName.OperationalLoadCapture:
        return shouldScheduleLoadMonitor(this.config);
      case BackgroundJobName.OperationalAlertsScan:
        return shouldScheduleAlertsEngine(this.config);
      case BackgroundJobName.PublicOrderExpire:
        // `auto` liga: um ticket que nunca expira e pior que uma varredura que
        // roda para nada. Desligar exige dizer `false`.
        return (
          this.config.get<string>('PUBLIC_ORDER_EXPIRY_ENABLED', 'auto') !==
          'false'
        );
      case BackgroundJobName.SinapsePatternRefresh:
        return shouldSchedulePatternMonitor(this.config);
      case BackgroundJobName.SinapseOutcomeEvaluate:
        return shouldScheduleOutcomeMonitor(this.config);
      case BackgroundJobName.SinapseConsolidationRun:
        return shouldScheduleConsolidationMonitor(this.config);
      case BackgroundJobName.SinapseInitiativeScan:
        return false;
    }
  }

  private isKnownJob(name: string): name is BackgroundJobName {
    return Object.values(BackgroundJobName).includes(name as BackgroundJobName);
  }

  private scheduledAt(job: Job<BackgroundJobData>): Date {
    const schedule = resolveBackgroundJobSchedule(job);
    if (!schedule) throw new Error('Invalid background job schedule');
    return new Date(schedule.timestamp);
  }
}
