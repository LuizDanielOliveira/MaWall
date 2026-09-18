import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { IdempotencyService } from './idempotency.service';

/**
 * O EFEITO POS-COMMIT QUE FALHAVA SEM DEIXAR RASTRO.
 *
 * O aviso de socket do painel e adiado para depois do commit
 * (`RealtimeService.emitToRooms` chama `deferAfterCommitIfActive`), entao ele
 * roda FORA do `try/catch` de quem o pediu. Quando o namespace falhava nesse
 * momento, a rejeicao morria dentro do `Promise.allSettled` do kernel, que
 * nao olhava o resultado nem logava: em producao nao havia como distinguir
 * "o evento saiu e a tela ignorou" de "o evento nunca saiu".
 *
 * Duas formas de falhar, e as duas precisam virar linha de log:
 *   - a rejeicao (callback `async` que rejeita);
 *   - o lancamento SINCRONO, que pior ainda escapava do `allSettled` inteiro
 *     e transformava um comando ja commitado em 500 na tela de quem agiu.
 *
 * O comando NAO pode falhar por causa do aviso: o efeito ja esta gravado.
 */
const base = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  actorId: 'actor-1',
  scope: 'courier-run.arrived',
  key: 'courier.arrived.delivery-1',
  request: { deliveryId: 'delivery-1' },
};

describe('efeito pos-commit que falha', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('a rejeicao do aviso vira warn com escopo, chave e motivo — e nao derruba o comando', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const handler = jest.fn().mockImplementation(() => {
      database.prisma.deferAfterCommit(() =>
        Promise.reject(new Error('namespace de socket indisponivel')),
      );
      return Promise.resolve({ ok: true });
    });

    await expect(
      service.runTransactional({ ...base, handler }),
    ).resolves.toEqual({ ok: true });

    const linhas = (warn.mock.calls as unknown[][]).map((call) =>
      String(call[0]),
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toContain('courier-run.arrived');
    expect(linhas[0]).toContain('courier.arrived.delivery-1');
    expect(linhas[0]).toContain('namespace de socket indisponivel');
  });

  it('o lancamento SINCRONO tambem e logado, e nao vira erro de um comando ja commitado', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const handler = jest.fn().mockImplementation(() => {
      database.prisma.deferAfterCommit(() => {
        throw new Error('emit sincrono explodiu');
      });
      return Promise.resolve({ ok: true });
    });

    await expect(
      service.runTransactional({ ...base, handler }),
    ).resolves.toEqual({ ok: true });

    const linhas = (warn.mock.calls as unknown[][]).map((call) =>
      String(call[0]),
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toContain('emit sincrono explodiu');
    // O recibo ficou COMPLETED: o aviso perdido nao desfaz o efeito.
    expect(database.rows()[0]).toMatchObject({ status: 'COMPLETED' });
  });

  it('o aviso que passa nao gera linha nenhuma', async () => {
    const database = fakeDatabase();
    const service = new IdempotencyService(database.prisma as never);
    const emitiu = jest.fn();
    const handler = jest.fn().mockImplementation(() => {
      database.prisma.deferAfterCommit(emitiu);
      return Promise.resolve({ ok: true });
    });

    await service.runTransactional({ ...base, handler });

    expect(emitiu).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

type Row = Record<string, unknown> & {
  id: string;
  tenantId: string;
  branchId: string | null;
  scope: string;
  key: string;
  status: string;
  requestHash: string | null;
  fingerprintVersion: number | null;
  receiptVersion: number | null;
  response: unknown;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  attemptCount: number;
};

function fakeDatabase() {
  let committedRows: Row[] = [];
  let queue = Promise.resolve();
  let deferredContext: Array<() => void | Promise<void>> | null = null;

  const prisma = {
    $transaction: jest.fn(
      <T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) => {
        const execute = async () => {
          const workingRows = structuredClone(committedRows);
          const tx = transactionClient(workingRows);
          const result = await operation(tx as never);
          committedRows = workingRows;
          return result;
        };
        const pending = queue.then(execute, execute);
        queue = pending.then(
          () => undefined,
          () => undefined,
        );
        return pending;
      },
    ),
    runWithTransaction: jest.fn(
      async <T>(
        _tx: Prisma.TransactionClient,
        operation: () => Promise<T>,
        afterCommit: Array<() => void | Promise<void>> = [],
      ) => {
        const previous = deferredContext;
        deferredContext = afterCommit;
        try {
          return await operation();
        } finally {
          deferredContext = previous;
        }
      },
    ),
    deferAfterCommit: jest.fn((operation: () => void | Promise<void>) => {
      if (!deferredContext) throw new Error('missing transaction context');
      deferredContext.push(operation);
    }),
  };

  return { prisma, rows: () => committedRows };
}

function transactionClient(rows: Row[]) {
  return {
    $queryRaw: jest.fn().mockResolvedValue([{ acquired: true }]),
    idempotencyKey: {
      findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(rows.find((row) => matches(row, where))),
      ),
      create: jest.fn(({ data }: { data: Row }) => {
        const row = structuredClone(data);
        rows.push(row);
        return Promise.resolve(row);
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const targets = rows.filter((row) => matches(row, where));
          for (const row of targets) applyData(row, data);
          return Promise.resolve({ count: targets.length });
        },
      ),
    },
  };
}

function matches(row: Row, where: Record<string, unknown>) {
  return Object.entries(where).every(([field, expected]) => {
    if (
      expected &&
      typeof expected === 'object' &&
      'in' in expected &&
      Array.isArray(expected.in)
    ) {
      return expected.in.includes(row[field]);
    }
    return row[field] === expected;
  });
}

function applyData(row: Row, data: Record<string, unknown>) {
  for (const [field, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === 'object' &&
      'increment' in value &&
      typeof value.increment === 'number'
    ) {
      row[field] = Number(row[field] ?? 0) + value.increment;
    } else {
      row[field] = structuredClone(value);
    }
  }
}
