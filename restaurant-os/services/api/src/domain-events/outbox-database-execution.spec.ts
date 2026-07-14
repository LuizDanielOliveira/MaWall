import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import {
  executeOutboxDatabaseTransaction,
  OutboxDatabaseDeadlineExceeded,
} from './outbox-database-execution';

function config(statementTimeoutMs = 1_000): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: number) =>
      key === 'OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS'
        ? statementTimeoutMs
        : fallback,
    ),
  } as unknown as ConfigService;
}

describe('executeOutboxDatabaseTransaction', () => {
  it('aplica statement_timeout server-side antes da operacao', async () => {
    let statement: { sql?: string; values?: readonly unknown[] } | undefined;
    const queryRaw = jest.fn(
      (query: { sql?: string; values?: readonly unknown[] }) => {
        statement = query;
        return Promise.resolve([{ statementTimeout: '1s' }]);
      },
    );
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;
    let transactionOptions: { maxWait?: number; timeout?: number } | undefined;
    const transaction = jest.fn(
      (
        callback: (client: Prisma.TransactionClient) => Promise<string>,
        options?: { maxWait?: number; timeout?: number },
      ) => {
        transactionOptions = options;
        return callback(tx);
      },
    );
    const prisma = {
      $transaction: transaction,
    } as unknown as PrismaService;

    await expect(
      executeOutboxDatabaseTransaction(prisma, config(), (client) => {
        expect(client).toBe(tx);
        return Promise.resolve('ok');
      }),
    ).resolves.toBe('ok');

    expect(transactionOptions).toEqual({ maxWait: 1_000, timeout: 2_000 });
    expect(statement?.sql).toMatch(/set_config\(\s*'statement_timeout'/);
    expect(statement?.values).toContain('1000ms');
  });

  it('limita query pendente e observa rejeicao tardia sem unhandledRejection', async () => {
    jest.useFakeTimers();
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const late = deferred<string>();
      const prisma = {
        // Simula pool/driver que ignora seus proprios limites e nunca devolve
        // controle. Em producao o statement_timeout continua sendo a primeira
        // barreira, comprovada pelo teste anterior e pela integracao PostgreSQL.
        $transaction: jest.fn(() => late.promise),
      } as unknown as PrismaService;

      const pending = executeOutboxDatabaseTransaction(prisma, config(), () =>
        Promise.resolve('unused'),
      );
      const observed = expect(pending).rejects.toBeInstanceOf(
        OutboxDatabaseDeadlineExceeded,
      );

      await jest.advanceTimersByTimeAsync(4_000);
      await observed;
      late.reject(new Error('late driver rejection'));
      await jest.advanceTimersByTimeAsync(0);

      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
      jest.useRealTimers();
    }
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
