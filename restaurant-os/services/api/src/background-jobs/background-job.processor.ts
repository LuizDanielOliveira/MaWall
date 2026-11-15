import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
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
import {
  allowsDeferredCardMachineIntegration,
  resolveReleaseCapabilitiesFrom,
} from '../config/release-capabilities';
import { createRequestCorrelation } from '../observability/correlation';
import { runWithRequestCorrelation } from '../observability/request-context.service';
import { OutcomeEvaluationRunner } from '../core-ai/outcomes/outcome-evaluation.runner';
import { PatternCycleService } from '../core-ai/patterns/pattern-cycle.service';
import { ConsolidationCycleService } from '../core-ai/consolidation/consolidation-cycle.service';
import { DeadlineService } from '../deadlines/deadline.service';
import { FiscalEmissionService } from '../fiscal/emission/fiscal-emission.service';
import { TenantContextService } from '../database/tenant-context.service';
import { OutboxService } from '../domain-events/outbox.service';
import { RedisRealtimeEffectPublisher } from '../domain-events/redis-realtime-effect.publisher';
import { AlertsEngineService } from '../operational-alerts/alerts-engine.service';
import { LoadMonitorService } from '../operational-load/load-monitor.service';
import {
  CARD_MACHINE_INBOX_UPDATED_EVENT,
  type CardMachineInboxAviso,
} from '../payments/card-machine-inbox.service';
import { CardMachinePaymentsService } from '../payments/card-machine-payments.service';
import { PaymentChargesService } from '../payments/payment-charges.service';
import { RefundIntentService } from '../payments/refund-intent.service';
import { ProjectionScheduler } from '../projections/projection.scheduler';
import { PublicOrderExpiryService } from '../public-store/public-order-expiry.service';
import { WebhookDeliveryService } from '../webhooks/webhook-delivery.service';
import { IntegrationSyncService } from '../integrations/integration-sync.service';
import { ReadyOverdueWatchService } from '../kitchen/ready-overdue-watch.service';
import {
  type BackgroundJobLeaseExecutionContext,
  BackgroundJobLeaseService,
  BackgroundJobLeaseUnavailableError,
} from './background-job-lease.service';
import { BackgroundJobWatermarkService } from './background-job-watermark.service';
import {
  isOnDemandV2,
  resolveBackgroundJobSchedule,
} from './background-job-schedule';
import { LoyaltyService } from '../public-store/loyalty/loyalty.service';
import { StoreOrderReviewService } from '../public-store/reviews/store-order-review.service';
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
    /*
     * NOVOS E POR ULTIMO, pela regra que ja vale nos outros construtores deste
     * repositorio: specs montam por POSICAO, e dependencia nova no meio
     * desloca em silencio todas as seguintes. Os dois servem ao job
     * `payment.reconcile` — o consumidor de fila que assumiu, em producao, as
     * duas tarefas de dinheiro que so o monitor inline (dev) executava.
     */
    @Optional()
    private readonly paymentCharges?: PaymentChargesService,
    @Optional()
    private readonly refundIntents?: RefundIntentService,
    /*
     * Loja App v5 / B3 (29/09/2026), tambem por ultimo e `@Optional()`: o
     * clube de pontos (`loyalty.reconcile`) e o executor de retencao da
     * avaliacao (`store-order-review.redact`). Os dois vem de
     * `PublicStoreModule`, que este modulo ja importa.
     */
    @Optional()
    private readonly loyalty?: LoyaltyService,
    @Optional()
    private readonly storeOrderReviews?: StoreOrderReviewService,
    /*
     * PK-30 (16/10/2026), por ultimo e `@Optional()` pela mesma regra: a
     * caixa de entrada da Point Mini. O servico mora em `PaymentsModule`, que
     * nao o exporta; o `ModuleRef` o alcanca na hora do job, sem mudar o
     * grafo de modulos. Sem ele, o job falha com nome (e o proximo tique
     * tenta de novo).
     */
    @Optional()
    private readonly moduleRef?: ModuleRef,
    /*
     * Nota fiscal F3 (16/10/2026), por ultimo e `@Optional()` pela mesma
     * regra: a emissao da NFC-e (`fiscal.issue`). Vem de
     * `FiscalEmissionModule`, que este modulo importa.
     */
    @Optional()
    private readonly fiscalEmission?: FiscalEmissionService,
    /*
     * Pronto pelo tempo (15/11/2026), por ultimo e `@Optional()` pela mesma
     * regra: o vigia do pronto vencido (`kitchen.ready-overdue.scan`). Vem de
     * `ReadyOverdueModule`, que este modulo importa. Sem ele, o job falha com
     * nome e o tique seguinte tenta de novo.
     */
    @Optional()
    private readonly readyOverdueWatch?: ReadyOverdueWatchService,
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
        /*
         * UMA CORRELACAO POR EXECUCAO, e ela abre ANTES do primeiro efeito.
         *
         * O DEFEITO (CACE-09, medido em 02/09/2026): `SafeStructuredLogger` lia
         * a correlacao so do AsyncLocalStorage, e o unico lugar que o populava
         * era o interceptor HTTP. Worker nao passa por interceptor — entao todo
         * log emitido de dentro de um job saia sem `requestId` e sem `traceId`.
         * Um pedido que falha ao gerar cobranca deixava duas pontas soltas: o
         * log da API com o requestId e o log do job sem nada, em dois servicos
         * Railway diferentes, ligados so por timestamp a olho.
         *
         * `createRequestCorrelation` e o MESMO helper do caminho HTTP, e nao
         * uma segunda politica: com SDK OTel ativo ele adota o span que acabou
         * de ser aberto acima (o log e o trace passam a falar do mesmo id); sem
         * SDK o contexto do span e todo zero e ele sorteia um traceId local.
         * Nos dois casos a execucao ganha identidade propria — duas passadas do
         * mesmo job nunca compartilham `requestId`.
         *
         * NAO ha traceparent vindo do envelope de proposito: o job repetido e
         * criado UMA vez pelo JobScheduler do BullMQ e reexecutado por
         * cronograma. Um traceparent gravado no template ficaria congelado e
         * colaria milhares de execucoes num rastro unico — pior que rastro
         * nenhum, porque pareceria correlacao.
         */
        const correlation = createRequestCorrelation(
          undefined,
          undefined,
          span.spanContext(),
        );
        return runWithRequestCorrelation(correlation, async () => {
          try {
            const result = await this.executeKnownJob(
              jobName,
              this.scheduledAt(job),
              job.attemptsStarted ?? 0,
              job.data,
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
        });
      },
    );
  }

  private async executeKnownJob(
    jobName: BackgroundJobName,
    scheduledAt: Date,
    attemptsStarted: number,
    data?: BackgroundJobData,
  ): Promise<BackgroundJobResult> {
    if (!this.isEnabled(jobName)) {
      return { executed: false, reason: 'disabled' };
    }

    if (jobName === BackgroundJobName.CardMachineInboxSync) {
      if (
        data &&
        isOnDemandV2(data) &&
        !allowsDeferredCardMachineIntegration(this.config.get('NODE_ENV'))
      ) {
        return { executed: false, reason: 'disabled' };
      }
      // Sem lease por nome: duas filiais sincronizam ao mesmo tempo, e quem
      // impede duas passadas na MESMA filial e o CAS de 8 s no cursor dela.
      // A passada por filial roda com o tenant da filial fixado; a agendada
      // (sem filial) so vence o que passou das 12 h, numa escrita por CAS.
      const service = this.cardMachinePayments();
      if (data && isOnDemandV2(data)) {
        const result = await this.tenantContext.runWithTenantScope(
          {
            tenantId: data.scope.tenantId,
            branchId: data.scope.branchId,
            source: 'internal',
          },
          () =>
            service.syncInbox(
              data.scope,
              new Date(),
              this.avisoDaCaixaDaMini(),
            ),
        );
        return { executed: true, detail: { ...result } };
      }
      return {
        executed: true,
        detail: {
          ...(await service.expireInbox(
            scheduledAt,
            this.avisoDaCaixaDaMini(),
          )),
        },
      };
    }

    if (jobName === BackgroundJobName.FiscalIssue) {
      // A conta posta pelo `bill.closed` roda SEM lease por nome, com o
      // tenant da filial fixado: duas contas emitem ao mesmo tempo, e quem
      // impede duas emissoes da MESMA conta e o banco (uma tentativa viva por
      // conta, CAS PENDING -> SENDING). A passada agendada (a rede da frota)
      // segue abaixo, SOB LEASE como os outros jobs da lane critica: o
      // agendador do BullMQ cria a proxima iteracao quando pega a atual, e
      // uma passada lenta (SEFAZ fora) sem lease se sobreporia ate ocupar a
      // concorrencia da lane que o dinheiro parado divide.
      const service = this.fiscalEmission;
      if (!service) throw new Error('Fiscal issue worker is unavailable');
      if (data && isOnDemandV2(data) && data.billId) {
        const billId = data.billId;
        const result = await this.tenantContext.runWithTenantScope(
          {
            tenantId: data.scope.tenantId,
            branchId: data.scope.branchId,
            source: 'internal',
          },
          () =>
            service.issueBill(data.scope, billId, { trigger: 'BILL_CLOSED' }),
        );
        return { executed: true, detail: { ...result } };
      }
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
         * `PAID`. A cobranca presa em `PENDING` nunca chegava la — o cartao
         * porque nao tinha conciliacao nenhuma, e o PIX porque a unica
         * varredura dele morava num monitor que so roda inline em dev
         * (`legacyTimers`), nunca em producao. Esta chamada e o elo que
         * faltava, e cobre OS DOIS trilhos: pergunta ao provedor, escreve
         * `PAID`, e ai a liberacao logo abaixo enxerga o ticket.
         */
        const reconciledResult =
          await this.publicOrderExpiry.reconcileStuckPublicOrderCharges(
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
          chargesReconciled: reconciledResult.reconciled,
          chargeReconcileFailed: reconciledResult.failed,
          released: releasedResult.released,
          // Liberacoes que commitaram sem avisar e foram reentregues. Diferente
          // de zero = houve crash entre o commit e o efeito; ver
          // `releaseEffectsPendingAt`.
          releaseRedelivered: releasedResult.redelivered,
          releaseFailed: releasedResult.failed,
        };
      }
      case BackgroundJobName.PaymentReconcile: {
        /*
         * AS DUAS TAREFAS DO MONITOR MORTO, agora com consumidor de producao.
         *
         * `PixChargeReconcilerMonitor` fazia exatamente isto num timer inline —
         * e timer inline exige `legacyTimers`, que e FALSO em producao (modo
         * real = queue). O efeito medido na auditoria de 27/08/2026: cobranca
         * paga com webhook perdido fora do link publico nao tinha rede nenhuma,
         * e `RefundIntentService.processDue` nao tinha NENHUM chamador vivo —
         * estorno automatico nunca executava e os intents acumulavam.
         *
         * A ORDEM espelha o tick do monitor: varrer cobrancas presas ANTES de
         * executar estornos, porque a varredura pode revelar desfechos de que o
         * estorno depende. As duas rotinas ja isolam falha por item (a varredura
         * conta `failed` por cobranca; o executor faz claim com SKIP LOCKED e
         * agenda retentativa) — o que chega a lancar aqui e infraestrutura, e
         * ai o retry do BullMQ e o comportamento certo.
         */
        if (!this.paymentCharges || !this.refundIntents) {
          throw new Error('Payment reconcile worker is unavailable');
        }
        const sweep = await this.paymentCharges.reconcileStuckCharges({
          scope: 'SYSTEM_SWEEP',
          now: scheduledAt,
        });
        execution.signal.throwIfAborted();
        const refunds = await this.refundIntents.processDue(50);
        return {
          scanned: sweep.scanned,
          settled: sweep.settled,
          stillPending: sweep.stillPending,
          expired: sweep.expired,
          requiresManual: sweep.requiresManual,
          prepaidAwaitingReview: sweep.prepaidAwaitingReview,
          sweepFailed: sweep.failed,
          refundsClaimed: refunds.claimed,
          refundsSucceeded: refunds.succeeded,
          refundsRetried: refunds.retried,
          refundsDeadLettered: refunds.deadLettered,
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
      case BackgroundJobName.LoyaltyReconcile: {
        // Tres varreduras, falha isolada por (tenant, filial) dentro de cada
        // uma; o que chega a lancar aqui e infraestrutura, e ai o retry do
        // BullMQ e o comportamento certo. `scheduledAt`, nao `new Date()`: o
        // instante logico do slot e o mesmo para toda a varredura.
        if (!this.loyalty) {
          throw new Error('Loyalty reconcile worker is unavailable');
        }
        return { ...(await this.loyalty.reconcile(scheduledAt, execution)) };
      }
      case BackgroundJobName.FiscalIssue: {
        // A passada da nota fiscal: o sinal da lease para a passada (lease
        // perdida, nenhuma conta nova comeca), e ela tem orcamento proprio
        // de 20 s.
        if (!this.fiscalEmission) {
          throw new Error('Fiscal issue worker is unavailable');
        }
        return {
          ...(await this.fiscalEmission.sweep({ signal: execution.signal })),
        };
      }
      case BackgroundJobName.ReadyOverdueScan: {
        // O vigia do pronto vencido: so avisa na Central, nunca escreve
        // status. Cada efeito confere a lease na propria transacao. O relogio
        // e o de AGORA, e nao o do slot: um slot atrasado julgaria o pedido
        // com um relogio velho e fecharia um aviso que ainda vale.
        if (!this.readyOverdueWatch) {
          throw new Error('Ready overdue watch worker is unavailable');
        }
        const result = await this.readyOverdueWatch.scan(new Date(), execution);
        // O socket deste processo nao tem cliente: a Central (na API) fica
        // sabendo pelo publicador de efeitos, so quando algo mudou. Falha no
        // aviso a tela nao desfaz o que ja foi gravado; a cadencia da tela
        // cobre.
        if (
          result.raised + result.updated + result.resolved > 0 &&
          this.realtimeEffects?.isReady()
        ) {
          const effectId = createHash('sha256')
            .update(
              `${BackgroundJobName.ReadyOverdueScan}:${scheduledAt.toISOString()}`,
            )
            .digest('hex')
            .slice(0, 24);
          try {
            await this.realtimeEffects.publishOperationalAlertsInvalidated(
              scheduledAt,
              effectId,
            );
          } catch {
            /* a Central rele na cadencia dela */
          }
        }
        return { ...result };
      }
      case BackgroundJobName.StoreOrderReviewRedact: {
        if (!this.storeOrderReviews) {
          throw new Error('Store order review redaction worker is unavailable');
        }
        const result = await this.storeOrderReviews.redactExpiredComments(
          scheduledAt,
          execution,
        );
        // Nao confirmar o slot duravel enquanto alguma filial ficou por fazer.
        // O retry e seguro: o handler seleciona apenas comentarios nao redigidos.
        if (result.failed > 0) {
          throw new Error('Store order review redaction was incomplete');
        }
        return { ...result };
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
          (resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
            .INTEGRATION_WRITES_ENABLED ||
            resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
              .IFOOD_ORDERS_ENABLED ||
            resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
              .IFOOD_MANAGEMENT_ENABLED) &&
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
      case BackgroundJobName.PaymentReconcile:
        // `auto` liga, como os vizinhos criticos: dinheiro parado sem rede e
        // pior que uma varredura que roda para nada. O monitor inline de dev
        // continua exigindo opt-in textual; ESTE e o consumidor de producao e
        // nao pode depender de alguem lembrar de uma variavel.
        return (
          this.config.get<string>('PAYMENT_RECONCILE_ENABLED', 'auto') !==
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
      case BackgroundJobName.LoyaltyReconcile:
        // `auto` liga: um ponto que nunca e creditado (ou nunca revertido
        // depois do estorno) e pior que uma varredura que roda para nada.
        return (
          this.config.get<string>('LOYALTY_RECONCILE_ENABLED', 'auto') !==
          'false'
        );
      case BackgroundJobName.StoreOrderReviewRedact:
        // `auto` liga: e obrigacao de retencao (LGPD), nao funcionalidade.
        return (
          this.config.get<string>(
            'STORE_ORDER_REVIEW_REDACT_ENABLED',
            'auto',
          ) !== 'false'
        );
      case BackgroundJobName.CardMachineInboxSync:
        // `auto` liga: sem a passada, a caixa de entrada da Mini fica parada
        // no que o banco ja tem, e o garcom que so cobra na Mini some do Caixa.
        return (
          this.config.get<string>('CARD_MACHINE_INBOX_SYNC_ENABLED', 'auto') !==
          'false'
        );
      case BackgroundJobName.FiscalIssue:
        // `auto` liga a PASSADA, nao a nota: quem decide se alguma nota sai e
        // o teto global `NFCE_ISSUANCE_*` (fechado por padrao) e a liberacao
        // por filial (D9). Com o teto fechado a passada nao consulta nada.
        return (
          this.config.get<string>('FISCAL_ISSUE_ENABLED', 'auto') !== 'false'
        );
      case BackgroundJobName.ReadyOverdueScan:
        // `auto` liga: o vigia so avisa, e um pedido parado depois do prazo
        // sem aviso nenhum e pior que uma varredura que roda para nada.
        return (
          this.config.get<string>('READY_OVERDUE_SCAN_ENABLED', 'auto') !==
          'false'
        );
    }
  }

  /**
   * O aviso da caixa de entrada da Mini a partir do worker. O socket deste
   * processo nao tem cliente (a tela esta ligada na API); o publicador de
   * efeitos atravessa o Redis ate ela, nas mesmas salas (`bill.view` e
   * `cash_register.view` da filial). Vai a dica de invalidacao sanitizada:
   * nenhum dado do pagamento, e a tela rele pelo GET autorizado. Sem
   * publicador (dev sem Redis) ou fora do ar: silencio, a cadencia cobre.
   */
  private avisoDaCaixaDaMini(): CardMachineInboxAviso | undefined {
    const efeitos = this.realtimeEffects;
    if (!efeitos) return undefined;
    return async (scope, hint) => {
      if (!efeitos.isReady()) return;
      await efeitos.publishIntegrationInvalidation({
        id: `cmi-${scope.branchId}-${hint.revision}`,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        eventType: CARD_MACHINE_INBOX_UPDATED_EVENT,
        eventVersion: 1,
        aggregateType: 'CardMachineInboxCursor',
        aggregateId: scope.branchId,
        payload: { count: hint.count, revision: hint.revision },
        metadata: null,
        createdAt: new Date().toISOString(),
      });
    };
  }

  private cardMachinePayments(): CardMachinePaymentsService {
    let service: CardMachinePaymentsService | undefined;
    try {
      service = this.moduleRef?.get(CardMachinePaymentsService, {
        strict: false,
      });
    } catch {
      service = undefined;
    }
    if (!service) {
      throw new Error('Card machine inbox worker is unavailable');
    }
    return service;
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
