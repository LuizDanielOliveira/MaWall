export const BACKGROUND_QUEUE_NAME = 'background-v1';
export const BACKGROUND_DLQ_NAME = 'background-dead-letter-v1';

export const BackgroundJobLane = {
  Critical: 'critical',
  Outbound: 'outbound',
  Analytics: 'analytics',
} as const;

export type BackgroundJobLane =
  (typeof BackgroundJobLane)[keyof typeof BackgroundJobLane];

export type BackgroundWorkerLane = 'legacy' | BackgroundJobLane;

export const BACKGROUND_LANE_QUEUE_NAMES = {
  [BackgroundJobLane.Critical]: 'background-critical-v1',
  [BackgroundJobLane.Outbound]: 'background-outbound-v1',
  [BackgroundJobLane.Analytics]: 'background-analytics-v1',
} as const satisfies Record<BackgroundJobLane, string>;

export type BackgroundSourceQueueName =
  | typeof BACKGROUND_QUEUE_NAME
  | (typeof BACKGROUND_LANE_QUEUE_NAMES)[BackgroundJobLane];

export const BackgroundJobName = {
  ProjectionCatchUp: 'projection.catch-up',
  DeadlineScan: 'deadline.scan',
  OperationalLoadCapture: 'operational-load.capture',
  OperationalAlertsScan: 'operational-alerts.scan',
  SinapseOutcomeEvaluate: 'sinapse.outcome.evaluate',
  SinapsePatternRefresh: 'sinapse.pattern.refresh',
  SinapseConsolidationRun: 'sinapse.consolidation.run',
  SinapseInitiativeScan: 'sinapse.initiative.scan',
  OutboxRelay: 'outbox.relay',
  WebhookDelivery: 'webhook.delivery',
  IntegrationSync: 'integration.sync',
} as const;

export type BackgroundJobName =
  (typeof BackgroundJobName)[keyof typeof BackgroundJobName];

/**
 * v1 permanece somente para drenar jobs criados antes do contrato explicito
 * de origem. Nessa versao, ausencia de repeat metadata significa legado.
 */
export type BackgroundJobData =
  | {
      schemaVersion: 1;
      source: 'scheduler';
    }
  | {
      schemaVersion: 2;
      source: 'job-scheduler';
      schedulerId: string;
    }
  | {
      schemaVersion: 2;
      source: 'manual-redrive';
      scheduledAt: string | null;
    };

interface DeadLetterJobDataBase {
  sourceQueue: BackgroundSourceQueueName;
  sourceJobName: BackgroundJobName | 'unknown';
  sourceJobRef: string;
  attempts: number;
  failedAt: string;
  errorType: string;
  errorFingerprint: string;
}

export type DeadLetterJobData =
  | (DeadLetterJobDataBase & {
      schemaVersion: 1;
      /** Opcional somente para envelopes legados. */
      scheduledAt?: string | null;
    })
  | (DeadLetterJobDataBase & {
      schemaVersion: 2;
      /** Instante lógico original ou null quando o job era inválido. */
      scheduledAt: string | null;
    });

export interface BackgroundJobDefinition {
  schedulerId: string;
  name: BackgroundJobName;
  /** Capacidade isolada usada pelo topology=lanes. */
  lane: BackgroundJobLane;
  /** BullMQ: valores menores têm precedência; zero não é usado. */
  priority: number;
  intervalConfigKey: string;
  defaultIntervalMs: number;
  enabledConfigKey: string;
}

export const BACKGROUND_JOB_DEFINITIONS: readonly BackgroundJobDefinition[] = [
  {
    schedulerId: 'projection-catch-up-v1',
    name: BackgroundJobName.ProjectionCatchUp,
    lane: BackgroundJobLane.Critical,
    priority: 1,
    intervalConfigKey: 'PROJECTIONS_SCHEDULER_INTERVAL_MS',
    defaultIntervalMs: 2_000,
    enabledConfigKey: 'PROJECTIONS_SCHEDULER_ENABLED',
  },
  {
    schedulerId: 'deadline-scan-v1',
    name: BackgroundJobName.DeadlineScan,
    lane: BackgroundJobLane.Critical,
    priority: 1,
    intervalConfigKey: 'DEADLINE_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 5_000,
    enabledConfigKey: 'DEADLINE_MONITOR_ENABLED',
  },
  {
    schedulerId: 'operational-load-capture-v1',
    name: BackgroundJobName.OperationalLoadCapture,
    lane: BackgroundJobLane.Analytics,
    priority: 20,
    intervalConfigKey: 'LOAD_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 15_000,
    enabledConfigKey: 'LOAD_MONITOR_ENABLED',
  },
  {
    schedulerId: 'operational-alerts-scan-v1',
    name: BackgroundJobName.OperationalAlertsScan,
    lane: BackgroundJobLane.Critical,
    priority: 10,
    intervalConfigKey: 'ALERTS_ENGINE_INTERVAL_MS',
    defaultIntervalMs: 60_000,
    enabledConfigKey: 'ALERTS_ENGINE_ENABLED',
  },
  {
    schedulerId: 'sinapse-outcome-evaluate-v1',
    name: BackgroundJobName.SinapseOutcomeEvaluate,
    lane: BackgroundJobLane.Analytics,
    priority: 5,
    intervalConfigKey: 'OUTCOME_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 5 * 60_000,
    enabledConfigKey: 'OUTCOME_MONITOR_ENABLED',
  },
  {
    schedulerId: 'sinapse-pattern-refresh-v1',
    name: BackgroundJobName.SinapsePatternRefresh,
    lane: BackgroundJobLane.Analytics,
    priority: 30,
    intervalConfigKey: 'PATTERN_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 30 * 60_000,
    enabledConfigKey: 'PATTERN_MONITOR_ENABLED',
  },
  {
    schedulerId: 'sinapse-consolidation-run-v1',
    name: BackgroundJobName.SinapseConsolidationRun,
    lane: BackgroundJobLane.Analytics,
    priority: 40,
    intervalConfigKey: 'CONSOLIDATION_INTERVAL_MS',
    defaultIntervalMs: 6 * 60 * 60_000,
    enabledConfigKey: 'CONSOLIDATION_MONITOR_ENABLED',
  },
  {
    schedulerId: 'sinapse-initiative-scan-v1',
    name: BackgroundJobName.SinapseInitiativeScan,
    lane: BackgroundJobLane.Analytics,
    priority: 50,
    intervalConfigKey: 'INITIATIVE_INTERVAL_MS',
    defaultIntervalMs: 10 * 60_000,
    enabledConfigKey: 'INITIATIVE_MONITOR_ENABLED',
  },
  {
    schedulerId: 'outbox-relay-v1',
    name: BackgroundJobName.OutboxRelay,
    lane: BackgroundJobLane.Outbound,
    priority: 1,
    intervalConfigKey: 'OUTBOX_RELAY_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'OUTBOX_RELAY_ENABLED',
  },
  {
    schedulerId: 'webhook-delivery-v1',
    name: BackgroundJobName.WebhookDelivery,
    lane: BackgroundJobLane.Outbound,
    priority: 5,
    intervalConfigKey: 'WEBHOOK_DELIVERY_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'WEBHOOKS_ENABLED',
  },
  {
    schedulerId: 'integration-sync-v1',
    name: BackgroundJobName.IntegrationSync,
    lane: BackgroundJobLane.Outbound,
    priority: 10,
    intervalConfigKey: 'INTEGRATION_SYNC_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'INTEGRATION_SYNC_ENABLED',
  },
] as const;

/** Jobs cujo instante agendado faz parte da identidade dos efeitos. */
export function isBackgroundJobSlotBased(name: string): boolean {
  return (
    name === BackgroundJobName.OperationalLoadCapture ||
    name === BackgroundJobName.OperationalAlertsScan ||
    name === BackgroundJobName.SinapseOutcomeEvaluate ||
    name === BackgroundJobName.SinapsePatternRefresh ||
    name === BackgroundJobName.SinapseConsolidationRun ||
    name === BackgroundJobName.SinapseInitiativeScan
  );
}

/** Jobs cujo último slot concluído é persistido fora da retenção do BullMQ. */
export function isBackgroundJobWatermarked(name: BackgroundJobName): boolean {
  return (
    name === BackgroundJobName.SinapseOutcomeEvaluate ||
    name === BackgroundJobName.SinapsePatternRefresh ||
    name === BackgroundJobName.SinapseConsolidationRun ||
    name === BackgroundJobName.SinapseInitiativeScan
  );
}

export type BackgroundJobsConnectionState =
  | 'not-applicable'
  | 'connecting'
  | 'up'
  | 'down'
  | 'closing';

export interface BackgroundJobsStatus {
  ready: boolean;
  mode: 'queue' | 'inline' | 'off';
  role: 'api' | 'worker' | 'all';
  topology: 'legacy' | 'lanes';
  reason: string;
  queue: string;
  producer: {
    enabled: boolean;
    state: BackgroundJobsConnectionState;
    schedulersSyncedAt: string | null;
    queues: readonly string[];
  };
  worker: {
    enabled: boolean;
    state: BackgroundJobsConnectionState;
    ownedLanes: readonly BackgroundJobLane[];
    queues: readonly string[];
  };
  operational: BackgroundJobsOperationalSnapshot;
  lastInfrastructureErrorAt: string | null;
}

export type BackgroundJobsOperationalState =
  | 'not-applicable'
  | 'pending'
  | 'up'
  | 'down'
  | 'stale';

export interface BackgroundJobsOperationalSnapshot {
  state: BackgroundJobsOperationalState;
  ready: boolean;
  lastSuccessfulProbeAt: string | null;
  snapshotAgeSeconds: number | null;
  activeWorkers: number;
  workerLanes: Record<
    BackgroundWorkerLane,
    { required: boolean; activeWorkers: number }
  >;
  heartbeatAgeSeconds: number | null;
  queueDepth: {
    waiting: number;
    active: number;
    delayed: number;
    prioritized: number;
    paused: number;
    waitingChildren: number;
    totalPending: number;
  };
  oldestPendingAgeSeconds: number | null;
  completedTotal: number;
  failedTotal: number;
  deadLetterJobs: number;
  /**
   * Idade do dead letter MAIS RECENTE, em segundos. `null` quando a fila de
   * dead letter esta vazia.
   *
   * Existe para separar duas perguntas que `deadLetterJobs` sozinho confunde:
   * "ha acumulo para investigar?" (contagem, historica e cumulativa) e "o
   * sistema esta sangrando AGORA?" (recencia). So a segunda e sinal de saude.
   */
  deadLetterNewestAgeSeconds: number | null;
  schedulerLagSeconds: Record<string, number | null>;
  lastProbeErrorAt: string | null;
}

export interface RedriveActor {
  tenantId: string;
  branchId: string | null;
  userId: string;
}

export interface RedriveRequest {
  deadLetterJobId: string;
  confirmation: string;
  reason: string;
  actor: RedriveActor;
}

export const DeadLetterDiscardCategory = {
  DeploymentVersionSkew: 'DEPLOYMENT_VERSION_SKEW',
  ObsoleteJob: 'OBSOLETE_JOB',
  InvalidLegacyEnvelope: 'INVALID_LEGACY_ENVELOPE',
  OperatorConfirmedNoReplay: 'OPERATOR_CONFIRMED_NO_REPLAY',
} as const;

export type DeadLetterDiscardCategory =
  (typeof DeadLetterDiscardCategory)[keyof typeof DeadLetterDiscardCategory];

export interface DiscardDeadLetterRequest {
  deadLetterJobId: string;
  confirmation: string;
  expectedGroupKey: string;
  expectedScopeRevision: string;
  reason: string;
  category: DeadLetterDiscardCategory;
  actor: RedriveActor;
}
