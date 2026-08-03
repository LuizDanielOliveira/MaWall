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

/** Campos que participam do ID deterministico de um envelope da DLQ. */
export interface DeadLetterIdentityParts {
  sourceQueue: BackgroundSourceQueueName;
  sourceJobRef: string;
  attempts: number;
}

export function deadLetterJobId(
  data: DeadLetterIdentityParts & {
    sourceJobName: BackgroundJobName | 'unknown';
  },
): string {
  const queueRef =
    data.sourceQueue === BACKGROUND_QUEUE_NAME
      ? ''
      : `${sha256(data.sourceQueue).slice(0, 10)}-`;
  return `dlq-${queueRef}${data.sourceJobName.replace(/[^a-zA-Z0-9_-]/g, '-')}-${data.sourceJobRef}-${data.attempts}`;
}

/**
 * Nomes que um envelope pode carregar: os do contrato mais `unknown`, usado
 * por envelopes legados e por jobs cujo nome saiu do contrato.
 */
export const DEAD_LETTER_SOURCE_JOB_NAMES: readonly (
  | BackgroundJobName
  | 'unknown'
)[] = [...Object.values(BackgroundJobName), 'unknown'];

/**
 * Derivacao unica do ID. Quem cerca (fence) e quem enumera o grupo precisam
 * usar a MESMA regra: ID montado a mao esquecia o prefixo de fila e errava
 * silenciosamente para as filas de lane.
 */
export function deadLetterIdFor(
  identity: DeadLetterIdentityParts,
  sourceJobName: BackgroundJobName | 'unknown',
): string {
  return deadLetterJobId({
    sourceQueue: identity.sourceQueue,
    sourceJobRef: identity.sourceJobRef,
    attempts: identity.attempts,
    sourceJobName,
  });
}

/**
 * O conjunto de envelopes possiveis de um grupo e fechado e conhecido a
 * priori. Localizar o grupo por derivacao custa N leituras por ID e independe
 * do tamanho da fila; varrer custava O(fila) e travava acima do teto de
 * paginas — com a DLQ grande, nenhum envelope era resolvivel.
 */
export function deadLetterGroupJobIds(
  identity: DeadLetterIdentityParts,
): readonly string[] {
  return DEAD_LETTER_SOURCE_JOB_NAMES.map((name) =>
    deadLetterIdFor(identity, name),
  );
}

function failedJobTime(value: unknown): Date {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) return new Date();
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? new Date() : date;
}
