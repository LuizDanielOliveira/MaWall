import type { Job } from 'bullmq';
import { TenantContextService } from '../database/tenant-context.service';
import { currentRequestCorrelation } from '../observability/request-context.service';
import { SafeStructuredLogger } from '../observability/structured-logger';
import {
  BackgroundJobLeaseLostError,
  BackgroundJobLeaseUnavailableError,
  type BackgroundJobLeaseExecutionContext,
} from './background-job-lease.service';
import {
  BackgroundJobProcessor,
  type BackgroundJobResult,
} from './background-job.processor';
import {
  BackgroundJobName,
  type BackgroundJobData,
  isBackgroundJobSlotBased,
} from './background-jobs.types';

const scheduledAt = new Date('2026-07-13T12:00:00.000Z');

function job(
  name: string,
  timestamp = scheduledAt.getTime(),
  opts: Record<string, unknown> = {},
  data?: BackgroundJobData,
  id?: string,
): Job<BackgroundJobData, BackgroundJobResult> {
  const { repeatJobKey, ...persistedOpts } = opts;
  const resolvedData =
    data ??
    (isBackgroundJobSlotBased(name)
      ? {
          schemaVersion: 2 as const,
          source: 'manual-redrive' as const,
          scheduledAt: new Date(timestamp).toISOString(),
        }
      : { schemaVersion: 1 as const, source: 'scheduler' as const });
  return {
    name,
    timestamp,
    opts: persistedOpts,
    repeatJobKey: typeof repeatJobKey === 'string' ? repeatJobKey : undefined,
    data: resolvedData,
    id,
  } as Job<BackgroundJobData, BackgroundJobResult>;
}

describe('BackgroundJobProcessor', () => {
  function build(
    acquired = true,
    configValues: Record<string, string | undefined> = {},
    opts: {
      withPaymentServices?: boolean;
      /** O que o `ModuleRef` devolve para a caixa de entrada da Mini. */
      cardMachinePayments?: unknown;
      /** A emissao da nota fiscal (`fiscal.issue`, F3). */
      fiscalEmission?: unknown;
      storeOrderReviews?: unknown;
    } = {},
  ) {
    const { withPaymentServices = true } = opts;
    const config = {
      get: jest.fn((key: string, fallback?: string) =>
        Object.prototype.hasOwnProperty.call(configValues, key)
          ? configValues[key]
          : {
              NODE_ENV: 'test',
              REDIS_URL: 'redis://redis:6379',
              BACKGROUND_JOBS_MODE: 'queue',
              BACKGROUND_JOBS_ROLE: 'worker',
              KAFKA_BROKERS: 'kafka:9092',
              AI_MODE: 'read-only',
              AI_PROVIDER: 'openai',
              PATTERN_MONITOR_ENABLED: 'true',
              OUTCOME_MONITOR_ENABLED: 'true',
              CONSOLIDATION_MONITOR_ENABLED: 'false',
            }[key] || fallback,
      ),
    };
    const projections = {
      tick: jest.fn().mockResolvedValue({
        projections: 4,
        applied: 7,
        failures: [],
        skipped: false,
      }),
    };
    const deadlines = {
      scanBreaches: jest.fn().mockResolvedValue({ scanned: 2, breached: 1 }),
    };
    const outbox = {
      flushPending: jest.fn().mockResolvedValue({
        claimed: 3,
        published: 2,
        failed: 1,
        ownershipLost: 0,
      }),
    };
    const loadMonitor = {
      tick: jest.fn().mockResolvedValue({
        branches: 2,
        captured: 1,
        deduplicated: 1,
        superseded: 0,
        failed: 0,
      }),
    };
    const alertsEngine = {
      runAllChecks: jest.fn().mockResolvedValue({
        branches: 2,
        checked: 2,
        disabled: 0,
        superseded: 0,
        failed: 0,
        skipped: false,
      }),
    };
    const patternCycle = {
      tick: jest.fn().mockResolvedValue({
        branches: 2,
        completedBranches: 2,
        failedBranches: 0,
        completedStages: 12,
        failedStages: 0,
      }),
    };
    const outcomeEvaluation = {
      run: jest.fn().mockResolvedValue({
        scanned: 3,
        finalized: 2,
        pending: 1,
        deduplicated: 0,
        failed: 0,
        expiredRecommendations: 4,
        expiryFailures: 0,
        recoveredExecutions: 1,
        recoveryFailures: 0,
      }),
    };
    const consolidationCycle = {
      tick: jest.fn().mockResolvedValue({
        branches: 2,
        completedBranches: 2,
        failedBranches: 0,
        appliedBranches: 2,
        replayedBranches: 0,
        supersededBranches: 0,
        prunedMemories: 1,
        enumerationFailed: false,
      }),
    };
    const leaseController = new AbortController();
    const leaseContext: BackgroundJobLeaseExecutionContext = {
      leaseName: 'pending',
      fence: 1n,
      signal: leaseController.signal,
      assertOwnedWithin: jest.fn().mockResolvedValue(undefined),
    };
    const leaseExecutions: BackgroundJobLeaseExecutionContext[] = [];
    const lease = {
      runExclusive: jest.fn(
        async (
          name: string,
          operation: (
            context: BackgroundJobLeaseExecutionContext,
          ) => Promise<unknown>,
        ) => {
          if (!acquired) return { acquired: false };
          const execution = { ...leaseContext, leaseName: name };
          leaseExecutions.push(execution);
          return { acquired: true, value: await operation(execution) };
        },
      ),
    };
    const watermark = {
      claim: jest.fn().mockResolvedValue(true),
      complete: jest.fn().mockResolvedValue(undefined),
    };
    const realtimeEffects = {
      publishOperationalAlertsInvalidated: jest
        .fn()
        .mockResolvedValue({ branches: 2 }),
      isReady: jest.fn(() => true),
      publishIntegrationInvalidation: jest
        .fn()
        .mockResolvedValue({ published: true }),
    };
    const moduleRef = {
      get: jest.fn(() => {
        if (!opts.cardMachinePayments) throw new Error('nao registrado');
        return opts.cardMachinePayments;
      }),
    };
    const webhookDelivery = {
      processDue: jest
        .fn()
        .mockResolvedValue({ claimed: 3, delivered: 2, failed: 1 }),
    };
    const integrationSync = {
      enqueueDueConnections: jest
        .fn()
        .mockResolvedValue({ enqueued: 1, connections: 1 }),
      processPending: jest.fn().mockResolvedValue([
        { id: 'sync-1', status: 'SUCCEEDED' },
        { id: 'sync-2', status: 'SUCCEEDED' },
      ]),
    };
    const publicOrderExpiry = {
      reconcileStuckPublicOrderCharges: jest
        .fn()
        .mockResolvedValue({ branches: 1, reconciled: 2, failed: 1 }),
      releaseStrandedPaid: jest.fn().mockResolvedValue({
        branches: 1,
        released: 1,
        redelivered: 0,
        failed: 0,
      }),
      expireDue: jest
        .fn()
        .mockResolvedValue({ branches: 1, expired: 3, failed: 0 }),
    };
    const paymentCharges = {
      reconcileStuckCharges: jest.fn().mockResolvedValue({
        scanned: 4,
        settled: 2,
        stillPending: 1,
        expired: 1,
        requiresManual: 0,
        prepaidAwaitingReview: 0,
        failed: 0,
      }),
    };
    const refundIntents = {
      processDue: jest.fn().mockResolvedValue({
        claimed: 2,
        succeeded: 1,
        retried: 1,
        deadLettered: 0,
      }),
    };
    return {
      processor: new BackgroundJobProcessor(
        config as never,
        projections as never,
        deadlines as never,
        outbox as never,
        loadMonitor as never,
        alertsEngine as never,
        patternCycle as never,
        outcomeEvaluation as never,
        consolidationCycle as never,
        lease as never,
        watermark as never,
        realtimeEffects as never,
        webhookDelivery as never,
        integrationSync as never,
        publicOrderExpiry as never,
        // `undefined` de proposito: o parametro tem default e o processor usa
        // o TenantContextService REAL — o dispatch abaixo passa pelo allowlist
        // de SystemScope de verdade (subject por nome de job), entao um job
        // novo fora de BACKGROUND_SYSTEM_SCOPE_SUBJECTS fica vermelho aqui.
        undefined,
        (withPaymentServices ? paymentCharges : undefined) as never,
        (withPaymentServices ? refundIntents : undefined) as never,
        undefined,
        opts.storeOrderReviews as never,
        moduleRef as never,
        opts.fiscalEmission as never,
      ),
      config,
      projections,
      deadlines,
      outbox,
      loadMonitor,
      alertsEngine,
      patternCycle,
      outcomeEvaluation,
      consolidationCycle,
      lease,
      leaseContext,
      leaseController,
      leaseExecutions,
      watermark,
      realtimeEffects,
      webhookDelivery,
      integrationSync,
      publicOrderExpiry,
      paymentCharges,
      refundIntents,
      moduleRef,
    };
  }

  /*
   * PK-30: a caixa de entrada da Point Mini. O job e o UNICO escritor da caixa
   * (especificacao-v2 secao 4.5): um defeito no despacho deixa a caixa vazia
   * em producao sem nenhum outro teste reprovar.
   */
  describe('card-machine-inbox.sync (caixa de entrada da Mini)', () => {
    const escopo = { tenantId: 'tenant-mini', branchId: 'filial-mini' };
    const naTela = (): BackgroundJobData => ({
      schemaVersion: 2,
      source: 'on-demand',
      scheduledAt: scheduledAt.toISOString(),
      scope: escopo,
    });

    function caixaDaMini() {
      const contextos: unknown[] = [];
      const service = {
        syncInbox: jest.fn(
          async (
            _scope: unknown,
            _now: Date,
            aviso?: (
              scope: { tenantId: string; branchId: string },
              hint: { count: number; revision: string },
            ) => Promise<void>,
          ) => {
            contextos.push(new TenantContextService().current()?.scope);
            await aviso?.(escopo, { count: 2, revision: 'rev-1' });
            return { ran: true, errorCode: null, created: 2 };
          },
        ),
        expireInbox: jest.fn<Promise<{ expired: number }>, [Date]>(() =>
          Promise.resolve({ expired: 3 }),
        ),
      };
      return { service, contextos };
    }

    it.each(['development', 'test'])(
      'em %s, a passada posta pela tela sincroniza a filial sob o tenant dela e avisa as salas da filial pelo Redis',
      async (nodeEnv) => {
        const { service, contextos } = caixaDaMini();
        const { processor, realtimeEffects, lease, moduleRef } = build(
          true,
          { NODE_ENV: nodeEnv },
          { cardMachinePayments: service },
        );

        await expect(
          processor.process(
            job(
              BackgroundJobName.CardMachineInboxSync,
              scheduledAt.getTime(),
              {},
              naTela(),
            ) as never,
          ),
        ).resolves.toEqual({
          executed: true,
          detail: { ran: true, errorCode: null, created: 2 },
        });

        expect(moduleRef.get).toHaveBeenCalled();
        expect(service.syncInbox).toHaveBeenCalledTimes(1);
        expect(service.syncInbox.mock.calls[0][0]).toEqual(escopo);
        expect(service.expireInbox).not.toHaveBeenCalled();
        // Sob o tenant da filial, nunca o SystemScope do job.
        const [contexto] = contextos as Array<Record<string, unknown>>;
        expect(contextos).toHaveLength(1);
        expect({
          kind: contexto.kind,
          tenantId: contexto.tenantId,
          branchId: contexto.branchId,
          source: contexto.source,
        }).toEqual({
          kind: 'tenant',
          tenantId: 'tenant-mini',
          branchId: 'filial-mini',
          source: 'internal',
        });
        // Sem lease por nome: o CAS no cursor e a barreira por filial.
        expect(lease.runExclusive).not.toHaveBeenCalled();
        expect(
          realtimeEffects.publishIntegrationInvalidation,
        ).toHaveBeenCalledTimes(1);
        const [publicado] = realtimeEffects.publishIntegrationInvalidation.mock
          .calls[0] as unknown as [Record<string, unknown>];
        expect({
          tenantId: publicado.tenantId,
          branchId: publicado.branchId,
          eventType: publicado.eventType,
          payload: publicado.payload,
        }).toEqual({
          tenantId: 'tenant-mini',
          branchId: 'filial-mini',
          eventType: 'payment.card_machine.inbox_updated',
          payload: { count: 2, revision: 'rev-1' },
        });
      },
    );

    it.each([
      ['production', 'production'],
      ['NODE_ENV ausente', undefined],
      ['NODE_ENV vazio', ''],
      ['NODE_ENV invalido', 'staging'],
    ])(
      'em %s, recusa a sincronizacao sob demanda mesmo com a flag ligada antes de resolver o servico',
      async (_label, nodeEnv) => {
        const { service, contextos } = caixaDaMini();
        const { processor, moduleRef, lease, realtimeEffects } = build(
          true,
          { NODE_ENV: nodeEnv, CARD_MACHINE_INBOX_SYNC_ENABLED: 'true' },
          { cardMachinePayments: service },
        );

        await expect(
          processor.process(
            job(
              BackgroundJobName.CardMachineInboxSync,
              scheduledAt.getTime(),
              {},
              naTela(),
            ) as never,
          ),
        ).resolves.toEqual({ executed: false, reason: 'disabled' });

        expect(moduleRef.get).not.toHaveBeenCalled();
        expect(service.syncInbox).not.toHaveBeenCalled();
        expect(service.expireInbox).not.toHaveBeenCalled();
        expect(contextos).toEqual([]);
        expect(lease.runExclusive).not.toHaveBeenCalled();
        expect(
          realtimeEffects.publishIntegrationInvalidation,
        ).not.toHaveBeenCalled();
      },
    );

    it('com o Redis fora, a passada roda e o aviso fica em silencio (a tela rele pela cadencia)', async () => {
      const { service } = caixaDaMini();
      const { processor, realtimeEffects } = build(
        true,
        {},
        { cardMachinePayments: service },
      );
      realtimeEffects.isReady.mockReturnValue(false);

      await expect(
        processor.process(
          job(
            BackgroundJobName.CardMachineInboxSync,
            scheduledAt.getTime(),
            {},
            naTela(),
          ) as never,
        ),
      ).resolves.toMatchObject({ executed: true });
      expect(service.syncInbox).toHaveBeenCalledTimes(1);
      expect(
        realtimeEffects.publishIntegrationInvalidation,
      ).not.toHaveBeenCalled();
    });

    it('em production, o tique agendado (sem filial) so vence o que passou das 12 h, sem ler o Mercado Pago', async () => {
      const { service } = caixaDaMini();
      const { processor, moduleRef } = build(
        true,
        { NODE_ENV: 'production' },
        { cardMachinePayments: service },
      );

      await expect(
        processor.process(
          job(
            BackgroundJobName.CardMachineInboxSync,
            scheduledAt.getTime() + 42_000,
            { repeatJobKey: 'card-machine-inbox-sync-v1' },
            {
              schemaVersion: 2,
              source: 'job-scheduler',
              schedulerId: 'card-machine-inbox-sync-v1',
            },
            `repeat:card-machine-inbox-sync-v1:${scheduledAt.getTime()}`,
          ) as never,
        ),
      ).resolves.toEqual({ executed: true, detail: { expired: 3 } });

      expect(service.expireInbox).toHaveBeenCalledTimes(1);
      expect(moduleRef.get).toHaveBeenCalledTimes(1);
      expect(service.expireInbox.mock.calls[0][0]).toEqual(scheduledAt);
      expect(service.syncInbox).not.toHaveBeenCalled();
    });

    it('sem o servico da caixa no modulo, o job falha com nome (e o proximo tique tenta de novo)', async () => {
      const { processor } = build();

      await expect(
        processor.process(
          job(
            BackgroundJobName.CardMachineInboxSync,
            scheduledAt.getTime(),
            {},
            naTela(),
          ) as never,
        ),
      ).rejects.toThrow('Card machine inbox worker is unavailable');
    });

    it('desligada por CARD_MACHINE_INBOX_SYNC_ENABLED=false, nao toca a caixa', async () => {
      const { service } = caixaDaMini();
      const { processor } = build(
        true,
        { CARD_MACHINE_INBOX_SYNC_ENABLED: 'false' },
        { cardMachinePayments: service },
      );

      await expect(
        processor.process(
          job(
            BackgroundJobName.CardMachineInboxSync,
            scheduledAt.getTime(),
            {},
            naTela(),
          ) as never,
        ),
      ).resolves.toEqual({ executed: false, reason: 'disabled' });
      expect(service.syncInbox).not.toHaveBeenCalled();
      expect(service.expireInbox).not.toHaveBeenCalled();
    });
  });

  /*
   * NOTA FISCAL F3: a emissao. O efeito do `bill.closed` poe a CONTA no job
   * (envelope sob demanda com `billId`); o tique agendado e a rede da frota.
   * Um defeito no despacho deixa toda conta fechada sem nota, sem nenhum outro
   * teste reprovar.
   */
  describe('fiscal.issue (emissao da NFC-e)', () => {
    const escopo = { tenantId: 'tenant-nota', branchId: 'filial-nota' };
    const daConta = (): BackgroundJobData => ({
      schemaVersion: 2,
      source: 'on-demand',
      scheduledAt: scheduledAt.toISOString(),
      scope: escopo,
      billId: 'conta-1',
    });

    function emissao() {
      const contextos: unknown[] = [];
      const service = {
        issueBill: jest.fn(() => {
          contextos.push(new TenantContextService().current()?.scope);
          return Promise.resolve({ outcome: 'AUTHORIZED', documentId: 'n-1' });
        }),
        sweep: jest.fn(() =>
          Promise.resolve({
            ceiling: 'CLOSED',
            branches: 0,
            bills: 0,
            xml: 0,
            outcomes: {},
          }),
        ),
      };
      return { service, contextos };
    }

    it('a conta posta pelo bill.closed e emitida sob o tenant da filial, com o gatilho do fechamento', async () => {
      const { service, contextos } = emissao();
      const { processor, lease } = build(true, {}, { fiscalEmission: service });

      await expect(
        processor.process(
          job(
            BackgroundJobName.FiscalIssue,
            scheduledAt.getTime(),
            {},
            daConta(),
          ) as never,
        ),
      ).resolves.toEqual({
        executed: true,
        detail: { outcome: 'AUTHORIZED', documentId: 'n-1' },
      });
      expect(service.issueBill).toHaveBeenCalledWith(escopo, 'conta-1', {
        trigger: 'BILL_CLOSED',
      });
      expect(service.sweep).not.toHaveBeenCalled();
      const [contexto] = contextos as Array<Record<string, unknown>>;
      expect({
        kind: contexto.kind,
        tenantId: contexto.tenantId,
        branchId: contexto.branchId,
      }).toEqual({
        kind: 'tenant',
        tenantId: 'tenant-nota',
        branchId: 'filial-nota',
      });
      // Sem lease por nome: quem segura a conta e o banco (CAS da tentativa).
      expect(lease.runExclusive).not.toHaveBeenCalled();
    });

    const tiqueAgendado = () =>
      job(
        BackgroundJobName.FiscalIssue,
        scheduledAt.getTime(),
        { repeatJobKey: 'fiscal-issue-v1' },
        {
          schemaVersion: 2,
          source: 'job-scheduler',
          schedulerId: 'fiscal-issue-v1',
        },
        `repeat:fiscal-issue-v1:${scheduledAt.getTime()}`,
      ) as never;

    it('o tique agendado (sem conta) roda a passada da frota sob a lease por nome, com o sinal da lease', async () => {
      const { service } = emissao();
      const { processor, lease, leaseExecutions } = build(
        true,
        {},
        { fiscalEmission: service },
      );

      await expect(processor.process(tiqueAgendado())).resolves.toEqual({
        executed: true,
        detail: {
          ceiling: 'CLOSED',
          branches: 0,
          bills: 0,
          xml: 0,
          outcomes: {},
        },
      });
      expect(service.sweep).toHaveBeenCalledTimes(1);
      expect(service.issueBill).not.toHaveBeenCalled();
      // A passada so roda com a lease `fiscal.issue` na mao, e para com ela.
      expect(lease.runExclusive).toHaveBeenCalledTimes(1);
      expect(lease.runExclusive.mock.calls[0][0]).toBe('fiscal.issue');
      expect(service.sweep).toHaveBeenCalledWith({
        signal: leaseExecutions[0].signal,
      });
    });

    it('a passada que ainda roda segura a lease: o tique sobreposto volta sem passada e nao ocupa a lane', async () => {
      const { service } = emissao();
      const { processor, lease } = build(
        false,
        {},
        { fiscalEmission: service },
      );

      await expect(processor.process(tiqueAgendado())).resolves.toEqual({
        executed: false,
        reason: 'lease-held',
      });
      expect(lease.runExclusive).toHaveBeenCalledTimes(1);
      expect(service.sweep).not.toHaveBeenCalled();
      expect(service.issueBill).not.toHaveBeenCalled();
    });

    it('sem a emissao no modulo, o job falha com nome (a passada seguinte tenta de novo)', async () => {
      const { processor } = build();

      await expect(
        processor.process(
          job(
            BackgroundJobName.FiscalIssue,
            scheduledAt.getTime(),
            {},
            daConta(),
          ) as never,
        ),
      ).rejects.toThrow('Fiscal issue worker is unavailable');
    });

    it('desligado por FISCAL_ISSUE_ENABLED=false, nao toca a nota', async () => {
      const { service } = emissao();
      const { processor } = build(
        true,
        { FISCAL_ISSUE_ENABLED: 'false' },
        { fiscalEmission: service },
      );

      await expect(
        processor.process(
          job(
            BackgroundJobName.FiscalIssue,
            scheduledAt.getTime(),
            {},
            daConta(),
          ) as never,
        ),
      ).resolves.toEqual({ executed: false, reason: 'disabled' });
      expect(service.issueBill).not.toHaveBeenCalled();
      expect(service.sweep).not.toHaveBeenCalled();
    });
  });

  /*
   * CACE-09 (02/09/2026): log de execucao de job saia sem `requestId` e sem
   * `traceId`, porque o unico lugar que populava o AsyncLocalStorage era o
   * interceptor HTTP — e worker nao passa por interceptor. Ligar a falha do
   * job ao pedido que a causou dependia de casar timestamp a olho entre dois
   * servicos Railway diferentes.
   */
  it('abre uma correlacao por execucao e o logger do processo a enxerga', async () => {
    const services = build();
    const linhas: string[] = [];
    const logger = new SafeStructuredLogger({
      environment: { APP_GIT_SHA: 'e'.repeat(40) },
      write: (linha) => linhas.push(linha),
    });
    services.projections.tick.mockImplementation(() => {
      logger.log({ event: 'projection.tick', job: 'projection.catch-up' });
      return Promise.resolve({
        projections: 1,
        applied: 1,
        failures: [],
        skipped: false,
      });
    });

    await services.processor.process(job(BackgroundJobName.ProjectionCatchUp));

    const registro = JSON.parse(linhas[0] ?? '{}') as Record<string, unknown>;
    expect(registro.event).toBe('projection.tick');
    expect(registro.requestId).toEqual(expect.any(String));
    expect(registro.traceId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('nao reaproveita a mesma correlacao entre duas execucoes do mesmo job', async () => {
    // Duas passadas do mesmo job repetido sao dois incidentes possiveis. Um
    // traceId compartilhado (por exemplo gravado no envelope do scheduler)
    // colaria milhares de execucoes num rastro so — pior que rastro nenhum,
    // porque pareceria correlacao.
    const services = build();
    const vistos: Array<string | undefined> = [];
    services.projections.tick.mockImplementation(() => {
      vistos.push(currentRequestCorrelation()?.requestId);
      return Promise.resolve({
        projections: 1,
        applied: 1,
        failures: [],
        skipped: false,
      });
    });

    await services.processor.process(job(BackgroundJobName.ProjectionCatchUp));
    await services.processor.process(job(BackgroundJobName.ProjectionCatchUp));

    expect(vistos).toHaveLength(2);
    expect(vistos[0]).toEqual(expect.any(String));
    expect(vistos[1]).not.toBe(vistos[0]);
  });

  it('propaga falhas de projecao para retries', async () => {
    const services = build();

    await expect(
      services.processor.process(
        job(BackgroundJobName.ProjectionCatchUp) as never,
      ),
    ).resolves.toEqual({
      executed: true,
      detail: { projections: 4, applied: 7 },
    });
    expect(services.projections.tick).toHaveBeenCalledWith({
      throwOnFailure: true,
      execution: services.leaseExecutions[0],
    });
  });

  it('executa scan idempotente de deadlines', async () => {
    const { processor, deadlines } = build();

    await expect(
      processor.process(job(BackgroundJobName.DeadlineScan) as never),
    ).resolves.toEqual({
      executed: true,
      detail: { scanned: 2, breached: 1 },
    });
    expect(deadlines.scanBreaches).toHaveBeenCalledTimes(1);
    expect(deadlines.scanBreaches).toHaveBeenCalledWith(
      expect.any(Date),
      200,
      expect.objectContaining({
        leaseName: BackgroundJobName.DeadlineScan,
        fence: 1n,
      }),
    );
  });

  it('processa entregas webhook somente pela lane outbound', async () => {
    const { processor, webhookDelivery } = build(true, {
      WEBHOOKS_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    });

    await expect(
      processor.process(job(BackgroundJobName.WebhookDelivery) as never),
    ).resolves.toEqual({
      executed: true,
      detail: { claimed: 3, delivered: 2, failed: 1 },
    });
    expect(webhookDelivery.processDue).toHaveBeenCalledTimes(1);
  });

  it('consome runs de integracao PENDING pela lane outbound', async () => {
    const { processor, integrationSync } = build(true, {
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
      INTEGRATION_SYNC_BATCH_SIZE: '7',
    });

    await expect(
      processor.process(job(BackgroundJobName.IntegrationSync) as never),
    ).resolves.toEqual({
      executed: true,
      detail: { enqueued: 1, processed: 2 },
    });
    expect(integrationSync.processPending).toHaveBeenCalledWith(7);
    // ENFILEIRA antes de consumir. Invertido, o pedido que acabou de chegar no
    // parceiro so seria buscado no ciclo seguinte — e no iFood o polling
    // periodico e o que mantem a loja online.
    expect(
      integrationSync.enqueueDueConnections.mock.invocationCallOrder[0],
    ).toBeLessThan(integrationSync.processPending.mock.invocationCallOrder[0]);
  });

  it('executes management queue independently of Orders, without enabling webhooks', async () => {
    const { processor, integrationSync, webhookDelivery } = build(true, {
      NODE_ENV: 'production',
      IFOOD_MANAGEMENT_ENABLED: 'true',
      IFOOD_ORDERS_ENABLED: 'false',
      INTEGRATION_WRITES_ENABLED: 'false',
      INTEGRATION_SYNC_ENABLED: 'true',
      WEBHOOKS_ENABLED: 'true',
    });
    await expect(
      processor.process(job(BackgroundJobName.IntegrationSync) as never),
    ).resolves.toMatchObject({ executed: true });
    expect(integrationSync.processPending).toHaveBeenCalled();
    await processor.process(job(BackgroundJobName.WebhookDelivery));
    expect(webhookDelivery.processDue).not.toHaveBeenCalled();
  });

  /**
   * Execucao ja pendente precisa rodar mesmo que a varredura de conexoes
   * tropece: sao duas responsabilidades, e acoplar as duas faria uma conexao
   * problematica travar a sincronizacao de todas as outras.
   */
  it('consome a fila mesmo quando o enfileiramento falha', async () => {
    const { processor, integrationSync } = build(true, {
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
      INTEGRATION_SYNC_BATCH_SIZE: '7',
    });
    integrationSync.enqueueDueConnections.mockRejectedValue(
      new Error('provedor fora'),
    );

    await expect(
      processor.process(job(BackgroundJobName.IntegrationSync) as never),
    ).resolves.toEqual({
      executed: true,
      detail: { enqueued: 0, processed: 2 },
    });
    expect(integrationSync.processPending).toHaveBeenCalledWith(7);
  });

  it('a segunda chance do link roda em QUEUE na ordem reconsultar -> liberar -> expirar', async () => {
    /*
     * A ORDEM E A REGRA: reconsultar transforma PENDING em PAID (cartao E
     * Pix), liberar transforma PAID em pedido na fila, expirar so alcanca o
     * que sobrou. E este dispatch e o UNICO caminho de producao — o monitor
     * inline que fazia a parte do Pix exige `legacyTimers`, que e falso em
     * producao. O TenantContextService aqui e o real, entao o subject
     * `public-order.expire` passa pelo allowlist de verdade.
     */
    const { processor, publicOrderExpiry, leaseExecutions } = build();

    await expect(
      processor.process(job(BackgroundJobName.PublicOrderExpire) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        branches: 1,
        expired: 3,
        failed: 0,
        chargesReconciled: 2,
        chargeReconcileFailed: 1,
        released: 1,
        releaseRedelivered: 0,
        releaseFailed: 0,
      },
    });
    expect(
      publicOrderExpiry.reconcileStuckPublicOrderCharges,
    ).toHaveBeenCalledWith(scheduledAt, leaseExecutions[0]);
    expect(publicOrderExpiry.releaseStrandedPaid).toHaveBeenCalledWith(
      scheduledAt,
      leaseExecutions[0],
    );
    expect(publicOrderExpiry.expireDue).toHaveBeenCalledWith(
      scheduledAt,
      leaseExecutions[0],
    );
    const ordem = [
      publicOrderExpiry.reconcileStuckPublicOrderCharges.mock
        .invocationCallOrder[0],
      publicOrderExpiry.releaseStrandedPaid.mock.invocationCallOrder[0],
      publicOrderExpiry.expireDue.mock.invocationCallOrder[0],
    ];
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
  });

  it('payment.reconcile varre stuck-charges e executa estornos — em QUEUE, nao inline', async () => {
    /*
     * O CONSUMIDOR QUE FALTAVA. As duas rotinas moravam so no tick do
     * PixChargeReconcilerMonitor, que nunca dispara em producao
     * (`legacyTimers`). Este teste e a prova de familia: o job de fila
     * despacha as DUAS, na ordem do monitor (varrer antes de estornar),
     * com o instante logico do slot — e com o TenantContextService REAL,
     * entao o subject `payment.reconcile` passa pelo allowlist de SystemScope
     * de verdade (um nome fora do BACKGROUND_SYSTEM_SCOPE_SUBJECTS derrubaria
     * este caso).
     */
    const { processor, paymentCharges, refundIntents, lease } = build();

    await expect(
      processor.process(job(BackgroundJobName.PaymentReconcile) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        scanned: 4,
        settled: 2,
        stillPending: 1,
        expired: 1,
        requiresManual: 0,
        prepaidAwaitingReview: 0,
        sweepFailed: 0,
        refundsClaimed: 2,
        refundsSucceeded: 1,
        refundsRetried: 1,
        refundsDeadLettered: 0,
      },
    });
    expect(paymentCharges.reconcileStuckCharges).toHaveBeenCalledWith({
      scope: 'SYSTEM_SWEEP',
      now: scheduledAt,
    });
    expect(refundIntents.processDue).toHaveBeenCalledWith(50);
    expect(
      paymentCharges.reconcileStuckCharges.mock.invocationCallOrder[0],
    ).toBeLessThan(refundIntents.processDue.mock.invocationCallOrder[0]);
    expect(lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.PaymentReconcile,
      expect.any(Function),
    );
  });

  it('PAYMENT_RECONCILE_ENABLED=false desliga o job sem tocar em dinheiro', async () => {
    const { processor, paymentCharges, refundIntents, lease } = build(true, {
      PAYMENT_RECONCILE_ENABLED: 'false',
    });

    await expect(
      processor.process(job(BackgroundJobName.PaymentReconcile) as never),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(paymentCharges.reconcileStuckCharges).not.toHaveBeenCalled();
    expect(refundIntents.processDue).not.toHaveBeenCalled();
    expect(lease.runExclusive).not.toHaveBeenCalled();
  });

  it('worker sem os servicos de pagamento falha ALTO em vez de fingir que rodou', async () => {
    /*
     * `executed: true` com detail vazio seria um verde sem conteudo: o job
     * some do radar e os intents acumulam de novo — que e exatamente o estado
     * que este job existe para impedir. Falhar manda o job para retry/DLQ,
     * onde alguem ve.
     */
    const { processor } = build(true, {}, { withPaymentServices: false });

    await expect(
      processor.process(job(BackgroundJobName.PaymentReconcile) as never),
    ).rejects.toThrow('Payment reconcile worker is unavailable');
  });

  it('captura carga operacional no worker sob lease distribuido', async () => {
    const { processor, loadMonitor, lease, leaseExecutions } = build();

    await expect(
      processor.process(job(BackgroundJobName.OperationalLoadCapture) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        branches: 2,
        captured: 1,
        deduplicated: 1,
        superseded: 0,
        failed: 0,
      },
    });
    expect(loadMonitor.tick).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
      execution: leaseExecutions[0],
    });
    expect(lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.OperationalLoadCapture,
      expect.any(Function),
    );
  });

  it('usa o slot logico do Job Scheduler em vez do horario de criacao', async () => {
    const { processor, loadMonitor, leaseExecutions } = build();
    const createdAt = scheduledAt.getTime() + 42_000;

    await processor.process(
      job(
        BackgroundJobName.OperationalLoadCapture,
        createdAt,
        {
          repeatJobKey: 'operational-load-capture-v1',
        },
        {
          schemaVersion: 2,
          source: 'job-scheduler',
          schedulerId: 'operational-load-capture-v1',
        },
        `repeat:operational-load-capture-v1:${scheduledAt.getTime()}`,
      ),
    );

    expect(loadMonitor.tick).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
      execution: leaseExecutions[0],
    });
  });

  it('varre alertas operacionais no worker sob lease distribuido', async () => {
    const { processor, alertsEngine, lease, leaseExecutions, realtimeEffects } =
      build();

    await expect(
      processor.process(job(BackgroundJobName.OperationalAlertsScan) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        branches: 2,
        checked: 2,
        disabled: 0,
        superseded: 0,
        failed: 0,
        skipped: false,
      },
    });
    expect(alertsEngine.runAllChecks).toHaveBeenCalledWith({
      throwOnFailure: true,
      now: scheduledAt,
      execution: leaseExecutions[0],
    });
    expect(lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.OperationalAlertsScan,
      expect.any(Function),
    );
    expect(
      realtimeEffects.publishOperationalAlertsInvalidated,
    ).toHaveBeenCalledWith(
      scheduledAt,
      expect.stringMatching(/^[a-f0-9]{24}$/),
    );
  });

  it('atualiza padroes pelo slot canonico e confirma o watermark', async () => {
    const { processor, patternCycle, watermark, leaseExecutions } = build();

    await expect(
      processor.process(job(BackgroundJobName.SinapsePatternRefresh) as never),
    ).resolves.toMatchObject({
      executed: true,
      detail: { completedStages: 12, failedStages: 0 },
    });
    expect(patternCycle.tick).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
      execution: leaseExecutions[0],
    });
    expect(watermark.claim).toHaveBeenCalledWith(
      BackgroundJobName.SinapsePatternRefresh,
      scheduledAt,
    );
    expect(watermark.complete).toHaveBeenCalledWith(
      BackgroundJobName.SinapsePatternRefresh,
      scheduledAt,
    );
  });

  it('descarta jobs Sinapse residuais no beta de producao', async () => {
    // A parede de IA (AI-01/AI-02) NAO foi liberada: `autonomous` com provider
    // de rede continua resolvendo `off`, e o job cai como `disabled`.
    const services = build(true, {
      NODE_ENV: 'production',
      AI_MODE: 'autonomous',
      AI_PROVIDER: 'openai',
    });

    await expect(
      services.processor.process(
        job(BackgroundJobName.SinapsePatternRefresh) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(services.patternCycle.tick).not.toHaveBeenCalled();
  });

  it('em producao os jobs de integracao ficam bloqueados mesmo com opt-in cru', async () => {
    const ligado = build(true, {
      NODE_ENV: 'production',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
      WEBHOOKS_ENABLED: 'true',
    });

    await expect(
      ligado.processor.process(job(BackgroundJobName.IntegrationSync) as never),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(ligado.integrationSync.processPending).not.toHaveBeenCalled();

    const desligado = build(true, {
      NODE_ENV: 'production',
      INTEGRATION_WRITES_ENABLED: 'false',
      INTEGRATION_SYNC_ENABLED: 'true',
      WEBHOOKS_ENABLED: 'true',
    });

    await expect(
      desligado.processor.process(
        job(BackgroundJobName.IntegrationSync) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    await expect(
      desligado.processor.process(
        job(BackgroundJobName.WebhookDelivery) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(desligado.integrationSync.processPending).not.toHaveBeenCalled();
    expect(desligado.webhookDelivery.processDue).not.toHaveBeenCalled();
  });

  it('avalia outcomes sem depender do autopilot ou da autonomia', async () => {
    const { processor, outcomeEvaluation, leaseExecutions } = build();

    await expect(
      processor.process(job(BackgroundJobName.SinapseOutcomeEvaluate) as never),
    ).resolves.toMatchObject({
      executed: true,
      detail: {
        finalized: 2,
        expiredRecommendations: 4,
        recoveredExecutions: 1,
      },
    });
    expect(outcomeEvaluation.run).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
      execution: leaseExecutions[0],
    });
  });

  it('consolida memoria em batch estrito pelo slot canonico', async () => {
    const services = build(true, {
      CONSOLIDATION_MONITOR_ENABLED: 'true',
    });

    await expect(
      services.processor.process(
        job(BackgroundJobName.SinapseConsolidationRun) as never,
      ),
    ).resolves.toMatchObject({
      executed: true,
      detail: { appliedBranches: 2, prunedMemories: 1 },
    });
    expect(services.consolidationCycle.tick).toHaveBeenCalledWith(scheduledAt, {
      throwOnFailure: true,
      execution: services.leaseExecutions[0],
    });
  });

  it('nao repete um slot Sinapse ja concluido ou superado', async () => {
    const services = build();
    services.watermark.claim.mockResolvedValueOnce(false);

    await expect(
      services.processor.process(
        job(BackgroundJobName.SinapsePatternRefresh) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'superseded' });
    expect(services.patternCycle.tick).not.toHaveBeenCalled();
    expect(services.watermark.complete).not.toHaveBeenCalled();
  });

  it('nao confirma watermark quando a lease aborta durante o handler', async () => {
    const services = build();
    services.patternCycle.tick.mockImplementationOnce(() => {
      services.leaseController.abort(new BackgroundJobLeaseLostError());
      return Promise.resolve({
        branches: 1,
        completedBranches: 1,
        failedBranches: 0,
        completedStages: 6,
        failedStages: 0,
      });
    });

    await expect(
      services.processor.process(
        job(BackgroundJobName.SinapsePatternRefresh) as never,
      ),
    ).rejects.toBeInstanceOf(BackgroundJobLeaseLostError);
    expect(services.watermark.complete).not.toHaveBeenCalled();
  });

  it('preserva o sucesso diario da redacao, coalesce o mesmo slot e executa o proximo', async () => {
    const context = new TenantContextService();
    const reviews = {
      redactExpiredComments: jest.fn(() => {
        expect(context.current()?.scope).toMatchObject({
          kind: 'system',
          name: 'background-job-execution',
          subject: BackgroundJobName.StoreOrderReviewRedact,
        });
        return Promise.resolve({ branches: 1, redacted: 1, failed: 0 });
      }),
    };
    const services = build(true, {}, { storeOrderReviews: reviews });
    const today = scheduledAt.getTime();
    let completed = 0;
    services.watermark.claim.mockImplementation((_name: string, at: Date) =>
      Promise.resolve(at.getTime() > completed),
    );
    services.watermark.complete.mockImplementation(
      (_name: string, at: Date) => {
        completed = at.getTime();
        return Promise.resolve();
      },
    );
    const dailyJob = (at: number) =>
      job(
        BackgroundJobName.StoreOrderReviewRedact,
        at - 86_400_000,
        { repeatJobKey: 'store-order-review-redact-v1' },
        {
          schemaVersion: 2,
          source: 'job-scheduler',
          schedulerId: 'store-order-review-redact-v1',
        },
        `repeat:store-order-review-redact-v1:${at}`,
      );

    await expect(
      services.processor.process(dailyJob(today)),
    ).resolves.toMatchObject({
      executed: true,
    });
    await expect(services.processor.process(dailyJob(today))).resolves.toEqual({
      executed: false,
      reason: 'superseded',
    });
    await expect(
      services.processor.process(dailyJob(today + 86_400_000)),
    ).resolves.toMatchObject({ executed: true });
    expect(reviews.redactExpiredComments.mock.calls).toHaveLength(2);
    expect(services.watermark.complete).toHaveBeenNthCalledWith(
      1,
      BackgroundJobName.StoreOrderReviewRedact,
      new Date(today),
    );
    expect(services.watermark.complete).toHaveBeenNthCalledWith(
      2,
      BackgroundJobName.StoreOrderReviewRedact,
      new Date(today + 86_400_000),
    );
    expect(context.current()).toBeUndefined();
  });

  it.each(['throw', 'partial', 'lease-abort'])(
    'nao confirma redacao diaria com falha %s',
    async (failure) => {
      const reviews = {
        redactExpiredComments: jest.fn(() =>
          Promise.resolve({
            branches: 1,
            redacted: 0,
            failed: failure === 'partial' ? 1 : 0,
          }),
        ),
      };
      const services = build(true, {}, { storeOrderReviews: reviews });
      if (failure === 'throw') {
        reviews.redactExpiredComments.mockRejectedValueOnce(
          new Error('redaction failed'),
        );
      } else if (failure === 'lease-abort') {
        reviews.redactExpiredComments.mockImplementationOnce(() => {
          services.leaseController.abort(new BackgroundJobLeaseLostError());
          return Promise.resolve({ branches: 1, redacted: 0, failed: 0 });
        });
      }

      await expect(
        services.processor.process(
          job(BackgroundJobName.StoreOrderReviewRedact),
        ),
      ).rejects.toThrow();
      expect(services.watermark.claim).toHaveBeenCalledWith(
        BackgroundJobName.StoreOrderReviewRedact,
        scheduledAt,
      );
      expect(services.watermark.complete).not.toHaveBeenCalled();
    },
  );

  it('nao avanca o watermark diario com timestamp de criacao sem slot comprovado', async () => {
    const reviews = {
      redactExpiredComments: jest.fn(),
    };
    const services = build(true, {}, { storeOrderReviews: reviews });
    await expect(
      services.processor.process(
        job(
          BackgroundJobName.StoreOrderReviewRedact,
          scheduledAt.getTime(),
          {},
          { schemaVersion: 1, source: 'scheduler' },
        ),
      ),
    ).rejects.toThrow();
    expect(services.watermark.claim).not.toHaveBeenCalled();
    expect(reviews.redactExpiredComments).not.toHaveBeenCalled();
  });

  it('coalesce sobreposicao sem executar o handler', async () => {
    const { processor, projections } = build(false);

    await expect(
      processor.process(job(BackgroundJobName.ProjectionCatchUp) as never),
    ).resolves.toEqual({ executed: false, reason: 'lease-held' });
    expect(projections.tick).not.toHaveBeenCalled();
  });

  it('mantem jobs novos coalescidos sem ocupar uma lane aguardando lease', async () => {
    const services = build(false);

    await expect(
      services.processor.process(
        job(BackgroundJobName.SinapsePatternRefresh) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'lease-held' });
    expect(services.lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.SinapsePatternRefresh,
      expect.any(Function),
    );
  });

  it('aguarda a lease ao retomar o mesmo job stalled e falha para retry no timeout', async () => {
    const services = build(false);
    const stalled = {
      ...job(BackgroundJobName.SinapsePatternRefresh),
      attemptsStarted: 2,
    };

    await expect(
      services.processor.process(stalled as never),
    ).rejects.toBeInstanceOf(BackgroundJobLeaseUnavailableError);
    expect(services.lease.runExclusive).toHaveBeenCalledWith(
      BackgroundJobName.SinapsePatternRefresh,
      expect.any(Function),
      { waitForAvailability: true },
    );
    expect(services.patternCycle.tick).not.toHaveBeenCalled();
  });

  it('revalida o kill switch depois de aguardar uma lease fantasma', async () => {
    const values = { PATTERN_MONITOR_ENABLED: 'true' };
    const services = build(true, values);
    services.lease.runExclusive.mockImplementationOnce(
      async (
        _name: string,
        operation: (
          context: BackgroundJobLeaseExecutionContext,
        ) => Promise<unknown>,
      ) => {
        values.PATTERN_MONITOR_ENABLED = 'false';
        return {
          acquired: true,
          value: await operation(services.leaseContext),
        };
      },
    );

    await expect(
      services.processor.process({
        ...job(BackgroundJobName.SinapsePatternRefresh),
        attemptsStarted: 2,
      } as never),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(services.patternCycle.tick).not.toHaveBeenCalled();
    expect(services.watermark.claim).not.toHaveBeenCalled();
  });

  it('revalida kill switch antes de executar job ja enfileirado', async () => {
    const { processor, loadMonitor, lease } = build(true, {
      LOAD_MONITOR_ENABLED: 'false',
    });

    await expect(
      processor.process(job(BackgroundJobName.OperationalLoadCapture) as never),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(loadMonitor.tick).not.toHaveBeenCalled();
    expect(lease.runExclusive).not.toHaveBeenCalled();

    const alerts = build(true, { ALERTS_ENGINE_ENABLED: 'false' });
    await expect(
      alerts.processor.process(
        job(BackgroundJobName.OperationalAlertsScan) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(alerts.alertsEngine.runAllChecks).not.toHaveBeenCalled();
    expect(alerts.lease.runExclusive).not.toHaveBeenCalled();

    const pattern = build(true, { PATTERN_MONITOR_ENABLED: 'false' });
    await expect(
      pattern.processor.process(
        job(BackgroundJobName.SinapsePatternRefresh) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(pattern.patternCycle.tick).not.toHaveBeenCalled();

    const outcome = build(true, { OUTCOME_MONITOR_ENABLED: 'false' });
    await expect(
      outcome.processor.process(
        job(BackgroundJobName.SinapseOutcomeEvaluate) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(outcome.outcomeEvaluation.run).not.toHaveBeenCalled();

    const consolidation = build(true, {
      CONSOLIDATION_MONITOR_ENABLED: 'false',
    });
    await expect(
      consolidation.processor.process(
        job(BackgroundJobName.SinapseConsolidationRun) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(consolidation.consolidationCycle.tick).not.toHaveBeenCalled();
    expect(consolidation.lease.runExclusive).not.toHaveBeenCalled();
    expect(consolidation.watermark.claim).not.toHaveBeenCalled();

    const initiative = build(true, {
      INITIATIVE_MONITOR_ENABLED: 'true',
      INITIATIVE_ROLLOUT_ENABLED: 'true',
    });
    await expect(
      initiative.processor.process(
        job(BackgroundJobName.SinapseInitiativeScan) as never,
      ),
    ).resolves.toEqual({ executed: false, reason: 'disabled' });
    expect(initiative.lease.runExclusive).not.toHaveBeenCalled();
    expect(initiative.watermark.claim).not.toHaveBeenCalled();
  });

  it('executa o relay sem manter transacao durante I/O com Kafka', async () => {
    const { processor, outbox, lease } = build();

    await expect(
      processor.process(job(BackgroundJobName.OutboxRelay) as never),
    ).resolves.toEqual({
      executed: true,
      detail: {
        claimed: 3,
        published: 2,
        failed: 1,
        ownershipLost: 0,
      },
    });
    expect(outbox.flushPending).toHaveBeenCalledTimes(1);
    expect(lease.runExclusive).not.toHaveBeenCalled();
  });

  it('rejeita nomes desconhecidos', async () => {
    const { processor } = build();

    await expect(processor.process(job('unknown') as never)).rejects.toThrow(
      'Unknown background job',
    );
  });

  it('rejeita job sem timestamp estavel', async () => {
    const { processor } = build();

    await expect(
      processor.process(
        job(BackgroundJobName.OperationalLoadCapture, 0) as never,
      ),
    ).rejects.toThrow('Invalid background job schedule');
  });

  it('falha fechado quando prevMillis diverge da ID recorrente', async () => {
    const { processor, loadMonitor } = build();

    await expect(
      processor.process(
        job(
          BackgroundJobName.OperationalLoadCapture,
          scheduledAt.getTime(),
          {
            repeatJobKey: 'operational-load-capture-v1',
            prevMillis: scheduledAt.getTime() + 1,
          },
          {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId: 'operational-load-capture-v1',
          },
          `repeat:operational-load-capture-v1:${scheduledAt.getTime()}`,
        ) as never,
      ),
    ).rejects.toThrow('Invalid background job schedule');
    expect(loadMonitor.tick).not.toHaveBeenCalled();
  });

  it('rejeita scheduler v2 sem repeatJobKey mesmo com timestamp valido', async () => {
    const { processor, loadMonitor } = build();

    await expect(
      processor.process(
        job(
          BackgroundJobName.OperationalLoadCapture,
          scheduledAt.getTime(),
          {},
          {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId: 'operational-load-capture-v1',
          },
          `repeat:operational-load-capture-v1:${scheduledAt.getTime()}`,
        ) as never,
      ),
    ).rejects.toThrow('Invalid background job schedule');
    expect(loadMonitor.tick).not.toHaveBeenCalled();
  });
});
