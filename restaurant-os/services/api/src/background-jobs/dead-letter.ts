import { createHash } from 'node:crypto';
import type { Job } from 'bullmq';
import {
  BACKGROUND_QUEUE_NAME,
  BackgroundJobName,
  type BackgroundJobData,
  type DeadLetterJobData,
} from './background-jobs.types';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeErrorType(error: Error): string {
  const candidate = error.name || 'Error';
  return /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(candidate) ? candidate : 'Error';
}

/**
 * A DLQ nunca recebe payload, stack, mensagem, tenant ou entidade. Mantemos
 * apenas contexto operacional de baixa cardinalidade e fingerprints SHA-256.
 */
export function deadLetterData(
  job: Job<BackgroundJobData>,
  error: Error,
  now: Date = new Date(),
): DeadLetterJobData {
  const sourceJobName = Object.values(BackgroundJobName).includes(
    job.name as BackgroundJobName,
  )
    ? (job.name as BackgroundJobName)
    : 'unknown';
  const rawJobRef = String(job.id ?? 'missing');

  return {
    schemaVersion: 1,
    sourceQueue: BACKGROUND_QUEUE_NAME,
    sourceJobName,
    sourceJobRef: sha256(rawJobRef).slice(0, 24),
    attempts: job.attemptsMade,
    failedAt: now.toISOString(),
    errorType: safeErrorType(error),
    errorFingerprint: sha256(`${safeErrorType(error)}\n${error.message}`),
  };
}

export function deadLetterJobId(data: DeadLetterJobData): string {
  return `dlq-${data.sourceJobName.replace(/[^a-zA-Z0-9_-]/g, '-')}-${data.sourceJobRef}-${data.attempts}`;
}
