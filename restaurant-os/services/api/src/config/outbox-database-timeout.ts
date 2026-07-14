export const DEFAULT_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS = 5_000;
export const MIN_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS = 1_000;
export const MAX_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS = 30_000;

const OUTBOX_DATABASE_MAX_WAIT_CAP_MS = 2_000;
const OUTBOX_DATABASE_TRANSACTION_MARGIN_MS = 1_000;
const OUTBOX_DATABASE_DEADLINE_MARGIN_MS = 1_000;

export type OutboxDatabaseTiming = {
  statementTimeoutMs: number;
  maxWaitMs: number;
  transactionTimeoutMs: number;
  operationDeadlineMs: number;
};

export function outboxDatabaseTiming(
  statementTimeoutMs: number,
): OutboxDatabaseTiming {
  const maxWaitMs = Math.min(
    OUTBOX_DATABASE_MAX_WAIT_CAP_MS,
    statementTimeoutMs,
  );
  const transactionTimeoutMs =
    statementTimeoutMs + OUTBOX_DATABASE_TRANSACTION_MARGIN_MS;
  return {
    statementTimeoutMs,
    maxWaitMs,
    transactionTimeoutMs,
    operationDeadlineMs:
      maxWaitMs + transactionTimeoutMs + OUTBOX_DATABASE_DEADLINE_MARGIN_MS,
  };
}
