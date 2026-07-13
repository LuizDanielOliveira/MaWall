export const BACKGROUND_QUEUE_NAME = 'background-v1';
export const BACKGROUND_DLQ_NAME = 'background-dead-letter-v1';

export const BackgroundJobName = {
  ProjectionCatchUp: 'projection.catch-up',
  DeadlineScan: 'deadline.scan',
  OutboxRelay: 'outbox.relay',
} as const;

export type BackgroundJobName =
  (typeof BackgroundJobName)[keyof typeof BackgroundJobName];

export interface BackgroundJobData {
  schemaVersion: 1;
  source: 'scheduler';
}

export interface DeadLetterJobData {
  schemaVersion: 1;
  sourceQueue: typeof BACKGROUND_QUEUE_NAME;
  sourceJobName: BackgroundJobName | 'unknown';
  sourceJobRef: string;
  attempts: number;
  failedAt: string;
  errorType: string;
  errorFingerprint: string;
}

export interface BackgroundJobDefinition {
  schedulerId: string;
  name: BackgroundJobName;
  intervalConfigKey: string;
  defaultIntervalMs: number;
  enabledConfigKey: string;
}

export const BACKGROUND_JOB_DEFINITIONS: readonly BackgroundJobDefinition[] = [
  {
    schedulerId: 'projection-catch-up-v1',
    name: BackgroundJobName.ProjectionCatchUp,
    intervalConfigKey: 'PROJECTIONS_SCHEDULER_INTERVAL_MS',
    defaultIntervalMs: 2_000,
    enabledConfigKey: 'PROJECTIONS_SCHEDULER_ENABLED',
  },
  {
    schedulerId: 'deadline-scan-v1',
    name: BackgroundJobName.DeadlineScan,
    intervalConfigKey: 'DEADLINE_MONITOR_INTERVAL_MS',
    defaultIntervalMs: 5_000,
    enabledConfigKey: 'DEADLINE_MONITOR_ENABLED',
  },
  {
    schedulerId: 'outbox-relay-v1',
    name: BackgroundJobName.OutboxRelay,
    intervalConfigKey: 'OUTBOX_RELAY_INTERVAL_MS',
    defaultIntervalMs: 1_000,
    enabledConfigKey: 'OUTBOX_RELAY_ENABLED',
  },
] as const;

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
  reason: string;
  queue: string;
  producer: {
    enabled: boolean;
    state: BackgroundJobsConnectionState;
    schedulersSyncedAt: string | null;
  };
  worker: {
    enabled: boolean;
    state: BackgroundJobsConnectionState;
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
