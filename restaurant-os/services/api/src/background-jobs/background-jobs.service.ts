import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BackgroundDeadLetterResolutionOutcome,
  BackgroundDeadLetterResolutionStatus,
} from '@prisma/client';
import {
  Queue,
  Worker,
  type ConnectionOptions,
  type Job,
  type JobsOptions,
} from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import {
  resolveBackgroundJobsRuntime,
  shouldScheduleAlertsEngine,
  shouldScheduleConsolidationMonitor,
  shouldScheduleInitiativeMonitor,
  shouldScheduleLoadMonitor,
  shouldScheduleOutboxRelay,
  shouldScheduleOutcomeMonitor,
  shouldSchedulePatternMonitor,
} from '../config/runtime-flags';
import { RedisConnectionFactory } from '../config/redis-connection';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  BackgroundDeadLetterResolutionStore,
  type BackgroundDeadLetterResolutionRecord,
} from './background-dead-letter-resolution.store';
import {
  BackgroundJobProcessor,
  type BackgroundJobResult,
} from './background-job.processor';
import {
  allBackgroundSourceQueueNames,
  isBackgroundSourceQueueName,
  queueNameForDefinition,
  queueNameForJob,
  queueNameForLane,
  resolveBackgroundJobsTopology,
  resolveOwnedBackgroundJobLanes,
  type BackgroundJobsTopology,
} from './background-job-topology';
import {
  BACKGROUND_DLQ_NAME,
  BACKGROUND_JOB_DEFINITIONS,
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobLane,
  BackgroundJobName,
  DEAD_LETTER_BATCH_CONCURRENCY,
  DEAD_LETTER_BATCH_MAX_GROUPS,
  type BackgroundJobData,
  type BackgroundJobsConnectionState,
  type BackgroundJobsStatus,
  type BackgroundSourceQueueName,
  type DeadLetterBatchItemReport,
  type DeadLetterBatchJobTotals,
  type DeadLetterBatchReport,
  type DeadLetterBatchRequestBase,
  type DeadLetterJobData,
  DeadLetterDiscardCategory,
  type DiscardDeadLetterBatchRequest,
  type DiscardDeadLetterRequest,
  type RedriveBatchRequest,
  type RedriveRequest,
  isBackgroundJobSlotBased,
} from './background-jobs.types';
import {
  classifyDeadLetterEnvelope,
  deadLetterClassificationSeverity,
  mostSevereVerdict,
  DEFAULT_MAX_REPLAY_AGE_MS,
  DEFAULT_MAX_SLOT_AGE_MS,
  type DeadLetterClassifierOptions,
  type DeadLetterVerdict,
} from './dead-letter-classifier';
import {
  DEAD_LETTER_SOURCE_JOB_NAMES,
  deadLetterData,
  deadLetterDataFromFailedJob,
  deadLetterGroupJobIds,
  deadLetterIdFor,
  deadLetterJobId,
} from './dead-letter';
import { BackgroundJobsObservabilityService } from './background-jobs-observability.service';
import {
  DEAD_LETTER_SWEEP_ACTOR,
  DEAD_LETTER_SWEEP_MAX_GROUPS,
  DEAD_LETTER_SWEEP_MAX_SCAN,
  DEAD_LETTER_SWEEP_REASON,
  planDeadLetterSweep,
  type DeadLetterSummary,
  type DeadLetterSweepEnvelope,
  type DeadLetterSweepPlan,
  type DeadLetterSweepReport,
} from './dead-letter-sweep';
import { backgroundJobsRedisOps } from './redis-ops';

const FAILED_JOB_RECONCILIATION_INTERVAL_MS = 60_000;
const FAILED_JOB_RECONCILIATION_PAGE_SIZE = 100;
const FAILED_JOB_RECONCILIATION_MAX_PAGES = 5;
const FAILED_JOB_RETENTION_SECONDS = 7 * 24 * 60 * 60;
const FAILED_JOB_RETENTION_COUNT = 5_000;
/**
 * Teto do que a reconciliacao pode materializar: acima do total de falhas que
 * as filas de origem conseguem reter, a DLQ deixa de ser superficie de
 * trabalho e vira acumulo que ninguem consegue ler.
 */
const DEAD_LETTER_RECONCILIATION_CAPACITY =
  FAILED_JOB_RETENTION_COUNT * allBackgroundSourceQueueNames().length;
const REDRIVE_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const DEAD_LETTER_SCAN_PAGE_SIZE = 100;
/**
 * Orcamento da varredura da fila de falhas. O ID do job fonte e um sha256
 * truncado — unidirecional —, entao o grupo so pode ser achado varrendo. O
 * limite e de TEMPO porque um teto de paginas coincidia com a retencao de
 * falhas e derrubava justamente a fila cheia, que e quando se precisa dele.
 */
const SOURCE_FAILURE_SCAN_BUDGET_MS = 15_000;
/**
 * O LOTE paga uma varredura para todos os grupos da janela, e a campanha
 * operada roda de FORA da rede da Railway (o CLI fala com o Redis por um proxy
 * TCP). Medido em 24/08/2026 contra producao, com a lista de falhas no teto de
 * retencao (5.000 por fila): 25s em `background-outbound-v1`, 53s em
 * `background-critical-v1`, 14s em `background-analytics-v1`. Com 15s as duas
 * primeiras familias eram RECUSADAS antes de descartar um unico envelope.
 *
 * O orcamento maior nao substitui a degradacao abaixo: ele existe para que a
 * varredura normalmente TERMINE, e a degradacao para que um pico de rede nao
 * transforme uma campanha de horas em zero trabalho feito.
 */
const BATCH_SOURCE_FAILURE_SCAN_BUDGET_MS = 90_000;
/**
 * Orcamento da SELECAO do lote na DLQ. Estourar o orcamento nao e erro: a
 * requisicao devolve os grupos ja selecionados e diz que a varredura parou por
 * tempo. Falhar aqui deixaria a fila grande — exatamente o caso que o lote
 * existe para resolver — sem nenhuma saida.
 */
const DEAD_LETTER_BATCH_SELECTION_BUDGET_MS = 10_000;
const DEAD_LETTER_RESOLUTION_LOCK_TTL_MS = 120_000;
const DEAD_LETTER_RESOLUTION_LOCK_RENEW_MS = 20_000;
/**
 * Cercamento da FAXINA. A frota tem quatro processos capazes de varrer a
 * mesma fila (API + tres pistas de worker); sem o fence, os quatro pagariam a
 * varredura inteira para que o lock por grupo devolvesse `ALREADY_RESOLVED`
 * tres vezes. O TTL cobre com folga uma passada no teto de leitura.
 */
const DEAD_LETTER_SWEEP_FENCE_TTL_MS = 5 * 60_000;
/** Orcamento de tempo de UMA passada. Estourar nao e erro: a proxima segue. */
const DEAD_LETTER_SWEEP_SCAN_BUDGET_MS = 20_000;
/** Teto de envelopes classificados pelo resumo lido pela tela. */
const DEAD_LETTER_SUMMARY_MAX_SCAN = 2_000;
/** Solta o fence da faxina somente se ele ainda for desta passada. */
const SWEEP_FENCE_RELEASE_SCRIPT = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`;
const DEAD_LETTER_STATES = [
  'wait',
  'active',
  'delayed',
  'failed',
  'paused',
  'prioritized',
  'waiting-children',
] as const;
const DEAD_LETTER_AVAILABLE_STATES = [
  'waiting',
  'delayed',
  'failed',
  'paused',
  'prioritized',
  'waiting-children',
] as const;

type DeadLetterQueueJob = Job<DeadLetterJobData, void>;
type SourceQueueJob = Job<BackgroundJobData, BackgroundJobResult>;
type MainQueue = Queue<
  BackgroundJobData,
  BackgroundJobResult,
  string,
  BackgroundJobData,
  BackgroundJobResult,
  string
>;
type BackgroundWorker = Worker<BackgroundJobData, BackgroundJobResult, string>;

interface DeadLetterGroupIdentity {
  groupKey: string;
  sourceQueue: BackgroundSourceQueueName;
  sourceJobRef: string;
  attempts: number;
}

interface DeadLetterGroupSummary extends DeadLetterGroupIdentity {
  sourceJobName: BackgroundJobName | 'unknown';
  scheduledAt: string | null;
  deadLetters: DeadLetterQueueJob[];
  sourceFailures: SourceQueueJob[];
  items: Array<{
    deadLetterId: string;
    schemaVersion: number;
    sourceJobName: string;
    observed: boolean;
  }>;
}

/**
 * Identidade que o operador aprovou para um lote inteiro. Ela substitui o
 * retrato por grupo (`scopeRevision`) que a rota unitaria exige: no lote nao
 * existe preview humano por grupo, e sim uma tarefa de origem decidida no
 * inventario. Cada grupo continua sendo conferido contra esta declaracao
 * DENTRO do lock, antes de qualquer escrita.
 */
interface DeadLetterBatchScope {
  sourceJobName: BackgroundJobName | 'unknown';
  sourceQueue: BackgroundSourceQueueName | null;
  attempts: number | null;
}

interface DeadLetterResolutionOperationExtras {
  /** Presente somente quando a chamada veio de uma rota de lote. */
  batch?: DeadLetterBatchScope;
  /**
   * Falhas fonte ja indexadas por grupo para o lote inteiro. Sem ele, cada
   * grupo varreria a lista de falhas da fila de origem por conta propria e um
   * lote de 200 grupos pagaria 200 varreduras completas.
   */
  sourceFailureIndex?: ReadonlyMap<string, SourceQueueJob[]>;
}

type DeadLetterResolutionOperation = DeadLetterResolutionOperationExtras &
  (
    | {
        outcome: typeof BackgroundDeadLetterResolutionOutcome.REDRIVE;
        request: RedriveRequest;
      }
    | {
        outcome: typeof BackgroundDeadLetterResolutionOutcome.DISCARD;
        request: DiscardDeadLetterRequest;
      }
  );

type DeadLetterBatchOperation =
  | {
      outcome: typeof BackgroundDeadLetterResolutionOutcome.REDRIVE;
      request: RedriveBatchRequest;
    }
  | {
      outcome: typeof BackgroundDeadLetterResolutionOutcome.DISCARD;
      request: DiscardDeadLetterBatchRequest;
    };

interface DeadLetterBatchEntry {
  deadLetterJobId: string;
  identity: DeadLetterGroupIdentity;
  sourceJobName: BackgroundJobName | 'unknown';
}

interface DeadLetterBatchSelection {
  mode: 'filter' | 'identities';
  entries: DeadLetterBatchEntry[];
  rejected: Array<{ deadLetterJobId: string; reason: string }>;
  scannedEnvelopes: number;
  truncatedByLimit: boolean;
  scanExhausted: boolean;
  scanBudgetExhausted: boolean;
}

interface DeadLetterResolutionLock {
  key: string;
  token: string;
  assertOwned: () => Promise<void>;
}

/**
 * A faixa pode pedir mais vagas que a concorrencia global, nunca mais que o pool:
 * e a mesma reserva de 2 conexoes que o env.schema cobra da global.
 */
export function laneConcurrencyWithinPool(
  requested: number,
  databasePoolSize: number,
): number {
  return Number.isSafeInteger(databasePoolSize) && databasePoolSize > 2
    ? Math.min(requested, databasePoolSize - 2)
    : 1;
}

@Injectable()
export class BackgroundJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackgroundJobsService.name);
  private readonly runtime;
  private readonly topology: BackgroundJobsTopology;
  private readonly ownedLanes: readonly BackgroundJobLane[];
  private readonly producerQueues = new Map<
    BackgroundSourceQueueName,
    MainQueue
  >();
  private readonly failedJobsQueues = new Map<
    BackgroundSourceQueueName,
    MainQueue
  >();
  private readonly workers = new Map<
    BackgroundSourceQueueName,
    BackgroundWorker
  >();
  /** Alias legado mantido para testes e para rollbacks sem topology=lanes. */
  private producerQueue: MainQueue | null = null;
  private deadLetterQueue: Queue<
    DeadLetterJobData,
    void,
    string,
    DeadLetterJobData,
    void,
    string
  > | null = null;
  private failedJobsQueue: MainQueue | null = null;
  /** Alias legado do primeiro worker local. */
  private worker: BackgroundWorker | null = null;
  private readonly readyWorkers = new Set<BackgroundSourceQueueName>();
  private producerState: BackgroundJobsConnectionState = 'not-applicable';
  private workerState: BackgroundJobsConnectionState = 'not-applicable';
  private schedulersSyncedAt: Date | null = null;
  private lastInfrastructureErrorAt: Date | null = null;
  private schedulerSync: Promise<void> | null = null;
  private failedJobReconciliationRun: Promise<void> | null = null;
  private failedJobReconciliationTimer: ReturnType<typeof setInterval> | null =
    null;
  private readonly failedJobReconciliationOffsets = new Map<
    BackgroundSourceQueueName,
    number
  >();
  private failedJobReconciliationOffset = 0;
  private deadLetterReconciliationPaused = false;
  private closing = false;
  private lastErrorLogAt = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly processor: BackgroundJobProcessor,
    private readonly observability: BackgroundJobsObservabilityService,
    private readonly resolutions: BackgroundDeadLetterResolutionStore,
  ) {
    this.runtime = resolveBackgroundJobsRuntime(config);
    this.topology = resolveBackgroundJobsTopology(config);
    this.ownedLanes = resolveOwnedBackgroundJobLanes(config);
  }

  async onModuleInit(): Promise<void> {
    if (this.runtime.mode === 'inline') {
      if (this.productionBackgroundJobsRequired()) {
        throw new Error('BACKGROUND_JOBS_REDIS_REQUIRED');
      }
      this.observability.markNotApplicable();
      // A mensagem diz explicitamente que NADA roda. O nome do modo sugere
      // "executa dentro da API", mas este `return` nao agenda produtor nem
      // worker — na pratica e igual a `off`. Quem lia o aviso antigo concluia
      // que os jobs estavam rodando em outro lugar e ia procurar o problema
      // longe da causa.
      this.logger.warn(
        'Background jobs NAO serao executados: modo inline (sem Redis configurado). ' +
          'Nenhum job e agendado — projecoes, deadlines, entrega de webhook e ' +
          'sincronizacao de integracao ficam parados. Configure REDIS_URL ou ' +
          'REDIS_HOST para o modo passar a queue.',
      );
      return;
    }

    if (this.runtime.mode === 'off') {
      if (this.productionBackgroundJobsRequired()) {
        throw new Error('BACKGROUND_JOBS_REDIS_REQUIRED');
      }
      this.observability.markNotApplicable();
      this.logger.warn(
        `Background jobs desabilitados reason=${this.runtime.reason}; API permanece disponivel, mas projeções e deadlines nao serao agendados.`,
      );
      return;
    }

    try {
      if (this.runtime.producer) await this.startProducer();
      if (this.runtime.consumer) await this.startWorker();
    } catch (error) {
      if (this.runtime.producer) this.producerState = 'down';
      if (this.runtime.consumer) this.workerState = 'down';
      this.reportInfrastructureError('startup', error);
      throw new Error('BACKGROUND_JOBS_STARTUP_FAILED', { cause: error });
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    if (this.failedJobReconciliationTimer) {
      clearInterval(this.failedJobReconciliationTimer);
      this.failedJobReconciliationTimer = null;
    }
    if (this.runtime.producer) this.producerState = 'closing';
    if (this.runtime.consumer) this.workerState = 'closing';

    await this.observability.shutdown();
    if (this.failedJobReconciliationRun) {
      await Promise.allSettled([this.failedJobReconciliationRun]);
    }
    const workers = new Set([
      ...this.workers.values(),
      ...(this.worker ? [this.worker] : []),
    ]);
    const queues = new Set([
      ...this.producerQueues.values(),
      ...this.failedJobsQueues.values(),
      ...(this.producerQueue ? [this.producerQueue] : []),
      ...(this.failedJobsQueue ? [this.failedJobsQueue] : []),
    ]);
    await Promise.allSettled([
      ...[...workers].map((worker) => worker.close()),
      ...[...queues].map((queue) => queue.close()),
      this.deadLetterQueue?.close(),
    ]);
  }

  status(): BackgroundJobsStatus {
    const operational = this.observability.status();
    const producerReady = !this.runtime.producer || this.producerState === 'up';
    const localWorkerReady =
      !this.runtime.consumer || this.workerState === 'up';
    const ready =
      this.runtime.mode === 'inline'
        ? true
        : this.runtime.mode === 'queue'
          ? producerReady &&
            localWorkerReady &&
            (this.runtime.producer ? operational.ready : true)
          : false;
    return {
      ready,
      mode: this.runtime.mode,
      role: this.runtime.role,
      topology: this.topology,
      reason: this.runtime.reason,
      queue:
        this.topology === 'legacy'
          ? BACKGROUND_QUEUE_NAME
          : Object.values(BACKGROUND_LANE_QUEUE_NAMES).join(','),
      producer: {
        enabled: this.runtime.producer,
        state: this.producerState,
        schedulersSyncedAt: this.schedulersSyncedAt?.toISOString() ?? null,
        queues: [...this.availableProducerQueues().keys()],
      },
      worker: {
        enabled: this.runtime.consumer,
        state: this.workerState,
        ownedLanes: [...this.ownedLanes],
        queues: [...this.workers.keys()],
      },
      operational,
      lastInfrastructureErrorAt:
        this.lastInfrastructureErrorAt?.toISOString() ?? null,
    };
  }

  /**
   * Única porta pública para trabalho crítico ad-hoc. O chamador nunca recebe
   * sucesso se o producer já estiver degradado ou se o Redis cair durante o
   * `add`: ambos viram o mesmo erro estável e sanitizado.
   */
  async enqueueCritical(
    name: BackgroundJobName,
    data: BackgroundJobData,
    options: JobsOptions = {},
  ): Promise<Job<BackgroundJobData, BackgroundJobResult>> {
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (candidate) => candidate.name === name,
    );
    if (!definition || definition.lane !== BackgroundJobLane.Critical) {
      throw new ConflictException('Job nao pertence a lane critica');
    }
    if (
      this.runtime.mode !== 'queue' ||
      !this.runtime.producer ||
      this.producerState !== 'up' ||
      !this.criticalProcessingGuaranteed(name)
    ) {
      throw this.enqueueUnavailable(name);
    }
    const queueName = queueNameForJob(name, this.topology);
    const queue = this.producerQueues.get(queueName);
    if (!queue) {
      throw this.enqueueUnavailable(name);
    }
    try {
      return await queue.add(name, data, {
        ...this.jobOptions(definition.priority),
        ...options,
      });
    } catch (error) {
      this.producerState = 'down';
      this.reportInfrastructureError(`critical-enqueue:${name}`, error);
      throw this.enqueueUnavailable(name);
    }
  }

  private async startProducer(): Promise<void> {
    this.producerState = 'connecting';
    const queueNames: readonly BackgroundSourceQueueName[] =
      this.topology === 'legacy'
        ? [BACKGROUND_QUEUE_NAME]
        : allBackgroundSourceQueueNames();
    for (const queueName of queueNames) {
      this.producerQueues.set(queueName, this.createQueue(queueName));
    }
    const queue =
      this.producerQueues.get(
        this.topology === 'legacy'
          ? BACKGROUND_QUEUE_NAME
          : BACKGROUND_LANE_QUEUE_NAMES.critical,
      ) ?? null;
    if (!queue) throw new Error('Background producer queue was not created.');
    this.producerQueue = queue;
    const deadLetterQueue = this.ensureDeadLetterQueue();
    this.observability.attachProducers(
      this.producerQueues,
      deadLetterQueue,
      () => this.schedulersSyncedAt,
    );

    const startups: Promise<unknown>[] = [deadLetterQueue.waitUntilReady()];
    for (const [queueName, producer] of this.producerQueues) {
      producer.on('error', (error) => {
        this.producerState = 'down';
        this.reportInfrastructureError(`producer-queue:${queueName}`, error);
      });
      startups.push(
        producer.client.then((client) => {
          client.on('ready', () => this.requestSchedulerSync());
          client.on('close', () => {
            if (!this.closing) this.producerState = 'down';
          });
        }),
      );
      startups.push(producer.waitUntilReady());
    }
    await this.withStartupTimeout(Promise.all(startups), 'producer-connect');
    if (this.ownsSchedulers()) {
      await this.withStartupTimeout(this.syncSchedulers(), 'scheduler-sync');
    } else {
      // O candidate API do canario continua aceitando enqueues HTTP duraveis,
      // mas nao cria, remove nem assume ownership dos schedulers compartilhados
      // com a frota N-1. O deployment anterior segue como scheduler owner.
      this.producerState = 'up';
      this.logger.log(
        'Background scheduler ownership desabilitado neste processo',
      );
    }
  }

  private async startWorker(): Promise<void> {
    this.workerState = 'connecting';
    const startupReadiness: Array<Promise<unknown>> = [
      this.ensureDeadLetterQueue().waitUntilReady(),
    ];
    const queueNames: BackgroundSourceQueueName[] = [];
    if (this.topology === 'legacy') {
      queueNames.push(BACKGROUND_QUEUE_NAME);
    } else {
      if (this.ownedLanes.length === 0) {
        throw new Error(
          'topology=lanes exige BACKGROUND_JOBS_WORKER_LANES valido.',
        );
      }
      queueNames.push(...this.ownedLanes.map(queueNameForLane));
      if (
        this.ownedLanes.includes(BackgroundJobLane.Critical) &&
        this.rawConfig('BACKGROUND_JOBS_DRAIN_LEGACY', 'true') !== 'false'
      ) {
        queueNames.push(BACKGROUND_QUEUE_NAME);
      }
    }

    for (const queueName of queueNames) {
      startupReadiness.push(
        this.ensureFailedJobsQueue(queueName).waitUntilReady(),
      );
      const worker = this.createWorker(queueName);
      this.workers.set(queueName, worker);
      this.worker ??= worker;
      this.observability.attachWorker(worker, queueName);
      worker.on('ready', () => {
        this.readyWorkers.add(queueName);
        if (this.readyWorkers.size === queueNames.length) {
          this.workerState = 'up';
          this.startFailedJobReconciliation();
        }
        // Evento JSON: o structured logger fingerprinta texto livre, e a
        // prontidao do worker precisa ficar legivel para frota e canario.
        this.logger.log(
          JSON.stringify({
            event: 'background_worker_ready',
            queue: queueName,
            concurrency: this.workerConcurrency(queueName),
          }),
        );
      });
      worker.on('closed', () => {
        this.readyWorkers.delete(queueName);
        if (!this.closing) this.workerState = 'down';
      });
      worker.on('error', (error) => {
        this.workerState = 'down';
        this.reportInfrastructureError(`worker:${queueName}`, error);
      });
      worker.on('completed', (job, result) => {
        this.logger.log(
          JSON.stringify({
            event: 'background_job_completed',
            queue: queueName,
            job: job.name,
            executionRef: this.executionRef(job),
            attempts: job.attemptsMade,
            executed: result.executed,
          }),
        );
      });
      worker.on('failed', (job, error) => {
        this.onJobFailed(job, error, queueName);
      });
    }
    await this.withStartupTimeout(
      Promise.all([
        ...startupReadiness,
        ...[...this.workers.values()].map((worker) => worker.waitUntilReady()),
      ]),
      'worker-connect',
    );
    for (const queueName of queueNames) this.readyWorkers.add(queueName);
    this.workerState = 'up';
    this.startFailedJobReconciliation();
  }

  async listDeadLetters(limit = 50) {
    this.assertOperationalQueue();
    const queue = this.deadLetterQueue;
    if (!queue) throw new ServiceUnavailableException('DLQ indisponivel');
    const take = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const jobs = await queue.getJobs(
      [...DEAD_LETTER_STATES],
      0,
      take - 1,
      true,
    );
    const classifierOptions = this.deadLetterClassifierOptions();

    return Promise.all(
      jobs.map(async (job) => {
        const state = await job.getState();
        return {
          id: job.id ?? null,
          state,
          actionable: DEAD_LETTER_AVAILABLE_STATES.includes(
            state as (typeof DEAD_LETTER_AVAILABLE_STATES)[number],
          ),
          queuedAt: new Date(job.timestamp).toISOString(),
          data: this.isDeadLetterData(job.data)
            ? this.projectDeadLetterEnvelope(job.data)
            : null,
          // O veredito acompanha CADA envelope do inventario: quem opera o
          // painel via o mesmo julgamento que o CLI da campanha de drenagem,
          // em vez de decidir redrive/descarte no escuro.
          verdict: this.projectDeadLetterVerdict(
            classifyDeadLetterEnvelope(job.data, classifierOptions),
          ),
        };
      }),
    );
  }

  async previewDeadLetterResolution(deadLetterJobId: string) {
    this.assertOperationalQueue();
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) {
      throw new ServiceUnavailableException('Filas indisponiveis');
    }

    const requestedId = this.validatedDeadLetterId(deadLetterJobId);
    const identity = await this.identityFromDeadLetter(
      deadLetterQueue,
      requestedId,
    );
    const queue = this.sourceQueue(identity.sourceQueue);
    const deadLetters = await this.loadDeadLetterGroup(
      deadLetterQueue,
      identity,
    );
    const sourceFailures = await this.loadSourceFailures(queue, identity);
    const summary = this.summarizeDeadLetterGroup(
      identity,
      deadLetters,
      sourceFailures,
      null,
    );
    const classifierOptions = this.deadLetterClassifierOptions();
    const envelopes = await Promise.all(
      summary.deadLetters.map(async (job) => ({
        id: String(job.id),
        state: await job.getState(),
        schemaVersion: job.data.schemaVersion,
        sourceJobName: job.data.sourceJobName,
        failedAt: job.data.failedAt,
        errorType: job.data.errorType,
        errorFingerprint: job.data.errorFingerprint,
        verdict: this.projectDeadLetterVerdict(
          classifyDeadLetterEnvelope(job.data, classifierOptions),
        ),
      })),
    );
    // O grupo e resolvido numa decisao SO (o par legado v1/v2 vem junto), entao
    // o veredito do grupo e o mais severo dos envelopes — a mesma combinacao
    // que a campanha de drenagem usa antes de agir sobre o grupo inteiro.
    const groupVerdict = summary.deadLetters.length
      ? this.projectDeadLetterVerdict(
          mostSevereVerdict(
            summary.deadLetters.map((job) =>
              classifyDeadLetterEnvelope(job.data, classifierOptions),
            ),
          ),
        )
      : null;

    return {
      requestedDeadLetterId: requestedId,
      groupKey: summary.groupKey,
      scopeRevision: this.deadLetterGroupScopeRevision(summary),
      sourceQueue: summary.sourceQueue,
      sourceJobRef: summary.sourceJobRef,
      sourceJobName: summary.sourceJobName,
      scheduledAt: summary.scheduledAt,
      attempts: summary.attempts,
      deadLetterCount: summary.deadLetters.length,
      sourceFailureCount: summary.sourceFailures.length,
      envelopes: envelopes.sort((left, right) =>
        left.id.localeCompare(right.id),
      ),
      groupVerdict,
      // A regua que produziu o veredito: sem ela, "expirado" e uma palavra sem
      // referencia para quem le a tela.
      classifierHorizon: {
        maxSlotAgeMs: classifierOptions.maxSlotAgeMs ?? DEFAULT_MAX_SLOT_AGE_MS,
        maxReplayAgeMs:
          classifierOptions.maxReplayAgeMs ?? DEFAULT_MAX_REPLAY_AGE_MS,
      },
      discardEnabled:
        this.config.get<string>('BACKGROUND_JOBS_DISCARD_ENABLED', 'false') ===
        'true',
      redriveEnabled:
        this.config.get<string>('BACKGROUND_JOBS_REDRIVE_ENABLED', 'false') ===
        'true',
      confirmation: `DISCARD:${requestedId}`,
      redriveConfirmation: `REDRIVE:${requestedId}`,
    };
  }

  async redriveDeadLetter(input: RedriveRequest) {
    this.assertOperationalQueue();
    this.assertResolutionEnabled(BackgroundDeadLetterResolutionOutcome.REDRIVE);
    this.validateResolutionRequest(input, 'REDRIVE');
    return this.resolveDeadLetter({
      outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
      request: input,
    });
  }

  async discardDeadLetter(input: DiscardDeadLetterRequest) {
    this.assertOperationalQueue();
    this.assertResolutionEnabled(BackgroundDeadLetterResolutionOutcome.DISCARD);
    this.validateResolutionRequest(input, 'DISCARD');
    this.assertDiscardCategory(input.category);
    return this.resolveDeadLetter({
      outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
      request: input,
    });
  }

  /**
   * Reprocessa N grupos numa unica requisicao autenticada. Nao existe caminho
   * de escrita novo: cada grupo passa pelo mesmo `resolveDeadLetter`, com lock,
   * fence, tombstone, journal e auditoria proprios.
   */
  async redriveDeadLetterBatch(
    input: RedriveBatchRequest,
  ): Promise<DeadLetterBatchReport> {
    this.assertOperationalQueue();
    this.assertResolutionEnabled(BackgroundDeadLetterResolutionOutcome.REDRIVE);
    return this.resolveDeadLetterBatch({
      outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
      request: input,
    });
  }

  /** Descarta N grupos numa unica requisicao autenticada. Ver o redrive acima. */
  async discardDeadLetterBatch(
    input: DiscardDeadLetterBatchRequest,
  ): Promise<DeadLetterBatchReport> {
    this.assertOperationalQueue();
    this.assertResolutionEnabled(BackgroundDeadLetterResolutionOutcome.DISCARD);
    this.assertDiscardCategory(input.category);
    return this.resolveDeadLetterBatch({
      outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
      request: input,
    });
  }

  /**
   * Os kill switches valem para o lote exatamente como valem para o grupo
   * unico: a quantidade por requisicao muda, a autorizacao nao.
   */
  private assertResolutionEnabled(
    outcome: BackgroundDeadLetterResolutionOutcome,
  ): void {
    const redrive = outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE;
    const key = redrive
      ? 'BACKGROUND_JOBS_REDRIVE_ENABLED'
      : 'BACKGROUND_JOBS_DISCARD_ENABLED';
    if (this.config.get<string>(key, 'false') !== 'true') {
      throw new ForbiddenException(
        redrive
          ? 'Redrive manual desabilitado'
          : 'Descarte manual desabilitado',
      );
    }
  }

  private assertDiscardCategory(category: DeadLetterDiscardCategory): void {
    if (!Object.values(DeadLetterDiscardCategory).includes(category)) {
      throw new ForbiddenException('Categoria de descarte invalida');
    }
  }

  /**
   * A FAXINA. Uma passada sobre a fila de mortos que resolve sozinha o que o
   * proprio sistema ja classificou como descartavel E cuja tarefa o proximo
   * tique refaz inteira.
   *
   * Ela nao abre caminho de escrita novo: os grupos adotados vao pelo MESMO
   * `discardDeadLetterBatch` que o operador usa, com lock por grupo, fence de
   * tombstone, diario duravel e auditoria. A diferenca e o ator (o relogio, em
   * vez de uma pessoa) e o escopo (so o que a fronteira em
   * `dead-letter-disposition.ts` autoriza).
   *
   * O que ela NAO faz, e a lista e a parte importante: nao reprocessa nada,
   * nao toca em grupo POISON, nao toca em grupo dentro do horizonte de replay
   * e nao toca em tarefa de dinheiro — nem expirada. O que sobra depois de uma
   * passada e, por construcao, o que exige uma pessoa.
   */
  async sweepExpiredDeadLetters(
    options: { now?: Date } = {},
  ): Promise<DeadLetterSweepReport> {
    const now = options.now ?? new Date();
    const idle = (skipped: DeadLetterSweepReport['skipped']) =>
      this.emptySweepReport(now, skipped);

    if (this.rawConfig('DEAD_LETTER_SWEEP_ENABLED', 'auto') === 'false') {
      return idle('disabled');
    }
    // O kill switch do ambiente vale para a maquina exatamente como vale para
    // a pessoa: "descarte desligado" precisa significar que NADA descarta.
    if (this.rawConfig('BACKGROUND_JOBS_DISCARD_ENABLED', 'false') !== 'true') {
      return idle('discard-disabled');
    }
    const deadLetterQueue = this.deadLetterQueue;
    if (this.closing || !deadLetterQueue) return idle('queue-unavailable');

    const client = backgroundJobsRedisOps(await deadLetterQueue.client);
    const fenceKey = `${this.queuePrefix()}:ops:dlq-sweep:v1`;
    const fenceToken = randomUUID();
    const acquired = await client.set(
      fenceKey,
      fenceToken,
      'PX',
      DEAD_LETTER_SWEEP_FENCE_TTL_MS,
      'NX',
    );
    if (acquired !== 'OK') return idle('fenced');

    try {
      const inventory = await this.readDeadLetterInventory(
        deadLetterQueue,
        DEAD_LETTER_SWEEP_MAX_SCAN,
      );
      const plan = planDeadLetterSweep(inventory.envelopes, {
        ...this.deadLetterClassifierOptions(),
        now,
        maxGroups: DEAD_LETTER_SWEEP_MAX_GROUPS,
      });
      return await this.executeSweepPlan(now, inventory.scanExhausted, plan);
    } finally {
      await client
        .eval(SWEEP_FENCE_RELEASE_SCRIPT, 1, fenceKey, fenceToken)
        .catch(() => undefined);
    }
  }

  /**
   * O retrato da fila para a tela. Ele existe porque a lista administrativa
   * devolve no maximo 100 envelopes e nunca disse quantos sao: quem lia o
   * painel via "100" e concluia que a fila tinha 100 — media-se em 29/08/2026
   * uma fila de 71.024 com exatamente essa aparencia.
   */
  async deadLetterSummary(
    options: { now?: Date } = {},
  ): Promise<DeadLetterSummary> {
    this.assertOperationalQueue();
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) {
      throw new ServiceUnavailableException('DLQ indisponivel');
    }
    const now = options.now ?? new Date();
    const classifierOptions = this.deadLetterClassifierOptions();
    const [total, inventory] = await Promise.all([
      deadLetterQueue.count(),
      this.readDeadLetterInventory(
        deadLetterQueue,
        DEAD_LETTER_SUMMARY_MAX_SCAN,
      ),
    ]);
    const plan = planDeadLetterSweep(inventory.envelopes, {
      ...classifierOptions,
      now,
      // O resumo CONTA; ele nunca adota. O teto de grupos nao pode encolher a
      // contagem que a tela vai exibir.
      maxGroups: Number.MAX_SAFE_INTEGER,
    });
    const sweepDisabled =
      this.rawConfig('DEAD_LETTER_SWEEP_ENABLED', 'auto') === 'false';
    const discardDisabled =
      this.rawConfig('BACKGROUND_JOBS_DISCARD_ENABLED', 'false') !== 'true';

    return {
      measuredAt: now.toISOString(),
      total,
      scannedEnvelopes: plan.scannedEnvelopes,
      scanExhausted: inventory.scanExhausted,
      groups: plan.groups,
      automaticGroups: plan.automaticGroups,
      awaitingHumanGroups: plan.awaitingHumanGroups,
      awaitingHumanReasons: plan.awaitingHumanReasons,
      oldestAwaitingHumanAt: plan.oldestAwaitingHumanAt,
      newestAwaitingHumanAt: plan.newestAwaitingHumanAt,
      byJob: plan.byJob,
      automatic: {
        enabled: !sweepDisabled && !discardDisabled,
        reason: sweepDisabled
          ? 'disabled'
          : discardDisabled
            ? 'discard-disabled'
            : null,
      },
      classifierHorizon: {
        maxSlotAgeMs: classifierOptions.maxSlotAgeMs ?? DEFAULT_MAX_SLOT_AGE_MS,
        maxReplayAgeMs:
          classifierOptions.maxReplayAgeMs ?? DEFAULT_MAX_REPLAY_AGE_MS,
      },
    };
  }

  /**
   * Enumeracao SOMENTE LEITURA da fila, paginada como o lote pagina e limitada
   * por teto de envelopes E por tempo. Parar por orcamento nao e erro: quem
   * chama recebe `scanExhausted: false` e diz isso em voz alta, em vez de
   * apresentar um retrato parcial como se fosse o acervo.
   */
  private async readDeadLetterInventory(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    maxEnvelopes: number,
  ): Promise<{ envelopes: DeadLetterSweepEnvelope[]; scanExhausted: boolean }> {
    const deadline = Date.now() + DEAD_LETTER_SWEEP_SCAN_BUDGET_MS;
    const envelopes: DeadLetterSweepEnvelope[] = [];
    let start = 0;
    for (;;) {
      const page = await queue.getJobs(
        [...DEAD_LETTER_STATES],
        start,
        start + DEAD_LETTER_SCAN_PAGE_SIZE - 1,
        true,
      );
      for (const job of page) {
        if (!job.id) continue;
        envelopes.push({ id: String(job.id), data: job.data });
      }
      if (page.length < DEAD_LETTER_SCAN_PAGE_SIZE) {
        return { envelopes, scanExhausted: true };
      }
      start += page.length;
      if (envelopes.length >= maxEnvelopes || Date.now() >= deadline) {
        return { envelopes, scanExhausted: false };
      }
    }
  }

  private async executeSweepPlan(
    now: Date,
    scanExhausted: boolean,
    plan: DeadLetterSweepPlan,
  ): Promise<DeadLetterSweepReport> {
    const report = this.emptySweepReport(now, null);
    report.scannedEnvelopes = plan.scannedEnvelopes;
    report.scanExhausted = scanExhausted;
    report.groups = plan.groups;
    report.automaticGroups = plan.automaticGroups;
    report.awaitingHumanGroups = plan.awaitingHumanGroups;
    report.truncatedByLimit = plan.truncatedByLimit;
    report.byJob = plan.byJob;
    report.awaitingHumanReasons = plan.awaitingHumanReasons;

    for (const batch of plan.batches) {
      try {
        const outcome = await this.discardDeadLetterBatch({
          sourceJobName: batch.sourceJobName,
          sourceQueue: null,
          attempts: null,
          deadLetterJobIds: batch.deadLetterJobIds,
          limit: batch.deadLetterJobIds.length,
          confirmation: `DISCARD-BATCH:${batch.sourceJobName}`,
          reason: DEAD_LETTER_SWEEP_REASON,
          category: DeadLetterDiscardCategory.ObsoleteJob,
          actor: DEAD_LETTER_SWEEP_ACTOR,
        });
        report.discardedGroups += outcome.totals.resolved;
        report.alreadyResolvedGroups += outcome.totals.alreadyResolved;
        report.failedGroups += outcome.totals.failed;
        report.removedDeadLetterCount += outcome.totals.removedDeadLetterCount;
        report.removedSourceCount += outcome.totals.removedSourceCount;
        for (const [reason, count] of Object.entries(outcome.failures)) {
          report.failures[reason] = (report.failures[reason] ?? 0) + count;
        }
      } catch (error) {
        // Uma tarefa recusada nao pode derrubar a passada inteira: as outras
        // familias continuam, e o motivo sai no relatorio e no log.
        report.failedGroups += batch.deadLetterJobIds.length;
        const reason =
          error instanceof HttpException
            ? error.message
            : `Falha nao classificada (${safeErrorDescriptor(error).errorFingerprint.slice(0, 16)})`;
        report.failures[reason] =
          (report.failures[reason] ?? 0) + batch.deadLetterJobIds.length;
      }
    }

    this.logger.log(
      JSON.stringify({
        event: 'background_job_dead_letter_sweep',
        ...report,
      }),
    );
    return report;
  }

  private emptySweepReport(
    now: Date,
    skipped: DeadLetterSweepReport['skipped'],
  ): DeadLetterSweepReport {
    return {
      ranAt: now.toISOString(),
      skipped,
      scannedEnvelopes: 0,
      scanExhausted: false,
      groups: 0,
      automaticGroups: 0,
      awaitingHumanGroups: 0,
      truncatedByLimit: false,
      discardedGroups: 0,
      alreadyResolvedGroups: 0,
      failedGroups: 0,
      removedDeadLetterCount: 0,
      removedSourceCount: 0,
      byJob: {},
      awaitingHumanReasons: {},
      failures: {},
    };
  }

  private async resolveDeadLetter(operation: DeadLetterResolutionOperation) {
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) {
      throw new ServiceUnavailableException('Filas indisponiveis');
    }

    const requestedId = operation.request.deadLetterJobId.trim();
    const existingById = await this.resolutions.findByDeadLetterId(requestedId);
    if (existingById) {
      this.assertResolutionCompatible(existingById, operation.outcome);
    }

    const identity = existingById
      ? this.identityFromResolution(existingById)
      : await this.identityFromDeadLetter(deadLetterQueue, requestedId);
    const queue = this.sourceQueue(identity.sourceQueue);
    const client = backgroundJobsRedisOps(await deadLetterQueue.client);

    return this.withDeadLetterResolutionLock(
      client,
      identity.groupKey,
      async (lock) => {
        let existing =
          (await this.resolutions.findByDeadLetterId(requestedId)) ??
          (await this.resolutions.findByGroupKey(identity.groupKey));
        if (existing) {
          this.assertResolutionCompatible(existing, operation.outcome);
        }

        const deadLetters = await this.loadDeadLetterGroup(
          deadLetterQueue,
          identity,
        );
        if (
          !existing &&
          !deadLetters.some((job) => String(job.id) === requestedId)
        ) {
          throw new NotFoundException('Dead letter nao encontrada');
        }
        const sourceFailures = await this.resolveSourceFailures(
          operation,
          queue,
          identity,
        );
        const summary = this.summarizeDeadLetterGroup(
          identity,
          deadLetters,
          sourceFailures,
          existing,
        );
        const scopeRevision = this.deadLetterGroupScopeRevision(summary);
        if (operation.batch) {
          this.assertBatchScopeExpectation(operation.batch, summary);
        }
        if (
          operation.outcome === BackgroundDeadLetterResolutionOutcome.DISCARD
        ) {
          this.assertDiscardScopeExpectation(
            operation.request,
            summary.groupKey,
            // O lote nao carrega retrato aprovado por grupo; a expectativa
            // verificada e a identidade declarada, ja conferida acima.
            operation.batch
              ? null
              : existing &&
                  existing.status !==
                    BackgroundDeadLetterResolutionStatus.REQUESTED
                ? existing.scopeRevision
                : scopeRevision,
          );
        }
        if (existing) this.assertResolutionIdentity(existing, summary);
        const requestedScopeExpanded =
          existing?.status === BackgroundDeadLetterResolutionStatus.REQUESTED &&
          existing.scopeRevision !== scopeRevision;
        if (
          requestedScopeExpanded &&
          existing &&
          !this.isSafeRequestedScopeExpansion(existing, summary)
        ) {
          throw new ConflictException(
            'O escopo da DLQ mudou depois do registro da decisao',
          );
        }

        const redriveJobId =
          operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
            ? `redrive-${this.hash(identity.groupKey)}`
            : null;
        if (
          operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
        ) {
          this.assertRedriveable(summary);
        }

        if (!existing) {
          await lock.assertOwned();
          await this.assertResolutionFenceAvailable(
            client,
            lock,
            summary.items.map((item) => item.deadLetterId),
          );
          const begun = await this.resolutions.begin({
            groupKey: summary.groupKey,
            scopeRevision,
            requestedDeadLetterId: requestedId,
            sourceQueue: summary.sourceQueue,
            sourceJobRef: summary.sourceJobRef,
            sourceJobName:
              summary.sourceJobName === 'unknown'
                ? null
                : summary.sourceJobName,
            scheduledAt: summary.scheduledAt
              ? new Date(summary.scheduledAt)
              : null,
            attempts: summary.attempts,
            outcome: operation.outcome,
            category:
              operation.outcome ===
              BackgroundDeadLetterResolutionOutcome.DISCARD
                ? operation.request.category
                : null,
            reason: operation.request.reason.trim(),
            actor: operation.request.actor,
            redriveJobId,
            observedSourceCount: summary.sourceFailures.length,
            items: summary.items,
          });
          existing = begun.record;
        }
        this.assertResolutionCompatible(existing, operation.outcome);
        if (requestedScopeExpanded) {
          existing = await this.resolutions.expandRequestedScope({
            resolutionId: existing.id,
            expectedScopeRevision: existing.scopeRevision,
            nextScopeRevision: scopeRevision,
            observedSourceCount: summary.sourceFailures.length,
            items: summary.items,
            actor: operation.request.actor,
          });
        } else {
          existing = await this.resolutions.ensureItems(
            existing.id,
            summary.items,
          );
        }
        this.assertResolutionItems(existing, summary.items);

        const alreadyResolved =
          existing.status === BackgroundDeadLetterResolutionStatus.COMPLETED;
        if (alreadyResolved) {
          const observedDeadLetterIds = summary.deadLetters.map((job) =>
            String(job.id),
          );
          let repair = await this.resolutions.findActiveRepair(existing.id);
          if (
            !repair &&
            (observedDeadLetterIds.length > 0 ||
              summary.sourceFailures.length > 0)
          ) {
            await lock.assertOwned();
            repair = (
              await this.resolutions.beginRepair({
                resolutionId: existing.id,
                observedDeadLetterIds,
                observedSourceCount: summary.sourceFailures.length,
                actor: operation.request.actor,
              })
            ).record;
          }

          await lock.assertOwned();
          await this.fenceDeadLetterResolution(client, existing, lock);
          if (!repair) {
            await this.observability.refreshNow();
            return this.resolutionResult(existing, true);
          }
          repair = await this.resolutions.ensureRepairScope({
            repairId: repair.id,
            observedDeadLetterIds,
            observedSourceCount: summary.sourceFailures.length,
          });
          if (
            repair.status === BackgroundDeadLetterResolutionStatus.REQUESTED
          ) {
            repair = await this.resolutions.markRepairRedisFenced(repair.id);
          }

          await lock.assertOwned();
          await this.removeDeadLetterGroup(deadLetterQueue, existing);
          await this.removeSourceFailures(
            queue,
            this.identityFromResolution(existing),
            summary.sourceFailures,
          );
          await lock.assertOwned();
          const completedRepair = await this.resolutions.completeRepair({
            repairId: repair.id,
            actor: operation.request.actor,
          });
          await this.observability.refreshNow();
          this.logger.warn(
            JSON.stringify({
              event: 'background_job_dead_letter_resolution_repaired',
              resolutionRef: this.hash(existing.id).slice(0, 24),
              repairRef: this.hash(completedRepair.id).slice(0, 24),
              removedDeadLetterCount: completedRepair.removedDeadLetterCount,
              removedSourceCount: completedRepair.removedSourceCount,
            }),
          );
          return this.resolutionResult(existing, true);
        }

        await lock.assertOwned();
        await this.fenceDeadLetterResolution(client, existing, lock);
        if (
          existing.status === BackgroundDeadLetterResolutionStatus.REQUESTED
        ) {
          existing = await this.resolutions.markRedisFenced(existing.id);
        }
        if (
          operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE &&
          existing.status !== BackgroundDeadLetterResolutionStatus.COMPLETED
        ) {
          await lock.assertOwned();
          await this.enqueueRedrive(
            this.redriveQueue(existing.sourceJobName),
            existing,
          );
        }

        await lock.assertOwned();
        const removedDeadLetterCount = await this.removeDeadLetterGroup(
          deadLetterQueue,
          existing,
        );
        const removedSourceCount = await this.removeSourceFailures(
          queue,
          this.identityFromResolution(existing),
          summary.sourceFailures,
        );
        await lock.assertOwned();
        const completed = await this.resolutions.complete({
          resolutionId: existing.id,
          removedDeadLetterCount: Math.max(
            existing.removedDeadLetterCount + removedDeadLetterCount,
            existing.items.filter((item) => item.observed).length,
          ),
          removedSourceCount: Math.max(
            existing.removedSourceCount + removedSourceCount,
            existing.observedSourceCount,
          ),
          actor: operation.request.actor,
        });
        await this.observability.refreshNow();
        this.logDeadLetterResolution(completed);
        return this.resolutionResult(completed, false);
      },
    );
  }

  private validateResolutionRequest(
    input: RedriveRequest | DiscardDeadLetterRequest,
    action: 'REDRIVE' | 'DISCARD',
    batch = false,
  ): void {
    const deadLetterId = this.validatedDeadLetterId(input.deadLetterJobId);
    if (input.confirmation !== `${action}:${deadLetterId}`) {
      throw new ForbiddenException(
        action === 'REDRIVE'
          ? 'Confirmacao de redrive invalida'
          : 'Confirmacao de descarte invalida',
      );
    }
    this.assertResolutionReason(input.reason, action);
    if (
      action === 'DISCARD' &&
      (!('expectedGroupKey' in input) ||
        !/^[a-f0-9]{64}$/.test(input.expectedGroupKey) ||
        // Fora do lote o retrato aprovado e obrigatorio; dentro dele a
        // ausencia e explicita e a identidade declarada faz o papel.
        (batch
          ? input.expectedScopeRevision !== null
          : !/^[a-f0-9]{64}$/.test(input.expectedScopeRevision ?? '')))
    ) {
      throw new ForbiddenException('Preview de descarte invalido');
    }
  }

  private assertResolutionReason(
    value: string,
    action: 'REDRIVE' | 'DISCARD',
  ): void {
    const reason = value.trim();
    if (
      reason.length < 8 ||
      reason.length > 200 ||
      this.hasControlCharacter(reason)
    ) {
      throw new ForbiddenException(
        action === 'REDRIVE'
          ? 'Motivo de redrive invalido'
          : 'Motivo de descarte invalido',
      );
    }
  }

  private validatedDeadLetterId(value: string): string {
    const deadLetterId = value.trim();
    if (!/^dlq-[A-Za-z0-9_-]{10,180}$/.test(deadLetterId)) {
      throw new NotFoundException('Dead letter nao encontrada');
    }
    return deadLetterId;
  }

  private hasControlCharacter(value: string): boolean {
    return [...value].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 31 || codePoint === 127;
    });
  }

  private async identityFromDeadLetter(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    deadLetterId: string,
  ): Promise<DeadLetterGroupIdentity> {
    const deadLetter = await queue.getJob(deadLetterId);
    if (!deadLetter || !this.isDeadLetterData(deadLetter.data)) {
      throw new NotFoundException('Dead letter nao encontrada');
    }
    await this.assertDeadLetterAvailable(deadLetter);
    return this.identityFromData(deadLetter.data);
  }

  private identityFromResolution(
    resolution: BackgroundDeadLetterResolutionRecord,
  ): DeadLetterGroupIdentity {
    if (!isBackgroundSourceQueueName(resolution.sourceQueue)) {
      throw new ConflictException('Journal referencia fila de origem invalida');
    }
    return {
      groupKey: resolution.groupKey,
      sourceQueue: resolution.sourceQueue,
      sourceJobRef: resolution.sourceJobRef,
      attempts: resolution.attempts,
    };
  }

  private identityFromData(data: DeadLetterJobData): DeadLetterGroupIdentity {
    return {
      groupKey: this.deadLetterGroupKey(
        data.sourceQueue,
        data.sourceJobRef,
        data.attempts,
      ),
      sourceQueue: data.sourceQueue,
      sourceJobRef: data.sourceJobRef,
      attempts: data.attempts,
    };
  }

  private deadLetterGroupKey(
    sourceQueue: string,
    sourceJobRef: string,
    attempts: number,
  ): string {
    return this.hash(
      `${this.queuePrefix()}\n${sourceQueue}\n${sourceJobRef}\n${attempts}`,
    );
  }

  private async loadDeadLetterGroup(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    identity: DeadLetterGroupIdentity,
  ): Promise<DeadLetterQueueJob[]> {
    // O grupo e derivado, nao varrido: dado o identity, os IDs possiveis sao
    // um por nome de job conhecido mais `unknown`. Varrer custava O(fila) e,
    // acima do teto de paginas, respondia 409 para QUALQUER envelope — com a
    // DLQ de producao a resolucao inteira ficava inalcancavel.
    const candidates = await Promise.all(
      deadLetterGroupJobIds(identity).map((id) => queue.getJob(id)),
    );
    const matches: DeadLetterQueueJob[] = [];
    for (const job of candidates) {
      if (!job) continue;
      if (!this.isDeadLetterData(job.data)) continue;
      if (this.identityFromData(job.data).groupKey !== identity.groupKey) {
        continue;
      }
      await this.assertDeadLetterAvailable(job);
      matches.push(job);
    }
    return matches;
  }

  private async loadSourceFailures(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    identity: DeadLetterGroupIdentity,
  ): Promise<SourceQueueJob[]> {
    const matches: SourceQueueJob[] = [];
    // Grupo unico: o operador esta esperando a resposta de UMA resolucao. Uma
    // varredura incompleta aqui responderia "esse grupo nao tem falha fonte"
    // sem ter olhado a fila inteira, entao o estouro continua sendo erro.
    await this.scanSourceFailures(
      queue,
      identity.sourceQueue,
      (job, data) => {
        if (this.identityFromData(data).groupKey === identity.groupKey) {
          matches.push(job);
        }
      },
      { budgetMs: SOURCE_FAILURE_SCAN_BUDGET_MS, onBudgetExhausted: 'throw' },
    );
    this.assertSingleSourceFailure(matches);
    return matches;
  }

  /**
   * Varredura unica da lista de falhas, compartilhada pela busca de um grupo e
   * pela indexacao de um lote. O ID do job fonte e um sha256 truncado, entao
   * nao ha lookup: so varredura.
   */
  private async scanSourceFailures(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    sourceQueue: BackgroundSourceQueueName,
    visit: (job: SourceQueueJob, data: DeadLetterJobData) => void,
    options: {
      budgetMs: number;
      onBudgetExhausted: 'throw' | 'stop';
    },
  ): Promise<{ budgetExhausted: boolean }> {
    const deadline = Date.now() + options.budgetMs;
    let start = 0;
    for (;;) {
      const jobs = await queue.getJobs(
        ['failed'],
        start,
        start + DEAD_LETTER_SCAN_PAGE_SIZE - 1,
        true,
      );
      for (const job of jobs) {
        // `getJobs(['failed'])` ja veio do zset de falhas. Reconferir estado
        // por job varrido custava uma ida ao Redis para cada falha da fila; o
        // estado so precisa valer no instante da remocao, e e la que ele e
        // reconferido.
        visit(job, deadLetterDataFromFailedJob(job, undefined, sourceQueue));
      }
      if (jobs.length < DEAD_LETTER_SCAN_PAGE_SIZE) {
        return { budgetExhausted: false };
      }
      start += jobs.length;
      if (Date.now() >= deadline) {
        if (options.onBudgetExhausted === 'throw') {
          throw new ConflictException(
            'Fila de falhas excede o limite seguro de resolucao',
          );
        }
        return { budgetExhausted: true };
      }
    }
  }

  private assertSingleSourceFailure(matches: readonly SourceQueueJob[]): void {
    const sourceIds = new Set(matches.map((job) => String(job.id)));
    if (sourceIds.size > 1) {
      throw new ConflictException(
        'Colisao defensiva na identidade sanitizada do job fonte',
      );
    }
  }

  /**
   * Um lote paga UMA varredura por fila de origem, nao uma por grupo. O indice
   * e montado antes dos locks: uma falha que chegue depois dele nao e removida
   * agora, mas o tombstone terminal ja gravado faz o reconciliador remove-la na
   * proxima passada, entao a divergencia se fecha sozinha em 60 segundos.
   */
  private async indexBatchSourceFailures(
    entries: readonly DeadLetterBatchEntry[],
  ): Promise<{
    index: Map<string, SourceQueueJob[]>;
    budgetExhausted: boolean;
  }> {
    const index = new Map<string, SourceQueueJob[]>();
    const sourceQueues = new Set(
      entries.map((entry) => entry.identity.sourceQueue),
    );
    let budgetExhausted = false;
    for (const sourceQueue of sourceQueues) {
      const queue = this.sourceQueue(sourceQueue);
      // Estourar o orcamento NAO derruba o lote, pela mesma razao que ja vale
      // para a selecao: recusar a janela inteira deixaria a fila grande — o
      // caso que o lote existe para resolver — sem nenhuma saida. Um indice
      // parcial tem exatamente a consequencia de uma falha que chegasse depois
      // dele: o tombstone terminal ja gravado faz o reconciliador remover a
      // falha fonte na proxima passada. O relatorio diz que isso aconteceu.
      const scan = await this.scanSourceFailures(
        queue,
        sourceQueue,
        (job, data) => {
          const groupKey = this.identityFromData(data).groupKey;
          const bucket = index.get(groupKey);
          if (bucket) bucket.push(job);
          else index.set(groupKey, [job]);
        },
        {
          budgetMs: BATCH_SOURCE_FAILURE_SCAN_BUDGET_MS,
          onBudgetExhausted: 'stop',
        },
      );
      budgetExhausted ||= scan.budgetExhausted;
      /* JOGAR FORA a varredura parcial seria pior: o indice ja tem as falhas
         pareadas do pedaco varrido, e descarta-las mandaria 100% das falhas
         fonte para o reconciliador em vez de so a cauda. */
    }
    return { index, budgetExhausted };
  }

  private async resolveSourceFailures(
    operation: DeadLetterResolutionOperation,
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    identity: DeadLetterGroupIdentity,
  ): Promise<SourceQueueJob[]> {
    const index = operation.sourceFailureIndex;
    if (!index) return this.loadSourceFailures(queue, identity);
    const matches = index.get(identity.groupKey) ?? [];
    this.assertSingleSourceFailure(matches);
    return [...matches];
  }

  private summarizeDeadLetterGroup(
    identity: DeadLetterGroupIdentity,
    deadLetters: DeadLetterQueueJob[],
    sourceFailures: SourceQueueJob[],
    existing: BackgroundDeadLetterResolutionRecord | null,
  ): DeadLetterGroupSummary {
    const sourceData = sourceFailures.map((job) =>
      deadLetterDataFromFailedJob(job, undefined, identity.sourceQueue),
    );
    const envelopeData = deadLetters.map((job) => job.data);
    const knownNames = new Set<BackgroundJobName>();
    for (const name of [
      ...envelopeData.map((data) => data.sourceJobName),
      ...sourceData.map((data) => data.sourceJobName),
      existing?.sourceJobName ?? 'unknown',
    ]) {
      if (name !== 'unknown') knownNames.add(name as BackgroundJobName);
    }
    if (knownNames.size > 1) {
      throw new ConflictException(
        'Envelopes pareados divergem sobre o tipo do job fonte',
      );
    }
    const sourceJobName = [...knownNames][0] ?? 'unknown';

    const scheduledValues = new Set<string>();
    for (const value of [
      ...envelopeData.map((data) => data.scheduledAt),
      ...sourceData.map((data) => data.scheduledAt),
      existing?.scheduledAt?.toISOString() ?? null,
    ]) {
      if (typeof value === 'string') scheduledValues.add(value);
    }
    if (scheduledValues.size > 1) {
      throw new ConflictException(
        'Envelopes pareados divergem sobre o instante logico',
      );
    }
    const scheduledAt = [...scheduledValues][0] ?? null;

    const items = new Map<
      string,
      {
        deadLetterId: string;
        schemaVersion: number;
        sourceJobName: string;
        observed: boolean;
      }
    >();
    const putItem = (item: {
      deadLetterId: string;
      schemaVersion: number;
      sourceJobName: string;
      observed: boolean;
    }) => {
      const previous = items.get(item.deadLetterId);
      items.set(item.deadLetterId, {
        ...item,
        observed: Boolean(previous?.observed || item.observed),
      });
    };
    for (const item of existing?.items ?? []) {
      putItem({
        deadLetterId: item.deadLetterId,
        schemaVersion: item.schemaVersion,
        sourceJobName: item.sourceJobName,
        observed: item.observed,
      });
    }
    for (const job of deadLetters) {
      if (!job.id) continue;
      putItem({
        deadLetterId: String(job.id),
        schemaVersion: job.data.schemaVersion,
        sourceJobName: job.data.sourceJobName,
        observed: true,
      });
    }
    for (const data of sourceData) {
      const id = deadLetterJobId(data);
      putItem({
        deadLetterId: id,
        schemaVersion: data.schemaVersion,
        sourceJobName: data.sourceJobName,
        observed: false,
      });
    }
    // Montar o ID a mao esquecia o prefixo de fila e produzia um ID que nao
    // existe para filas de lane: o fence cercava uma chave, a DLQ guardava
    // outra. A derivacao aqui e a MESMA usada na enumeracao do grupo.
    const legacyUnknownId = deadLetterIdFor(identity, 'unknown');
    if (!items.has(legacyUnknownId)) {
      putItem({
        deadLetterId: legacyUnknownId,
        schemaVersion: 1,
        sourceJobName: 'unknown',
        observed: false,
      });
    }

    return {
      ...identity,
      sourceJobName,
      scheduledAt,
      deadLetters,
      sourceFailures,
      items: [...items.values()].sort((left, right) =>
        left.deadLetterId.localeCompare(right.deadLetterId),
      ),
    };
  }

  private deadLetterGroupScopeRevision(
    summary: DeadLetterGroupSummary,
  ): string {
    const deadLetters = summary.deadLetters
      .map((job) => ({
        id: String(job.id),
        schemaVersion: job.data.schemaVersion,
        sourceJobName: job.data.sourceJobName,
        scheduledAt: job.data.scheduledAt ?? null,
        failedAt: job.data.failedAt,
        errorFingerprint: job.data.errorFingerprint,
      }))
      .sort((left, right) => left.id.localeCompare(right.id));
    const sourceFailures = summary.sourceFailures
      .map((job) => {
        const data = deadLetterDataFromFailedJob(
          job,
          undefined,
          summary.sourceQueue,
        );
        return {
          jobRef: this.hash(String(job.id)).slice(0, 24),
          schemaVersion: data.schemaVersion,
          sourceJobName: data.sourceJobName,
          scheduledAt: data.scheduledAt ?? null,
          attempts: data.attempts,
          errorFingerprint: data.errorFingerprint,
        };
      })
      .sort((left, right) => left.jobRef.localeCompare(right.jobRef));

    return this.hash(
      JSON.stringify({
        groupKey: summary.groupKey,
        deadLetters,
        sourceFailures,
      }),
    );
  }

  private assertDiscardScopeExpectation(
    request: DiscardDeadLetterRequest,
    groupKey: string,
    currentScopeRevision: string | null,
  ): void {
    if (
      request.expectedGroupKey !== groupKey ||
      // `null` so chega pelo lote, onde nao existe retrato aprovado por grupo.
      // O grupo continua sendo cercado pelo groupKey selecionado.
      (currentScopeRevision !== null &&
        request.expectedScopeRevision !== currentScopeRevision)
    ) {
      throw new ConflictException(
        'O escopo da DLQ mudou; atualize o preview antes de confirmar',
      );
    }
  }

  /**
   * O que o operador aprovou no lote foi uma TAREFA DE ORIGEM, nao um retrato
   * de grupo. Este e o contrato equivalente: dentro do lock, antes de journal,
   * fence ou remocao, o grupo tem de ser exatamente da tarefa declarada.
   */
  private assertBatchScopeExpectation(
    scope: DeadLetterBatchScope,
    summary: DeadLetterGroupSummary,
  ): void {
    if (summary.sourceJobName !== scope.sourceJobName) {
      throw new ConflictException(
        'O grupo nao pertence a tarefa de origem declarada no lote',
      );
    }
    if (
      scope.sourceQueue !== null &&
      summary.sourceQueue !== scope.sourceQueue
    ) {
      throw new ConflictException(
        'O grupo nao pertence a fila de origem declarada no lote',
      );
    }
    if (scope.attempts !== null && summary.attempts !== scope.attempts) {
      throw new ConflictException(
        'O grupo nao tem o numero de tentativas declarado no lote',
      );
    }
  }

  private assertRedriveable(summary: DeadLetterGroupSummary): void {
    if (summary.sourceJobName === 'unknown') {
      throw new ForbiddenException('Job desconhecido nao pode ser refeito');
    }
    const scheduledAt = summary.scheduledAt
      ? this.parseCanonicalTimestamp(summary.scheduledAt)
      : null;
    if (
      isBackgroundJobSlotBased(summary.sourceJobName) &&
      scheduledAt === null
    ) {
      throw new ForbiddenException(
        'Job temporal sem instante logico nao pode ser refeito',
      );
    }
    if (
      !BACKGROUND_JOB_DEFINITIONS.some(
        (candidate) => candidate.name === summary.sourceJobName,
      )
    ) {
      throw new ForbiddenException('Job desconhecido nao pode ser refeito');
    }
  }

  private async enqueueRedrive(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    resolution: BackgroundDeadLetterResolutionRecord,
  ): Promise<void> {
    const sourceJobName = resolution.sourceJobName as BackgroundJobName | null;
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (candidate) => candidate.name === sourceJobName,
    );
    if (!sourceJobName || !definition || !resolution.redriveJobId) {
      throw new ConflictException('Journal de redrive incompleto');
    }
    const scheduledAt = resolution.scheduledAt?.getTime() ?? null;
    const sourceJob = await queue.add(
      sourceJobName,
      {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt: resolution.scheduledAt?.toISOString() ?? null,
      },
      {
        ...this.jobOptions(definition.priority),
        jobId: resolution.redriveJobId,
        removeOnComplete: {
          age: REDRIVE_TOMBSTONE_TTL_MS / 1_000,
          count: 1_000,
        },
        ...(scheduledAt === null ? {} : { timestamp: scheduledAt }),
      },
    );
    if ((await sourceJob.getState()) === 'failed') {
      await sourceJob.retry('failed');
    }
  }

  private async fenceDeadLetterResolution(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    resolution: BackgroundDeadLetterResolutionRecord,
    lock: DeadLetterResolutionLock,
  ): Promise<void> {
    const ids = resolution.items.map((item) => item.deadLetterId);
    const terminalKeys = ids.map((id) => this.resolutionTombstoneKey(id));
    const legacyKeys = ids.map((id) => this.redriveTombstoneKey(id));
    const marker = `${resolution.outcome.toLowerCase()}:${resolution.id}`;
    const allowedLegacyMarker = '';
    await client.eval(
      `
local count = tonumber(ARGV[1])
local marker = ARGV[2]
local ttl = tonumber(ARGV[3])
local allowed_legacy = ARGV[4]
local lock_token = ARGV[5]
if redis.call('get', KEYS[1]) ~= lock_token then
  return redis.error_reply('RESOLUTION_LOCK_LOST')
end
for index = 2, count + 1 do
  local current = redis.call('get', KEYS[index])
  if current and current ~= marker then
    return redis.error_reply('TERMINAL_RESOLUTION_CONFLICT')
  end
end
for index = count + 2, count * 2 + 1 do
  local current = redis.call('get', KEYS[index])
  if current and current ~= marker and current ~= allowed_legacy then
    return redis.error_reply('LEGACY_RESOLUTION_CONFLICT')
  end
end
for index = 1, count do
  redis.call('set', KEYS[index + 1], marker, 'PX', ttl)
  redis.call('set', KEYS[count + index + 1], marker, 'PX', ttl)
end
return count
`,
      1 + terminalKeys.length + legacyKeys.length,
      lock.key,
      ...terminalKeys,
      ...legacyKeys,
      String(ids.length),
      marker,
      String(REDRIVE_TOMBSTONE_TTL_MS),
      allowedLegacyMarker,
      lock.token,
    );
  }

  private async assertResolutionFenceAvailable(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    lock: DeadLetterResolutionLock,
    deadLetterIds: string[],
  ): Promise<void> {
    const terminalKeys = deadLetterIds.map((id) =>
      this.resolutionTombstoneKey(id),
    );
    const legacyKeys = deadLetterIds.map((id) => this.redriveTombstoneKey(id));
    const allowLegacyRedrive = '';
    await client.eval(
      `
local count = tonumber(ARGV[1])
local allowed_legacy = ARGV[2]
local lock_token = ARGV[3]
if redis.call('get', KEYS[1]) ~= lock_token then
  return redis.error_reply('RESOLUTION_LOCK_LOST')
end
for index = 2, count + 1 do
  if redis.call('get', KEYS[index]) then
    return redis.error_reply('TERMINAL_RESOLUTION_CONFLICT')
  end
end
for index = count + 2, count * 2 + 1 do
  local current = redis.call('get', KEYS[index])
  if current and current ~= allowed_legacy then
    return redis.error_reply('LEGACY_RESOLUTION_CONFLICT')
  end
end
return count
`,
      1 + terminalKeys.length + legacyKeys.length,
      lock.key,
      ...terminalKeys,
      ...legacyKeys,
      String(deadLetterIds.length),
      allowLegacyRedrive,
      lock.token,
    );
  }

  private async removeDeadLetterGroup(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    resolution: BackgroundDeadLetterResolutionRecord,
  ): Promise<number> {
    let removed = 0;
    for (const item of resolution.items) {
      const job = await queue.getJob(item.deadLetterId);
      if (!job) continue;
      if (!this.isDeadLetterData(job.data)) {
        throw new ConflictException('Envelope da DLQ ficou invalido');
      }
      if (this.identityFromData(job.data).groupKey !== resolution.groupKey) {
        throw new ConflictException(
          'Envelope da DLQ nao pertence ao journal de resolucao',
        );
      }
      await this.assertDeadLetterAvailable(job);
      await job.remove();
      removed += 1;
    }
    return removed;
  }

  private async removeSourceFailures(
    queue: NonNullable<BackgroundJobsService['producerQueue']>,
    identity: DeadLetterGroupIdentity,
    loaded?: readonly SourceQueueJob[],
  ): Promise<number> {
    // O grupo ja foi materializado para montar o preview; varrer de novo
    // pagaria o custo duas vezes e ainda seria menos correto: cada `remove`
    // faz LREM e desloca a janela negativa do LRANGE, entao varrer e remover
    // no mesmo caminho pula falhas que ainda nao foram visitadas.
    const jobs = loaded ?? (await this.loadSourceFailures(queue, identity));
    let removed = 0;
    for (const job of jobs) {
      if ((await job.getState()) !== 'failed') continue;
      const current = deadLetterDataFromFailedJob(
        job,
        undefined,
        identity.sourceQueue,
      );
      if (this.identityFromData(current).groupKey !== identity.groupKey) {
        continue;
      }
      await job.remove();
      removed += 1;
    }
    return removed;
  }

  private async assertDeadLetterAvailable(job: DeadLetterQueueJob) {
    const state = await job.getState();
    if (
      !DEAD_LETTER_AVAILABLE_STATES.includes(
        state as (typeof DEAD_LETTER_AVAILABLE_STATES)[number],
      )
    ) {
      throw new ConflictException('Dead letter nao esta disponivel');
    }
  }

  private assertResolutionCompatible(
    resolution: BackgroundDeadLetterResolutionRecord,
    outcome: BackgroundDeadLetterResolutionOutcome,
  ): void {
    if (resolution.outcome !== outcome) {
      throw new ConflictException(
        'O grupo da DLQ ja possui outra decisao terminal',
      );
    }
  }

  private assertResolutionIdentity(
    resolution: BackgroundDeadLetterResolutionRecord,
    summary: DeadLetterGroupSummary,
  ): void {
    if (
      resolution.groupKey !== summary.groupKey ||
      resolution.sourceQueue !== summary.sourceQueue ||
      resolution.sourceJobRef !== summary.sourceJobRef ||
      resolution.attempts !== summary.attempts
    ) {
      throw new ConflictException(
        'O journal nao corresponde a identidade atual da DLQ',
      );
    }
  }

  private isSafeRequestedScopeExpansion(
    resolution: BackgroundDeadLetterResolutionRecord,
    summary: DeadLetterGroupSummary,
  ): boolean {
    const recordedById = new Map(
      resolution.items.map((item) => [item.deadLetterId, item]),
    );
    const currentById = new Map(
      summary.deadLetters.map((job) => [String(job.id), job]),
    );
    const observedIds = new Set(
      resolution.items
        .filter((item) => item.observed)
        .map((item) => item.deadLetterId),
    );

    // Retomamos apenas crescimento monotono por IDs que a decisao original ja
    // cercaria preventivamente. Remocao, troca de metadados ou nova falha fonte
    // continuam exigindo intervencao explicita.
    if (summary.sourceFailures.length !== resolution.observedSourceCount) {
      return false;
    }
    if ([...observedIds].some((id) => !currentById.has(id))) return false;
    for (const [id, job] of currentById) {
      const recorded = recordedById.get(id);
      if (
        !recorded ||
        recorded.schemaVersion !== job.data.schemaVersion ||
        recorded.sourceJobName !== job.data.sourceJobName
      ) {
        return false;
      }
    }

    const originalObservedSummary: DeadLetterGroupSummary = {
      ...summary,
      deadLetters: summary.deadLetters.filter((job) =>
        observedIds.has(String(job.id)),
      ),
    };
    return (
      this.deadLetterGroupScopeRevision(originalObservedSummary) ===
      resolution.scopeRevision
    );
  }

  private assertResolutionItems(
    resolution: BackgroundDeadLetterResolutionRecord,
    items: DeadLetterGroupSummary['items'],
  ): void {
    const recorded = new Map(
      resolution.items.map((item) => [item.deadLetterId, item]),
    );
    if (
      items.some((item) => {
        const persisted = recorded.get(item.deadLetterId);
        return (
          !persisted ||
          persisted.schemaVersion !== item.schemaVersion ||
          persisted.sourceJobName !== item.sourceJobName ||
          (item.observed && !persisted.observed)
        );
      })
    ) {
      throw new ConflictException(
        'Um envelope da DLQ pertence a outra resolucao',
      );
    }
  }

  private async withDeadLetterResolutionLock<T>(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    groupKey: string,
    operation: (lock: DeadLetterResolutionLock) => Promise<T>,
  ): Promise<T> {
    const lockToken = randomUUID();
    const lockKey = `${this.queuePrefix()}:ops:resolution:lock-v1:${groupKey}`;
    const acquired = await client.set(
      lockKey,
      lockToken,
      'PX',
      DEAD_LETTER_RESOLUTION_LOCK_TTL_MS,
      'NX',
    );
    if (acquired !== 'OK') {
      throw new ConflictException('Resolucao da DLQ ja esta em andamento');
    }

    let ownershipLost = false;
    const assertLockOwned = async () => {
      if (ownershipLost || (await client.get(lockKey)) !== lockToken) {
        ownershipLost = true;
        throw new ServiceUnavailableException(
          'A posse do lock da resolucao da DLQ foi perdida',
        );
      }
    };
    const renewal = setInterval(() => {
      void client
        .eval(
          `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0
`,
          1,
          lockKey,
          lockToken,
          String(DEAD_LETTER_RESOLUTION_LOCK_TTL_MS),
        )
        .then((result) => {
          if (Number(result) !== 1) {
            ownershipLost = true;
            this.reportInfrastructureError(
              'dead-letter-resolution-lock-renewal',
              new Error('lock ownership lost'),
            );
          }
        })
        .catch((error: unknown) => {
          ownershipLost = true;
          this.reportInfrastructureError(
            'dead-letter-resolution-lock-renewal',
            error,
          );
        });
    }, DEAD_LETTER_RESOLUTION_LOCK_RENEW_MS);
    renewal.unref?.();

    try {
      return await operation({
        key: lockKey,
        token: lockToken,
        assertOwned: assertLockOwned,
      });
    } finally {
      clearInterval(renewal);
      try {
        await client.eval(
          `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`,
          1,
          lockKey,
          lockToken,
        );
      } catch (error) {
        this.reportInfrastructureError(
          'dead-letter-resolution-lock-release',
          error,
        );
      }
    }
  }

  private resolutionResult(
    resolution: BackgroundDeadLetterResolutionRecord,
    alreadyResolved: boolean,
  ) {
    const completedAt =
      resolution.completedAt?.toISOString() ?? new Date().toISOString();
    const resolvedEnvelopeCount = resolution.items.filter(
      (item) => item.observed,
    ).length;
    if (resolution.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE) {
      return {
        redriven: true,
        alreadyResolved,
        resolutionId: resolution.id,
        sourceJobName: resolution.sourceJobName,
        redriveJobId: resolution.redriveJobId,
        resolvedEnvelopeCount,
        // O runbook exige envelopes e falhas fonte separados tambem no
        // reprocessamento, nao so no descarte.
        removedDeadLetterCount: resolution.removedDeadLetterCount,
        removedSourceCount: resolution.removedSourceCount,
        queuedAt: completedAt,
      };
    }
    return {
      discarded: true,
      alreadyResolved,
      resolutionId: resolution.id,
      category: resolution.category,
      resolvedEnvelopeCount,
      removedDeadLetterCount: resolution.removedDeadLetterCount,
      removedSourceCount: resolution.removedSourceCount,
      completedAt,
    };
  }

  private async resolveDeadLetterBatch(
    operation: DeadLetterBatchOperation,
  ): Promise<DeadLetterBatchReport> {
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) {
      throw new ServiceUnavailableException('Filas indisponiveis');
    }
    const action =
      operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
        ? 'REDRIVE'
        : 'DISCARD';
    const { scope, limit } = this.validateBatchRequest(
      operation.request,
      action,
    );
    const selection = await this.selectDeadLetterBatchGroups(
      deadLetterQueue,
      operation.request,
      scope,
      limit,
    );
    const sourceFailures = await this.indexBatchSourceFailures(
      selection.entries,
    );
    const items = await this.runDeadLetterBatch(selection.entries, (entry) =>
      this.resolveBatchEntry(operation, scope, sourceFailures.index, entry),
    );
    return this.buildBatchReport(
      operation,
      scope,
      limit,
      selection,
      items,
      sourceFailures.budgetExhausted,
    );
  }

  private validateBatchRequest(
    request: DeadLetterBatchRequestBase,
    action: 'REDRIVE' | 'DISCARD',
  ): { scope: DeadLetterBatchScope; limit: number } {
    // A confirmacao amarra o operador a TAREFA que ele decidiu no inventario.
    // Ela nao pode ser o ID de um envelope: em lote o conjunto exato e
    // dinamico, e digitar 200 IDs nao e confirmacao, e cerimonia.
    if (request.confirmation !== `${action}-BATCH:${request.sourceJobName}`) {
      throw new ForbiddenException('Confirmacao de lote invalida');
    }
    this.assertResolutionReason(request.reason, action);
    if (!DEAD_LETTER_SOURCE_JOB_NAMES.includes(request.sourceJobName)) {
      throw new ForbiddenException('Tarefa de origem invalida no lote');
    }
    if (action === 'REDRIVE' && request.sourceJobName === 'unknown') {
      throw new ForbiddenException('Job desconhecido nao pode ser refeito');
    }
    const limit = request.limit;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > DEAD_LETTER_BATCH_MAX_GROUPS
    ) {
      throw new ForbiddenException(
        `Limite do lote fora do teto de ${DEAD_LETTER_BATCH_MAX_GROUPS} grupos`,
      );
    }
    const sourceQueue = request.sourceQueue ?? null;
    if (sourceQueue !== null && !isBackgroundSourceQueueName(sourceQueue)) {
      throw new ForbiddenException('Fila de origem invalida no lote');
    }
    const attempts = request.attempts ?? null;
    if (
      attempts !== null &&
      (!Number.isSafeInteger(attempts) || attempts < 0 || attempts > 1_000)
    ) {
      throw new ForbiddenException('Tentativas invalidas no lote');
    }
    const identities = request.deadLetterJobIds ?? null;
    if (
      identities !== null &&
      (identities.length === 0 ||
        identities.length > DEAD_LETTER_BATCH_MAX_GROUPS)
    ) {
      throw new ForbiddenException(
        `Lista de identidades fora do teto de ${DEAD_LETTER_BATCH_MAX_GROUPS} itens`,
      );
    }
    return {
      scope: { sourceJobName: request.sourceJobName, sourceQueue, attempts },
      limit,
    };
  }

  /**
   * Seleciona ate `limit` GRUPOS distintos. Envelopes do mesmo grupo colapsam
   * numa decisao so — e assim que o par legado v1/v2 sempre foi resolvido, e
   * repetir o grupo no lote so geraria `alreadyResolved` redundante.
   */
  private async selectDeadLetterBatchGroups(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    request: DeadLetterBatchRequestBase,
    scope: DeadLetterBatchScope,
    limit: number,
  ): Promise<DeadLetterBatchSelection> {
    const entries = new Map<string, DeadLetterBatchEntry>();
    const rejected: Array<{ deadLetterJobId: string; reason: string }> = [];
    const identities = request.deadLetterJobIds ?? null;

    if (identities) {
      let truncatedByLimit = false;
      const seen = new Set<string>();
      for (const raw of identities) {
        if (entries.size >= limit) {
          truncatedByLimit = true;
          break;
        }
        const candidate = typeof raw === 'string' ? raw.trim() : '';
        if (!/^dlq-[A-Za-z0-9_-]{10,180}$/.test(candidate)) {
          rejected.push({
            deadLetterJobId: candidate.slice(0, 200),
            reason: 'Identidade fora do formato da DLQ',
          });
          continue;
        }
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        const entry = await this.batchEntryForIdentity(queue, candidate);
        if (!entry) {
          rejected.push({
            deadLetterJobId: candidate,
            reason: 'Dead letter nao encontrada',
          });
          continue;
        }
        if (!this.matchesBatchScope(entry, scope)) {
          rejected.push({
            deadLetterJobId: candidate,
            reason: 'Envelope fora do escopo declarado no lote',
          });
          continue;
        }
        if (!entries.has(entry.identity.groupKey)) {
          entries.set(entry.identity.groupKey, entry);
        }
      }
      return {
        mode: 'identities',
        entries: [...entries.values()],
        rejected,
        scannedEnvelopes: identities.length,
        truncatedByLimit,
        scanExhausted: true,
        scanBudgetExhausted: false,
      };
    }

    const deadline = Date.now() + DEAD_LETTER_BATCH_SELECTION_BUDGET_MS;
    let start = 0;
    let scannedEnvelopes = 0;
    let truncatedByLimit = false;
    let scanExhausted = false;
    let scanBudgetExhausted = false;
    for (;;) {
      const jobs = await queue.getJobs(
        [...DEAD_LETTER_STATES],
        start,
        start + DEAD_LETTER_SCAN_PAGE_SIZE - 1,
        true,
      );
      scannedEnvelopes += jobs.length;
      for (const job of jobs) {
        if (entries.size >= limit) {
          truncatedByLimit = true;
          break;
        }
        if (!job.id || !this.isDeadLetterData(job.data)) continue;
        const entry: DeadLetterBatchEntry = {
          deadLetterJobId: String(job.id),
          identity: this.identityFromData(job.data),
          sourceJobName: job.data.sourceJobName,
        };
        if (!this.matchesBatchScope(entry, scope)) continue;
        if (entries.has(entry.identity.groupKey)) continue;
        entries.set(entry.identity.groupKey, entry);
      }
      if (truncatedByLimit) break;
      if (jobs.length < DEAD_LETTER_SCAN_PAGE_SIZE) {
        scanExhausted = true;
        break;
      }
      start += jobs.length;
      if (Date.now() >= deadline) {
        scanBudgetExhausted = true;
        break;
      }
    }

    return {
      mode: 'filter',
      entries: [...entries.values()],
      rejected,
      scannedEnvelopes,
      truncatedByLimit,
      scanExhausted,
      scanBudgetExhausted,
    };
  }

  private async batchEntryForIdentity(
    queue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    deadLetterJobId: string,
  ): Promise<DeadLetterBatchEntry | null> {
    const job = await queue.getJob(deadLetterJobId);
    if (job && this.isDeadLetterData(job.data)) {
      return {
        deadLetterJobId,
        identity: this.identityFromData(job.data),
        sourceJobName: job.data.sourceJobName,
      };
    }
    // O envelope pode ter sumido porque ESTE lote ja rodou. O journal ainda
    // responde por ele, e reexecutar precisa devolver `alreadyResolved` em vez
    // de "nao encontrada" — e o que torna o comando repetivel sem medo.
    const existing = await this.resolutions.findByDeadLetterId(deadLetterJobId);
    if (!existing) return null;
    const sourceJobName = existing.sourceJobName;
    return {
      deadLetterJobId,
      identity: this.identityFromResolution(existing),
      sourceJobName: DEAD_LETTER_SOURCE_JOB_NAMES.includes(
        sourceJobName as BackgroundJobName,
      )
        ? (sourceJobName as BackgroundJobName)
        : 'unknown',
    };
  }

  private matchesBatchScope(
    entry: DeadLetterBatchEntry,
    scope: DeadLetterBatchScope,
  ): boolean {
    return (
      entry.sourceJobName === scope.sourceJobName &&
      (scope.sourceQueue === null ||
        entry.identity.sourceQueue === scope.sourceQueue) &&
      (scope.attempts === null || entry.identity.attempts === scope.attempts)
    );
  }

  /**
   * Concorrencia fixa e pequena: cada grupo abre lock, journal e fence
   * proprios, e disparar a selecao inteira de uma vez trocaria o gargalo do
   * throttle por um gargalo de Redis e Postgres.
   */
  private async runDeadLetterBatch(
    entries: readonly DeadLetterBatchEntry[],
    run: (entry: DeadLetterBatchEntry) => Promise<DeadLetterBatchItemReport>,
  ): Promise<DeadLetterBatchItemReport[]> {
    const results = new Array<DeadLetterBatchItemReport>(entries.length);
    let cursor = 0;
    const lanes = Math.max(
      Math.min(DEAD_LETTER_BATCH_CONCURRENCY, entries.length),
      0,
    );
    await Promise.all(
      Array.from({ length: lanes }, async () => {
        for (;;) {
          const index = cursor;
          cursor += 1;
          const entry = entries[index];
          if (!entry) return;
          results[index] = await run(entry);
        }
      }),
    );
    return results;
  }

  /**
   * Isolamento por grupo: um grupo que falha vira uma linha do relatorio, nao
   * o fim do lote. Sem isso, um unico 409 de escopo no meio de 200 grupos
   * devolveria a fila inteira ao operador sem dizer o que ja foi feito.
   */
  private async resolveBatchEntry(
    operation: DeadLetterBatchOperation,
    scope: DeadLetterBatchScope,
    sourceFailureIndex: ReadonlyMap<string, SourceQueueJob[]>,
    entry: DeadLetterBatchEntry,
  ): Promise<DeadLetterBatchItemReport> {
    const identified = {
      deadLetterJobId: entry.deadLetterJobId,
      groupKey: entry.identity.groupKey,
      sourceJobName: entry.sourceJobName,
      sourceQueue: entry.identity.sourceQueue,
      attempts: entry.identity.attempts,
    };
    try {
      const result = await this.resolveBatchItemGroup(
        operation,
        scope,
        sourceFailureIndex,
        entry,
      );
      return {
        ...identified,
        status: result.alreadyResolved ? 'ALREADY_RESOLVED' : 'RESOLVED',
        resolutionId: result.resolutionId,
        redriveJobId:
          'redriveJobId' in result ? (result.redriveJobId ?? null) : null,
        resolvedEnvelopeCount: result.resolvedEnvelopeCount,
        removedDeadLetterCount: result.removedDeadLetterCount,
        removedSourceCount: result.removedSourceCount,
        failureType: null,
        failureStatus: null,
        failureReason: null,
      };
    } catch (error) {
      return {
        ...identified,
        status: 'FAILED',
        resolutionId: null,
        redriveJobId: null,
        resolvedEnvelopeCount: 0,
        removedDeadLetterCount: 0,
        removedSourceCount: 0,
        ...this.batchFailure(error),
      };
    }
  }

  private async resolveBatchItemGroup(
    operation: DeadLetterBatchOperation,
    batch: DeadLetterBatchScope,
    sourceFailureIndex: ReadonlyMap<string, SourceQueueJob[]>,
    entry: DeadLetterBatchEntry,
  ) {
    if (operation.outcome === BackgroundDeadLetterResolutionOutcome.DISCARD) {
      const request: DiscardDeadLetterRequest = {
        deadLetterJobId: entry.deadLetterJobId,
        confirmation: `DISCARD:${entry.deadLetterJobId}`,
        expectedGroupKey: entry.identity.groupKey,
        expectedScopeRevision: null,
        reason: operation.request.reason,
        category: operation.request.category,
        actor: operation.request.actor,
      };
      this.validateResolutionRequest(request, 'DISCARD', true);
      return this.resolveDeadLetter({
        outcome: BackgroundDeadLetterResolutionOutcome.DISCARD,
        request,
        batch,
        sourceFailureIndex,
      });
    }
    const request: RedriveRequest = {
      deadLetterJobId: entry.deadLetterJobId,
      confirmation: `REDRIVE:${entry.deadLetterJobId}`,
      reason: operation.request.reason,
      actor: operation.request.actor,
    };
    this.validateResolutionRequest(request, 'REDRIVE', true);
    return this.resolveDeadLetter({
      outcome: BackgroundDeadLetterResolutionOutcome.REDRIVE,
      request,
      batch,
      sourceFailureIndex,
    });
  }

  /** Motivo legivel e limitado; nunca payload, stack nem dado de tenant. */
  private batchFailure(error: unknown): {
    failureType: string;
    failureStatus: number | null;
    failureReason: string;
  } {
    const descriptor = safeErrorDescriptor(error);
    const opaque = `Falha nao classificada (fingerprint ${descriptor.errorFingerprint.slice(0, 16)})`;
    if (!(error instanceof HttpException)) {
      return {
        failureType: descriptor.errorType,
        failureStatus: null,
        failureReason: opaque,
      };
    }
    const response: unknown = error.getResponse();
    const message =
      typeof response === 'string'
        ? response
        : (response as { message?: unknown } | null)?.message;
    const usable =
      typeof message === 'string' &&
      message.length > 0 &&
      message.length <= 200 &&
      !this.hasControlCharacter(message);
    return {
      failureType: descriptor.errorType,
      failureStatus: error.getStatus(),
      failureReason: usable ? message : opaque,
    };
  }

  private buildBatchReport(
    operation: DeadLetterBatchOperation,
    scope: DeadLetterBatchScope,
    limit: number,
    selection: DeadLetterBatchSelection,
    items: DeadLetterBatchItemReport[],
    sourceScanBudgetExhausted: boolean,
  ): DeadLetterBatchReport {
    const category =
      operation.outcome === BackgroundDeadLetterResolutionOutcome.DISCARD
        ? operation.request.category
        : null;
    const totals = this.emptyBatchTotals();
    const byJob: Record<string, DeadLetterBatchJobTotals> = {};
    const byCategory: Record<string, number> = {};
    const failures: Record<string, number> = {};

    for (const item of items) {
      const job = (byJob[item.sourceJobName] ??= this.emptyBatchTotals());
      for (const bucket of [totals, job]) {
        bucket.groups += 1;
        bucket.resolvedEnvelopeCount += item.resolvedEnvelopeCount;
        bucket.removedDeadLetterCount += item.removedDeadLetterCount;
        bucket.removedSourceCount += item.removedSourceCount;
        if (item.status === 'RESOLVED') bucket.resolved += 1;
        else if (item.status === 'ALREADY_RESOLVED')
          bucket.alreadyResolved += 1;
        else bucket.failed += 1;
      }
      if (item.status === 'FAILED') {
        const reason = item.failureReason ?? 'Falha nao classificada';
        failures[reason] = (failures[reason] ?? 0) + 1;
      } else if (category) {
        byCategory[category] = (byCategory[category] ?? 0) + 1;
      }
    }

    const report: DeadLetterBatchReport = {
      outcome:
        operation.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
          ? 'REDRIVE'
          : 'DISCARD',
      sourceJobName: scope.sourceJobName,
      sourceQueue: scope.sourceQueue,
      attempts: scope.attempts,
      category,
      limit,
      selection: {
        mode: selection.mode,
        scannedEnvelopes: selection.scannedEnvelopes,
        selectedGroups: selection.entries.length,
        truncatedByLimit: selection.truncatedByLimit,
        scanExhausted: selection.scanExhausted,
        scanBudgetExhausted: selection.scanBudgetExhausted,
        sourceScanBudgetExhausted,
        rejected: selection.rejected,
      },
      totals,
      byCategory,
      byJob,
      failures,
      items,
      completedAt: new Date().toISOString(),
    };

    this.logger.warn(
      JSON.stringify({
        event: 'background_job_dead_letter_batch_resolved',
        outcome: report.outcome,
        job: report.sourceJobName,
        category,
        selectionMode: report.selection.mode,
        selectedGroups: report.selection.selectedGroups,
        resolved: totals.resolved,
        alreadyResolved: totals.alreadyResolved,
        failed: totals.failed,
        removedDeadLetterCount: totals.removedDeadLetterCount,
        removedSourceCount: totals.removedSourceCount,
        truncatedByLimit: report.selection.truncatedByLimit,
        sourceScanBudgetExhausted: report.selection.sourceScanBudgetExhausted,
      }),
    );
    return report;
  }

  private emptyBatchTotals(): DeadLetterBatchJobTotals {
    return {
      groups: 0,
      resolved: 0,
      alreadyResolved: 0,
      failed: 0,
      resolvedEnvelopeCount: 0,
      removedDeadLetterCount: 0,
      removedSourceCount: 0,
    };
  }

  private logDeadLetterResolution(
    resolution: BackgroundDeadLetterResolutionRecord,
  ): void {
    this.logger.warn(
      JSON.stringify({
        event:
          resolution.outcome === BackgroundDeadLetterResolutionOutcome.REDRIVE
            ? 'background_job_redriven'
            : 'background_job_dead_letter_discarded',
        job: resolution.sourceJobName ?? 'unknown',
        executionRef: resolution.sourceJobRef,
        resolutionRef: this.hash(resolution.id).slice(0, 24),
        resolvedEnvelopeCount: resolution.items.filter((item) => item.observed)
          .length,
      }),
    );
  }

  private requestSchedulerSync(): void {
    if (
      this.closing ||
      !this.ownsSchedulers() ||
      !this.producerQueue ||
      this.schedulerSync
    ) {
      return;
    }
    this.schedulerSync = this.syncSchedulers()
      .catch(() => undefined)
      .finally(() => {
        this.schedulerSync = null;
      });
  }

  private async syncSchedulers(): Promise<void> {
    if (!this.ownsSchedulers()) return;
    const queues = this.availableProducerQueues();
    if (queues.size === 0) return;

    try {
      for (const definition of BACKGROUND_JOB_DEFINITIONS) {
        const enabled = this.isDefinitionEnabled(definition);
        const ownerQueueName = queueNameForDefinition(
          definition,
          this.topology,
        );
        for (const [queueName, queue] of queues) {
          if (!enabled || queueName !== ownerQueueName) {
            await queue.removeJobScheduler(definition.schedulerId);
            continue;
          }

          const every = this.config.get<number>(
            definition.intervalConfigKey,
            definition.defaultIntervalMs,
          );
          await queue.upsertJobScheduler(
            definition.schedulerId,
            { every },
            {
              name: definition.name,
              data: {
                schemaVersion: 2,
                source: 'job-scheduler',
                schedulerId: definition.schedulerId,
              },
              opts: this.jobOptions(definition.priority),
            },
          );
        }
      }
      this.schedulersSyncedAt = new Date();
      this.producerState = 'up';
      void this.observability.refreshNow();
      this.logger.log(
        `Background schedulers sincronizados topology=${this.topology} queueCount=${queues.size}`,
      );
    } catch (error) {
      this.producerState = 'down';
      this.reportInfrastructureError('scheduler-sync', error);
      throw error;
    }
  }

  private onJobFailed(
    job: Job<BackgroundJobData, BackgroundJobResult> | undefined,
    error: Error,
    sourceQueue: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
  ): void {
    if (!job) {
      this.reportInfrastructureError('job-failed-without-context', error);
      return;
    }

    const maxAttempts = job.opts.attempts ?? 1;
    const finalFailure = job.attemptsMade >= maxAttempts;
    const failureEnvelope = deadLetterData(job, error, new Date(), sourceQueue);
    const errorDescriptor = safeErrorDescriptor(error);
    this.logger.error(
      JSON.stringify({
        event: finalFailure
          ? 'background_job_exhausted'
          : 'background_job_retrying',
        job: failureEnvelope.sourceJobName,
        executionRef: this.executionRef(job),
        attempts: job.attemptsMade,
        maxAttempts,
        ...errorDescriptor,
      }),
    );

    if (!finalFailure || !this.deadLetterQueue) return;
    void this.writeFinalFailureToDeadLetter(job, failureEnvelope).catch(
      (dlqError: unknown) =>
        this.reportInfrastructureError('dead-letter-write', dlqError),
    );
  }

  private async writeFinalFailureToDeadLetter(
    sourceJob: Job<BackgroundJobData, BackgroundJobResult>,
    data: DeadLetterJobData,
  ): Promise<void> {
    const deadLetterQueue = this.deadLetterQueue;
    if (!deadLetterQueue) return;
    const client = backgroundJobsRedisOps(await deadLetterQueue.client);
    const jobId = deadLetterJobId(data);
    if (
      await this.cleanupRedrivenFailure(
        client,
        sourceJob,
        deadLetterQueue,
        jobId,
      )
    ) {
      return;
    }

    await deadLetterQueue.add('background.dead-letter', data, { jobId });
    // O fence pode ser confirmado enquanto o add BullMQ esta em voo. A
    // segunda leitura transforma essa corrida em limpeza idempotente.
    if (
      await this.cleanupRedrivenFailure(
        client,
        sourceJob,
        deadLetterQueue,
        jobId,
      )
    ) {
      return;
    }
    this.logger.error(
      JSON.stringify({
        event: 'background_job_dead_lettered',
        job: data.sourceJobName,
        executionRef: data.sourceJobRef,
        attempts: data.attempts,
        errorFingerprint: data.errorFingerprint,
      }),
    );
  }

  private startFailedJobReconciliation(): void {
    if (this.failedJobReconciliationTimer) return;

    this.requestFailedJobReconciliation();
    this.failedJobReconciliationTimer = setInterval(
      () => this.requestFailedJobReconciliation(),
      FAILED_JOB_RECONCILIATION_INTERVAL_MS,
    );
    this.failedJobReconciliationTimer.unref?.();
  }

  private requestFailedJobReconciliation(): void {
    if (this.closing || this.failedJobReconciliationRun) return;

    const run = this.reconcileFinalFailedJobs()
      .catch((error: unknown) =>
        this.reportInfrastructureError('dead-letter-reconciliation', error),
      )
      .finally(() => {
        if (this.failedJobReconciliationRun === run) {
          this.failedJobReconciliationRun = null;
        }
      });
    this.failedJobReconciliationRun = run;
  }

  private async reconcileFinalFailedJobs(): Promise<void> {
    const deadLetterQueue = this.deadLetterQueue;
    if (this.closing || !deadLetterQueue) return;

    // RETENCAO. A reconciliacao e a unica fonte capaz de reidratar a fila
    // inteira: ela recria um envelope para CADA job em `failed` e, depois de
    // uma drenagem, repovoaria a DLQ em um minuto. Acima do teto ela para de
    // escrever ate o operador drenar. O caminho vivo continua registrando toda
    // falha final — e ele que sustenta `deadLetterNewestAgeSeconds`, o sinal
    // de sangramento do readiness, que silenciar seria trocar acumulo por
    // cegueira.
    const deadLetterDepth = await deadLetterQueue.count();
    let budget = DEAD_LETTER_RECONCILIATION_CAPACITY - deadLetterDepth;
    // A transicao e o que interessa: repetir o aviso a cada 60s enquanto a DLQ
    // nao for drenada viraria ruido, e ruido constante deixa de ser sinal.
    if (budget <= 0 !== this.deadLetterReconciliationPaused) {
      this.deadLetterReconciliationPaused = budget <= 0;
      this.logger.warn(
        JSON.stringify({
          event: this.deadLetterReconciliationPaused
            ? 'background_job_dead_letter_reconciliation_paused'
            : 'background_job_dead_letter_reconciliation_resumed',
          deadLetterJobs: deadLetterDepth,
          capacity: DEAD_LETTER_RECONCILIATION_CAPACITY,
        }),
      );
    }
    // LIMPEZA ACIMA DO TETO. A pausa existe para nao REPOVOAR a DLQ; remover
    // uma falha que ja carrega tombstone terminal nao escreve nada nela — so
    // encolhe os dois lados. Sem esta passada, a promessa que o lote degradado
    // faz (a falha fonte que sobrou e removida na proxima passada) seria falsa
    // exatamente na condicao que PRODUZ a degradacao: uma DLQ grande. Foi o
    // que se mediu no incidente de 18-19/07: com 71.347 envelopes o
    // reconciliador ficava em zero passadas ate a drenagem terminar.
    const cleanupOnly = budget <= 0;

    const sources = this.reconciliationQueues();
    for (const [sourceQueueName, sourceQueue] of sources) {
      if (this.closing) return;
      if (!cleanupOnly && budget <= 0) return;
      budget -= await this.reconcileFinalFailedJobsForQueue(
        sourceQueueName,
        sourceQueue,
        deadLetterQueue,
        budget,
        cleanupOnly,
      );
    }
  }

  /**
   * Retorna quantos envelopes foram MATERIALIZADOS nesta passada — em modo
   * limpeza sempre zero, porque limpar nao consome orcamento de retencao.
   */
  private async reconcileFinalFailedJobsForQueue(
    sourceQueueName: BackgroundSourceQueueName,
    sourceQueue: MainQueue,
    deadLetterQueue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    budget: number,
    cleanupOnly: boolean,
  ): Promise<number> {
    const client = backgroundJobsRedisOps(await deadLetterQueue.client);
    let offset =
      sourceQueueName === BACKGROUND_QUEUE_NAME
        ? this.failedJobReconciliationOffset
        : (this.failedJobReconciliationOffsets.get(sourceQueueName) ?? 0);
    let pages = 0;
    let scanned = 0;
    let reconciled = 0;
    let cleaned = 0;

    while (pages < FAILED_JOB_RECONCILIATION_MAX_PAGES && !this.closing) {
      const pageStart = offset;
      const jobs = await sourceQueue.getJobs(
        ['failed'],
        pageStart,
        pageStart + FAILED_JOB_RECONCILIATION_PAGE_SIZE - 1,
        true,
      );
      pages += 1;
      scanned += jobs.length;

      for (const job of jobs) {
        // Em modo limpeza o orcamento ja esta negativo por definicao: usa-lo
        // como corte pararia a passada antes do primeiro job.
        if (!cleanupOnly && reconciled >= budget) break;
        if ((await job.getState()) !== 'failed') continue;

        const data = deadLetterDataFromFailedJob(
          job,
          undefined,
          sourceQueueName,
        );
        const jobId = deadLetterJobId(data);
        if (
          await this.cleanupRedrivenFailure(client, job, deadLetterQueue, jobId)
        ) {
          cleaned += 1;
          continue;
        }
        // Acima do teto a passada e SO de limpeza: a falha sem tombstone fica
        // onde esta, porque materializa-la e exatamente o que a pausa impede.
        if (cleanupOnly) continue;
        if (await deadLetterQueue.getJob(jobId)) continue;

        await deadLetterQueue.add('background.dead-letter', data, {
          // O lookup reduz escrita/log repetido; o ID continua sendo a
          // garantia atomica quando workers concorrentes observam a ausencia.
          jobId,
        });
        // Fecha a corrida em que o redrive confirma seu tombstone entre a
        // primeira leitura e a escrita deterministica na DLQ.
        if (
          await this.cleanupRedrivenFailure(client, job, deadLetterQueue, jobId)
        ) {
          cleaned += 1;
          continue;
        }
        reconciled += 1;
      }

      // Orcamento estourado no meio da pagina: sair sem avancar o cursor, para
      // que o restante dela seja retomado quando houver espaco na DLQ.
      if (!cleanupOnly && reconciled >= budget) break;

      if (jobs.length < FAILED_JOB_RECONCILIATION_PAGE_SIZE) {
        offset = 0;
        this.setFailedJobReconciliationOffset(sourceQueueName, 0);
        break;
      }

      offset = pageStart + jobs.length;
      // O cursor so avanca depois de a pagina inteira estar garantida na DLQ.
      // Em crash/erro, a pagina reaparece e os IDs deterministas deduplicam.
      this.setFailedJobReconciliationOffset(sourceQueueName, offset);
    }

    if (reconciled > 0 || cleaned > 0) {
      this.logger.warn(
        JSON.stringify({
          event: 'background_job_dead_letter_reconciled',
          scanned,
          reconciled,
          // Passada de limpeza acima do teto nao materializa nada; sem este
          // numero ela seria trabalho invisivel no log.
          cleaned,
          cleanupOnly,
          pages,
          queue: sourceQueueName,
          nextOffset: offset,
        }),
      );
    }
    return reconciled;
  }

  private ensureFailedJobsQueue(
    queueName: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
  ) {
    const producer = this.producerQueues.get(queueName);
    if (producer) return producer;
    if (queueName === BACKGROUND_QUEUE_NAME && this.producerQueue) {
      return this.producerQueue;
    }
    const existing = this.failedJobsQueues.get(queueName);
    if (existing) return existing;
    if (queueName === BACKGROUND_QUEUE_NAME && this.failedJobsQueue) {
      return this.failedJobsQueue;
    }

    const queue = this.createQueue(queueName);
    queue.on('error', (error) =>
      this.reportInfrastructureError(`failed-jobs-queue:${queueName}`, error),
    );
    this.failedJobsQueues.set(queueName, queue);
    if (queueName === BACKGROUND_QUEUE_NAME) this.failedJobsQueue = queue;
    return queue;
  }

  private createQueue(queueName: BackgroundSourceQueueName): MainQueue {
    return new Queue<
      BackgroundJobData,
      BackgroundJobResult,
      string,
      BackgroundJobData,
      BackgroundJobResult,
      string
    >(queueName, {
      connection: this.connectionOptions('producer'),
      prefix: this.queuePrefix(),
    });
  }

  private createWorker(queueName: BackgroundSourceQueueName): BackgroundWorker {
    return new Worker<BackgroundJobData, BackgroundJobResult>(
      queueName,
      (job) => this.processor.process(job),
      {
        connection: this.connectionOptions('worker'),
        prefix: this.queuePrefix(),
        concurrency: this.workerConcurrency(queueName),
        lockDuration: this.config.get<number>(
          'BACKGROUND_JOBS_LOCK_DURATION_MS',
          120_000,
        ),
        maxStalledCount: 1,
        metrics: { maxDataPoints: 24 * 60 },
      },
    );
  }

  private workerConcurrency(queueName: BackgroundSourceQueueName): number {
    if (this.topology === 'lanes' && queueName === BACKGROUND_QUEUE_NAME) {
      return 1;
    }
    const lane = Object.entries(BACKGROUND_LANE_QUEUE_NAMES).find(
      ([, name]) => name === queueName,
    )?.[0];
    const specific = lane
      ? Number(
          this.rawConfig(
            `BACKGROUND_JOBS_${lane.toUpperCase()}_CONCURRENCY`,
            '',
          ),
        )
      : Number.NaN;
    if (Number.isSafeInteger(specific) && specific > 0) {
      const allowed = laneConcurrencyWithinPool(
        specific,
        Number(
          this.config.get<number | string>('DATABASE_POOL_SIZE') ??
            process.env.DATABASE_POOL_SIZE ??
            10,
        ),
      );
      if (allowed < specific) {
        this.logger.warn(
          JSON.stringify({
            event: 'background_lane_concurrency_capped',
            lane,
            requested: specific,
            allowed,
          }),
        );
      }
      return allowed;
    }
    return this.config.get<number>('BACKGROUND_JOBS_CONCURRENCY', 3);
  }

  private availableProducerQueues(): ReadonlyMap<
    BackgroundSourceQueueName,
    MainQueue
  > {
    if (this.producerQueues.size > 0) return this.producerQueues;
    return this.producerQueue
      ? new Map([[BACKGROUND_QUEUE_NAME, this.producerQueue]])
      : new Map();
  }

  private reconciliationQueues(): ReadonlyMap<
    BackgroundSourceQueueName,
    MainQueue
  > {
    if (this.failedJobsQueues.size > 0) return this.failedJobsQueues;
    if (this.producerQueues.size > 0) return this.producerQueues;
    const queue = this.producerQueue ?? this.failedJobsQueue;
    return queue ? new Map([[BACKGROUND_QUEUE_NAME, queue]]) : new Map();
  }

  private setFailedJobReconciliationOffset(
    queueName: BackgroundSourceQueueName,
    offset: number,
  ): void {
    if (queueName === BACKGROUND_QUEUE_NAME) {
      this.failedJobReconciliationOffset = offset;
    } else {
      this.failedJobReconciliationOffsets.set(queueName, offset);
    }
  }

  private sourceQueue(queueName: BackgroundSourceQueueName): MainQueue {
    const queue =
      this.producerQueues.get(queueName) ??
      this.failedJobsQueues.get(queueName) ??
      (queueName === BACKGROUND_QUEUE_NAME
        ? (this.producerQueue ?? this.failedJobsQueue)
        : null);
    if (queue) return queue;
    if (!this.runtime.producer) {
      throw new ServiceUnavailableException('Fila de origem indisponivel');
    }
    const created = this.createQueue(queueName);
    created.on('error', (error) =>
      this.reportInfrastructureError(`source-queue:${queueName}`, error),
    );
    this.producerQueues.set(queueName, created);
    return created;
  }

  private redriveQueue(sourceJobName: string | null): MainQueue {
    if (
      !sourceJobName ||
      !Object.values(BackgroundJobName).includes(
        sourceJobName as BackgroundJobName,
      )
    ) {
      throw new ConflictException('Journal de redrive incompleto');
    }
    return this.sourceQueue(
      queueNameForJob(sourceJobName as BackgroundJobName, this.topology),
    );
  }

  private rawConfig(key: string, fallback = ''): string {
    const value = this.config.get<string>(key) ?? process.env[key] ?? fallback;
    return typeof value === 'string' ? value.trim() : fallback;
  }

  private ensureDeadLetterQueue() {
    if (this.deadLetterQueue) return this.deadLetterQueue;
    const queue = new Queue<
      DeadLetterJobData,
      void,
      string,
      DeadLetterJobData,
      void,
      string
    >(BACKGROUND_DLQ_NAME, {
      connection: this.connectionOptions('producer'),
      prefix: this.queuePrefix(),
    });
    queue.on('error', (error) =>
      this.reportInfrastructureError('dead-letter-queue', error),
    );
    this.deadLetterQueue = queue;
    return queue;
  }

  private jobOptions(priority: number): JobsOptions {
    return {
      priority,
      attempts: this.config.get<number>('BACKGROUND_JOBS_ATTEMPTS', 5),
      backoff: {
        type: 'exponential',
        delay: this.config.get<number>('BACKGROUND_JOBS_BACKOFF_MS', 1_000),
      },
      removeOnComplete: { age: 60 * 60, count: 1_000 },
      removeOnFail: {
        age: FAILED_JOB_RETENTION_SECONDS,
        count: FAILED_JOB_RETENTION_COUNT,
      },
    };
  }

  private assertOperationalQueue(): void {
    if (
      this.runtime.mode !== 'queue' ||
      !this.runtime.producer ||
      this.producerState !== 'up'
    ) {
      throw new ServiceUnavailableException('Fila operacional indisponivel');
    }
  }

  private enqueueUnavailable(name: BackgroundJobName) {
    return new ServiceUnavailableException({
      status: 'error',
      code: 'BACKGROUND_JOBS_ENQUEUE_UNAVAILABLE',
      job: name,
    });
  }

  /**
   * Redis aceitar um `add` prova somente persistencia na fila. Para responder
   * sucesso tambem precisamos de uma fotografia fresca e saudavel do pipeline
   * e de ao menos um worker vivo na lane que realmente recebera o job.
   *
   * 29/08/2026: a sonda passou a ser fail-closed tambem quando ELA PROPRIA
   * falha. Uma fotografia incompleta (sem `workerLanes`, ou sem a lane desta
   * topologia) estourava TypeError daqui, e o TypeError cru subia por
   * `enqueueCritical` no lugar da recusa nomeada que o contrato publico do
   * metodo promete. Sonda que nao consegue responder nao e prova de saude:
   * registra o erro de infraestrutura e devolve `false`, que o chamador
   * traduz em BACKGROUND_JOBS_ENQUEUE_UNAVAILABLE.
   */
  private criticalProcessingGuaranteed(name: BackgroundJobName): boolean {
    try {
      const operational = this.observability.status();
      const lane =
        operational.workerLanes[
          this.topology === 'legacy' ? 'legacy' : BackgroundJobLane.Critical
        ];
      return (
        operational.ready &&
        operational.state === 'up' &&
        lane.required &&
        lane.activeWorkers > 0
      );
    } catch (error) {
      this.reportInfrastructureError(`critical-readiness:${name}`, error);
      return false;
    }
  }

  private productionBackgroundJobsRequired(): boolean {
    return (
      this.rawConfig('NODE_ENV', 'development') === 'production' &&
      (this.runtime.reason === 'production-missing-redis' ||
        this.runtime.reason === 'production-inline-blocked')
    );
  }

  private async withStartupTimeout<T>(
    operation: Promise<T>,
    phase: string,
  ): Promise<T> {
    const configured = Number(
      this.config.get<number>('BACKGROUND_JOBS_STARTUP_TIMEOUT_MS', 10_000),
    );
    const timeoutMs =
      Number.isFinite(configured) && configured > 0 ? configured : 10_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`BACKGROUND_JOBS_STARTUP_TIMEOUT:${phase}`)),
            timeoutMs,
          );
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private isDeadLetterData(value: unknown): value is DeadLetterJobData {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const candidate = value as Record<string, unknown>;
    const knownNames = new Set<string>([
      ...BACKGROUND_JOB_DEFINITIONS.map((definition) => definition.name),
      'unknown',
    ]);
    const validScheduledAt =
      candidate.schemaVersion === 1
        ? candidate.scheduledAt === undefined ||
          candidate.scheduledAt === null ||
          this.parseCanonicalTimestamp(candidate.scheduledAt) !== null
        : candidate.schemaVersion === 2 &&
          Object.prototype.hasOwnProperty.call(candidate, 'scheduledAt') &&
          (candidate.scheduledAt === null ||
            this.parseCanonicalTimestamp(candidate.scheduledAt) !== null);
    return (
      validScheduledAt &&
      isBackgroundSourceQueueName(candidate.sourceQueue) &&
      typeof candidate.sourceJobName === 'string' &&
      knownNames.has(candidate.sourceJobName) &&
      typeof candidate.sourceJobRef === 'string' &&
      /^[a-f0-9]{24}$/.test(candidate.sourceJobRef) &&
      typeof candidate.attempts === 'number' &&
      Number.isInteger(candidate.attempts) &&
      candidate.attempts > 0 &&
      typeof candidate.failedAt === 'string' &&
      typeof candidate.errorType === 'string' &&
      typeof candidate.errorFingerprint === 'string' &&
      /^[a-f0-9]{64}$/.test(candidate.errorFingerprint)
    );
  }

  /**
   * OPS-DLQ-001: `isDeadLetterData` e uma guarda de FORMA — ela exige os campos
   * obrigatorios e nao recusa chaves extras. Devolver o corpo do job cru no
   * inventario entregaria ao admin qualquer coisa que um produtor tenha gravado
   * junto do envelope (payload do pedido, stack, tenantId). A barreira contra
   * vazamento e esta projecao explicita: so os campos declarados saem.
   */
  private projectDeadLetterEnvelope(
    data: DeadLetterJobData,
  ): DeadLetterJobData {
    const base = {
      sourceQueue: data.sourceQueue,
      sourceJobName: data.sourceJobName,
      sourceJobRef: data.sourceJobRef,
      attempts: data.attempts,
      failedAt: data.failedAt,
      errorType: data.errorType,
      errorFingerprint: data.errorFingerprint,
    };
    if (data.schemaVersion === 2) {
      return { ...base, schemaVersion: 2, scheduledAt: data.scheduledAt };
    }
    // Envelope legado (v1) pode nem declarar `scheduledAt`; a projecao preserva
    // a ausencia em vez de inventar um campo que o produtor nunca gravou.
    return Object.prototype.hasOwnProperty.call(data, 'scheduledAt')
      ? { ...base, schemaVersion: 1, scheduledAt: data.scheduledAt ?? null }
      : { ...base, schemaVersion: 1 };
  }

  /**
   * A regua do classificador para o RUNTIME administrativo. O CLI da campanha
   * aceita horizontes por flag porque uma janela de drenagem pode querer ser
   * mais conservadora; a leitura do painel usa os padroes publicados do
   * classificador — e devolve quais foram, para a tela poder dize-los.
   */
  private deadLetterClassifierOptions(): DeadLetterClassifierOptions {
    return {
      now: new Date(),
      maxSlotAgeMs: DEFAULT_MAX_SLOT_AGE_MS,
      maxReplayAgeMs: DEFAULT_MAX_REPLAY_AGE_MS,
    };
  }

  /**
   * Projecao do veredito para a API administrativa. O veredito NAO e
   * recalculado aqui: `classifyDeadLetterEnvelope` e a mesma funcao chamada
   * pela campanha de drenagem, e as 7 regras existem em UM lugar so. O que
   * esta projecao acrescenta e `severity`, para que o consumidor escolha o
   * pior veredito de um grupo sem reimplementar a ordem de severidade.
   */
  private projectDeadLetterVerdict(verdict: DeadLetterVerdict) {
    return {
      classification: verdict.classification,
      rule: verdict.rule,
      reason: verdict.reason,
      recommendedAction: verdict.recommendedAction,
      suggestedDiscardCategory: verdict.suggestedDiscardCategory,
      severity: deadLetterClassificationSeverity(verdict.classification),
    };
  }

  private isDefinitionEnabled(
    definition: (typeof BACKGROUND_JOB_DEFINITIONS)[number],
  ): boolean {
    switch (definition.name) {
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
      case BackgroundJobName.SinapseOutcomeEvaluate:
        return shouldScheduleOutcomeMonitor(this.config);
      case BackgroundJobName.SinapsePatternRefresh:
        return shouldSchedulePatternMonitor(this.config);
      case BackgroundJobName.SinapseConsolidationRun:
        return shouldScheduleConsolidationMonitor(this.config);
      case BackgroundJobName.SinapseInitiativeScan:
        return shouldScheduleInitiativeMonitor(this.config);
      default:
        return (
          this.config.get<string>(definition.enabledConfigKey, 'auto') !==
          'false'
        );
    }
  }

  private ownsSchedulers(): boolean {
    return (
      this.config.get<string>('BACKGROUND_JOB_SCHEDULERS_ENABLED', 'true') ===
      'true'
    );
  }

  private parseCanonicalTimestamp(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const timestamp = Date.parse(value);
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
    return new Date(timestamp).toISOString() === value ? timestamp : null;
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private redriveTombstoneKey(deadLetterId: string): string {
    return `${this.queuePrefix()}:ops:redrive:completed-v1:${this.hash(deadLetterId)}`;
  }

  private resolutionTombstoneKey(deadLetterId: string): string {
    return `${this.queuePrefix()}:ops:resolution:terminal-v1:${this.hash(deadLetterId)}`;
  }

  private async cleanupRedrivenFailure(
    client: ReturnType<typeof backgroundJobsRedisOps>,
    sourceJob: Job<BackgroundJobData, BackgroundJobResult>,
    deadLetterQueue: NonNullable<BackgroundJobsService['deadLetterQueue']>,
    deadLetterId: string,
  ): Promise<boolean> {
    if (
      !(await client.get(this.resolutionTombstoneKey(deadLetterId))) &&
      !(await client.get(this.redriveTombstoneKey(deadLetterId)))
    ) {
      return false;
    }
    const recreatedDeadLetter = await deadLetterQueue.getJob(deadLetterId);
    if (recreatedDeadLetter) await recreatedDeadLetter.remove();
    await sourceJob.remove();
    return true;
  }

  private connectionOptions(kind: 'producer' | 'worker'): ConnectionOptions {
    return new RedisConnectionFactory(this.config).requireConnectionOptions({
      connectTimeout: 2_000,
      maxRetriesPerRequest: kind === 'worker' ? null : 1,
      enableOfflineQueue: kind === 'worker',
    });
  }

  private queuePrefix(): string {
    return this.config.get<string>(
      'BACKGROUND_JOBS_QUEUE_PREFIX',
      'restaurant-os',
    );
  }

  private executionRef(job: Job): string {
    return deadLetterData(
      job as Job<BackgroundJobData>,
      new Error('execution-ref'),
      new Date(0),
    ).sourceJobRef;
  }

  private reportInfrastructureError(component: string, error: unknown): void {
    this.lastInfrastructureErrorAt = new Date();
    const now = Date.now();
    if (now - this.lastErrorLogAt < 30_000) return;
    this.lastErrorLogAt = now;
    this.logger.error(
      JSON.stringify({
        event: 'background_jobs_infrastructure_error',
        component,
        ...safeErrorDescriptor(error),
      }),
    );
  }
}
