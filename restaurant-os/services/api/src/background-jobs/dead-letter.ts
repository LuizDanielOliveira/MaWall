import { createHash } from 'node:crypto';
import type { Job } from 'bullmq';
import {
  BACKGROUND_QUEUE_NAME,
  BackgroundJobName,
  type BackgroundJobData,
  type BackgroundSourceQueueName,
  type DeadLetterJobData,
} from './background-jobs.types';
import { resolveBackgroundJobSchedule } from './background-job-schedule';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeErrorType(error: Error): string {
  const candidate = error.name || 'Error';
  return /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(candidate) ? candidate : 'Error';
}

const MAX_ERROR_FINGERPRINT_INPUT_LENGTH = 2_048;

function safeErrorMessage(value: unknown): string {
  if (typeof value !== 'string') return 'Background job failed';
  const bounded = value.slice(0, MAX_ERROR_FINGERPRINT_INPUT_LENGTH);
  const sanitized = [...bounded]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 ? ' ' : character;
    })
    .join('')
    .trim();
  return sanitized || 'Background job failed';
}

/**
 * A DLQ nunca recebe payload, stack, mensagem, tenant ou entidade. Mantemos
 * apenas contexto operacional de baixa cardinalidade e fingerprints SHA-256.
 */
export function deadLetterData(
  job: Job<BackgroundJobData>,
  error: Error,
  now: Date = new Date(),
  sourceQueue: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
): DeadLetterJobData {
  const sourceJobName = Object.values(BackgroundJobName).includes(
    job.name as BackgroundJobName,
  )
    ? (job.name as BackgroundJobName)
    : 'unknown';
  const rawJobRef = String(job.id ?? 'missing');

  return {
    schemaVersion: 2,
    sourceQueue,
    sourceJobName,
    sourceJobRef: sha256(rawJobRef).slice(0, 24),
    scheduledAt: scheduledAt(job),
    attempts: job.attemptsMade,
    failedAt: now.toISOString(),
    errorType: safeErrorType(error),
    errorFingerprint: sha256(
      `${safeErrorType(error)}\n${safeErrorMessage(error.message)}`,
    ),
  };
}

function scheduledAt(job: Job<BackgroundJobData>): string | null {
  const schedule = resolveBackgroundJobSchedule(job);
  return schedule ? new Date(schedule.timestamp).toISOString() : null;
}

/**
 * BullMQ persiste apenas failedReason para jobs que ja terminaram. A
 * reconciliacao nunca reidrata stack nem grava a mensagem: ela limita e
 * normaliza o texto antes de transforma-lo no fingerprint do envelope.
 */
export function deadLetterDataFromFailedJob(
  job: Job<BackgroundJobData>,
  now: Date = failedJobTime(job.finishedOn),
  sourceQueue: BackgroundSourceQueueName = BACKGROUND_QUEUE_NAME,
): DeadLetterJobData {
  const error = new Error(safeErrorMessage(job.failedReason));
  error.name = 'ReconciledFailure';
  return deadLetterData(job, error, now, sourceQueue);
}

export function deadLetterJobId(data: DeadLetterJobData): string {
  const queueRef =
    data.sourceQueue === BACKGROUND_QUEUE_NAME
      ? ''
      : `${sha256(data.sourceQueue).slice(0, 10)}-`;
  return `dlq-${queueRef}${data.sourceJobName.replace(/[^a-zA-Z0-9_-]/g, '-')}-${data.sourceJobRef}-${data.attempts}`;
}

function failedJobTime(value: unknown): Date {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) return new Date();
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? new Date() : date;
}
