import type { Job } from 'bullmq';
import {
  BACKGROUND_JOB_DEFINITIONS,
  type BackgroundJobData,
  isBackgroundJobSlotBased,
} from './background-jobs.types';

export type BackgroundJobScheduleSlot = {
  schemaVersion: 1;
  source: 'bullmq-job-scheduler' | 'legacy-job-timestamp';
  timestamp: number;
};

/**
 * Resolve o instante logico sem confundir o horario de criacao do job com o
 * slot do Job Scheduler. BullMQ 5.78 expoe a identidade recorrente em
 * job.repeatJobKey, mas schedulers `{ every }` calculam o slot em Lua e nao
 * persistem opts.prevMillis. O ID `repeat:<schedulerId>:<slot>` e a fonte
 * materializada para ambos `{ every }` e cron; prevMillis, quando existir, e
 * apenas uma verificacao adicional. timestamp e horario de criacao e nunca e
 * usado por um JobScheduler v2.
 */
export function resolveBackgroundJobSchedule(
  job: Pick<
    Job<BackgroundJobData>,
    'data' | 'id' | 'name' | 'opts' | 'repeatJobKey' | 'timestamp'
  >,
): BackgroundJobScheduleSlot | null {
  const opts =
    job.opts && typeof job.opts === 'object'
      ? (job.opts as { prevMillis?: unknown })
      : {};
  const data = job.data as unknown;

  if (isSchedulerV2(data)) {
    if (!matchesRegisteredScheduler(job.name, data.schedulerId)) return null;
    const timestamp = schedulerSlot(job, opts, data.schedulerId);
    return timestamp === null
      ? null
      : { schemaVersion: 1, source: 'bullmq-job-scheduler', timestamp };
  }

  if (isOnDemandV2(data)) {
    // Trabalho posto por uma tela: nunca tem identidade de scheduler, e o
    // instante logico e o comeco da janela que ela carimbou.
    if (job.repeatJobKey !== undefined) return null;
    const timestamp = canonicalEpoch(data.scheduledAt);
    return timestamp === null
      ? null
      : { schemaVersion: 1, source: 'legacy-job-timestamp', timestamp };
  }

  if (isManualRedriveV2(data)) {
    if (job.repeatJobKey !== undefined) return null;
    if (data.scheduledAt !== null) {
      const timestamp = canonicalEpoch(data.scheduledAt);
      return timestamp === null
        ? null
        : { schemaVersion: 1, source: 'legacy-job-timestamp', timestamp };
    }
    if (isBackgroundJobSlotBased(job.name)) return null;
    const timestamp = safeEpoch(job.timestamp);
    return timestamp === null
      ? null
      : { schemaVersion: 1, source: 'legacy-job-timestamp', timestamp };
  }

  if (!isLegacyV1(data)) return null;
  if (job.repeatJobKey !== undefined) {
    if (!matchesRegisteredScheduler(job.name, job.repeatJobKey)) return null;
    const timestamp = schedulerSlot(job, opts, job.repeatJobKey);
    return timestamp === null
      ? null
      : { schemaVersion: 1, source: 'bullmq-job-scheduler', timestamp };
  }

  // Jobs temporais introduzidos antes do envelope v2 so sao aceitos quando
  // ainda carregam a identidade real do JobScheduler. Um timestamp de criacao
  // nao pode virar slot nem avancar watermark por injecao manual no Redis.
  if (isBackgroundJobSlotBased(job.name)) return null;

  const timestamp = safeEpoch(job.timestamp);
  return timestamp === null
    ? null
    : { schemaVersion: 1, source: 'legacy-job-timestamp', timestamp };
}

function schedulerSlot(
  job: Pick<Job<BackgroundJobData>, 'id' | 'repeatJobKey'>,
  opts: { prevMillis?: unknown },
  expectedSchedulerId: string,
): number | null {
  if (!isSchedulerId(expectedSchedulerId)) return null;
  if (job.repeatJobKey !== expectedSchedulerId) return null;
  if (typeof job.id !== 'string') return null;

  const prefix = `repeat:${expectedSchedulerId}:`;
  if (!job.id.startsWith(prefix)) return null;
  const rawSlot = job.id.slice(prefix.length);
  if (!/^[1-9][0-9]{0,15}$/.test(rawSlot)) return null;
  const timestamp = safeEpoch(Number(rawSlot));
  if (timestamp === null || String(timestamp) !== rawSlot) return null;

  if (opts.prevMillis !== undefined) {
    const prevMillis = safeEpoch(opts.prevMillis);
    if (prevMillis === null || prevMillis !== timestamp) return null;
  }
  return timestamp;
}

function isSchedulerV2(
  value: unknown,
): value is Extract<BackgroundJobData, { source: 'job-scheduler' }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.schemaVersion === 2 &&
    candidate.source === 'job-scheduler' &&
    isSchedulerId(candidate.schedulerId)
  );
}

function isManualRedriveV2(
  value: unknown,
): value is Extract<BackgroundJobData, { source: 'manual-redrive' }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.schemaVersion === 2 &&
    candidate.source === 'manual-redrive' &&
    (candidate.scheduledAt === null ||
      typeof candidate.scheduledAt === 'string')
  );
}

/**
 * O envelope sob demanda (PK-30): carimbo canonico e a filial com os dois ids
 * em texto. Job slot-based nunca chega por aqui (nao tem watermark para um
 * carimbo injetado avancar).
 */
export function isOnDemandV2(
  value: unknown,
): value is Extract<BackgroundJobData, { source: 'on-demand' }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  const scope = candidate.scope as Record<string, unknown> | null | undefined;
  return (
    candidate.schemaVersion === 2 &&
    candidate.source === 'on-demand' &&
    typeof candidate.scheduledAt === 'string' &&
    !!scope &&
    typeof scope === 'object' &&
    typeof scope.tenantId === 'string' &&
    scope.tenantId.length > 0 &&
    typeof scope.branchId === 'string' &&
    scope.branchId.length > 0 &&
    // A conta da nota fiscal (F3), quando o envelope a traz.
    (candidate.billId === undefined ||
      (typeof candidate.billId === 'string' && candidate.billId.length > 0))
  );
}

function isLegacyV1(
  value: unknown,
): value is Extract<BackgroundJobData, { schemaVersion: 1 }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return candidate.schemaVersion === 1 && candidate.source === 'scheduler';
}

function isSchedulerId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 128 &&
    /^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(value)
  );
}

function matchesRegisteredScheduler(
  name: string,
  schedulerId: string,
): boolean {
  return BACKGROUND_JOB_DEFINITIONS.some(
    (definition) =>
      definition.name === name && definition.schedulerId === schedulerId,
  );
}

function canonicalEpoch(value: string): number | null {
  const timestamp = safeEpoch(Date.parse(value));
  if (timestamp === null) return null;
  return new Date(timestamp).toISOString() === value ? timestamp : null;
}

function safeEpoch(value: unknown): number | null {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) return null;
  const timestamp = Number(value);
  return Number.isNaN(new Date(timestamp).getTime()) ? null : timestamp;
}
