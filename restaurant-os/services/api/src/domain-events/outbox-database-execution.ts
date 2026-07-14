import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS,
  outboxDatabaseTiming,
} from '../config/outbox-database-timeout';
import type { PrismaService } from '../database/prisma.service';

export class OutboxDatabaseDeadlineExceeded extends Error {
  readonly code = 'OUTBOX_DATABASE_DEADLINE_EXCEEDED';

  constructor() {
    super('Outbox database operation exceeded its bounded execution window');
    this.name = 'OutboxDatabaseDeadlineExceeded';
  }
}

export async function executeOutboxDatabaseTransaction<TResult>(
  prisma: PrismaService,
  config: ConfigService,
  operation: (tx: Prisma.TransactionClient) => Promise<TResult>,
): Promise<TResult> {
  const configuredTimeout = config.get<number>(
    'OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS',
    DEFAULT_OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS,
  );
  const timing = outboxDatabaseTiming(configuredTimeout);
  const transaction = prisma.$transaction(
    async (tx) => {
      // `true` torna o valor LOCAL a esta transacao e evita contaminar uma
      // conexao devolvida ao pool. O parametro continua fora do SQL textual.
      await tx.$queryRaw(Prisma.sql`
        SELECT set_config(
          'statement_timeout',
          ${`${timing.statementTimeoutMs}ms`},
          true
        ) AS "statementTimeout"
      `);
      return operation(tx);
    },
    {
      maxWait: timing.maxWaitMs,
      timeout: timing.transactionTimeoutMs,
    },
  );
  // O deadline externo pode vencer antes de um driver defeituoso devolver a
  // promise. Mantenha a promise original observada para uma rejeicao tardia
  // nunca virar `unhandledRejection`; o await abaixo ainda recebe o erro normal.
  void transaction.catch(() => undefined);

  return await withDeadline(transaction, timing.operationDeadlineMs);
}

async function withDeadline<TResult>(
  operation: Promise<TResult>,
  deadlineMs: number,
): Promise<TResult> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new OutboxDatabaseDeadlineExceeded()),
          deadlineMs,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
