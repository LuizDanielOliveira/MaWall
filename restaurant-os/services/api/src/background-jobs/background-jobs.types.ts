export const BACKGROUND_QUEUE_NAME = 'background-v1';
export const BACKGROUND_DLQ_NAME = 'background-dead-letter-v1';

export const BackgroundJobName = {
  ProjectionCatchUp: 'projection.catch-up',
  DeadlineScan: 'deadline.scan',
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
] as const;

export type BackgroundJobsConnectionState =
  | 'not-applicable'
  | 'connecting'
  | 'up'
  | 'down'
  | 'closing';

export interface BackgroundJobsStatus {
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
  lastInfrastructureErrorAt: string | null;
}
