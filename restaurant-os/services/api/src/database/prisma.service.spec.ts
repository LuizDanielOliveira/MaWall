import { AsyncLocalStorage } from 'node:async_hooks';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  createTenantGuardTransactionInvoker,
  DatabaseStartupUnavailableError,
  PrismaService,
  TenantGuardCanaryDatabaseScopeError,
  waitForDatabaseReadiness,
} from './prisma.service';
import { TenantContextService } from './tenant-context.service';

describe('waitForDatabaseReadiness', () => {
  it('repete com backoff limitado ate a consulta funcionar', async () => {
    const probe = jest
      .fn<Promise<void>, []>()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValue(undefined);
    const sleep = jest
      .fn<Promise<void>, [number]>()
      .mockResolvedValue(undefined);

    await waitForDatabaseReadiness(probe, {
      maxAttempts: 5,
      initialDelayMs: 100,
      maxDelayMs: 150,
      sleep,
    });

    expect(probe).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[100], [150]]);
  });

  it('encerra apos o limite com erro sanitizado e sem encadear o erro Prisma', async () => {
    const leakedDatabaseUrl =
      'postgresql://admin@database.internal:5432/restaurant_os';
    const prismaFailure = new Error(
      `Invalid prisma query against ${leakedDatabaseUrl}`,
    );
    prismaFailure.stack = `PrismaClientKnownRequestError: ${leakedDatabaseUrl}\n at PrismaClient.query`;
    const probe = jest.fn<Promise<void>, []>().mockRejectedValue(prismaFailure);
    const sleep = jest
      .fn<Promise<void>, [number]>()
      .mockResolvedValue(undefined);

    let received: unknown;
    try {
      await waitForDatabaseReadiness(probe, {
        maxAttempts: 3,
        initialDelayMs: 10,
        maxDelayMs: 20,
        sleep,
      });
    } catch (error) {
      received = error;
    }

    expect(received).toBeInstanceOf(DatabaseStartupUnavailableError);
    expect(received).toMatchObject({
      name: 'DatabaseStartupUnavailableError',
      message: 'PostgreSQL indisponivel apos 3 tentativas de inicializacao.',
    });
    expect(String(received)).not.toContain(leakedDatabaseUrl);
    expect((received as Error).stack).not.toContain('PrismaClient');
    expect((received as Error & { cause?: unknown }).cause).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[10], [20]]);
  });
});

describe('PrismaService bootstrap', () => {
  it('so conclui a inicializacao depois de executar SELECT 1', async () => {
    const connect = jest.fn<Promise<void>, []>().mockResolvedValue(undefined);
    const query = jest
      .fn<Promise<Array<{ '?column?': number }>>, [TemplateStringsArray]>()
      .mockResolvedValue([{ '?column?': 1 }]);
    const prisma = {
      $connect: connect,
      $queryRaw: query,
      tenantContext: new TenantContextService(),
    } as unknown as PrismaService;

    await PrismaService.prototype.onModuleInit.call(prisma);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toEqual(['SELECT 1']);
  });

  it('valida existencia e ownership tenant/branch do canario antes do trafego', async () => {
    const tenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const branchId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const tenantContext = canaryContext(tenantId, branchId);
    const tenantFind = jest.fn().mockResolvedValue({ id: tenantId });
    const branchFind = jest.fn().mockResolvedValue({ id: branchId });
    const prisma = {
      $connect: jest.fn().mockResolvedValue(undefined),
      $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      tenantContext,
      tenant: { findUnique: tenantFind },
      branch: { findFirst: branchFind },
    } as unknown as PrismaService;

    await PrismaService.prototype.onModuleInit.call(prisma);

    expect(tenantFind).toHaveBeenCalledWith({
      where: { id: tenantId },
      select: { id: true },
    });
    expect(branchFind).toHaveBeenCalledWith({
      where: { id: branchId, tenantId },
      select: { id: true },
    });
  });

  it.each([
    ['tenant ausente', null, { id: 'branch' }],
    ['branch sem ownership', { id: 'tenant' }, null],
  ])(
    'falha fechado com erro sanitizado para %s',
    async (_case, tenant, branch) => {
      const tenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const branchId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const prisma = {
        $connect: jest.fn().mockResolvedValue(undefined),
        $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
        tenantContext: canaryContext(tenantId, branchId),
        tenant: { findUnique: jest.fn().mockResolvedValue(tenant) },
        branch: { findFirst: jest.fn().mockResolvedValue(branch) },
      } as unknown as PrismaService;

      let received: unknown;
      try {
        await PrismaService.prototype.onModuleInit.call(prisma);
      } catch (error) {
        received = error;
      }

      expect(received).toBeInstanceOf(TenantGuardCanaryDatabaseScopeError);
      expect(received).toMatchObject({
        code: 'TENANT_GUARD_CANARY_DATABASE_SCOPE_INVALID',
        scopeIndex: 0,
      });
      expect(String(received)).not.toContain(tenantId);
      expect(String(received)).not.toContain(branchId);
    },
  );
});

function canaryContext(tenantId: string, branchId: string) {
  const scopes = JSON.stringify({
    version: 1,
    change_id: 'CHG-20260813-001',
    scopes: [{ tenant_id: tenantId, branch_id: branchId, action: 'enforce' }],
  });
  return new TenantContextService({
    get: (key: string) =>
      key === 'TENANT_GUARD_MODE'
        ? 'canary'
        : key === 'TENANT_GUARD_CANARY_SCOPES'
          ? scopes
          : key === 'NODE_ENV'
            ? 'production'
            : undefined,
  } as ConfigService);
}

describe('PrismaService transaction routing', () => {
  it('mantem callback e options no client guardado e registra o mesmo tx para sondas', async () => {
    const guardedTx = {
      marker: 'tenant-guard-still-installed',
    } as unknown as Prisma.TransactionClient;
    const options = { isolationLevel: 'Serializable', timeout: 12_345 };
    const transaction = jest.fn(
      (operation: unknown, receivedOptions?: unknown) => {
        expect(receivedOptions).toBe(options);
        return Promise.resolve(
          (operation as (tx: Prisma.TransactionClient) => unknown)(guardedTx),
        );
      },
    );
    const runWithProbeTransaction = jest.fn(
      (_tx: Prisma.TransactionClient, operation: () => unknown) => operation(),
    );
    const invoke = createTenantGuardTransactionInvoker(
      transaction,
      runWithProbeTransaction,
    );
    const callback = jest.fn((tx: Prisma.TransactionClient) => tx);

    await expect(invoke(callback, options)).resolves.toBe(guardedTx);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0]?.[1]).toBe(options);
    expect(runWithProbeTransaction).toHaveBeenCalledWith(
      guardedTx,
      expect.any(Function),
    );
    expect(callback).toHaveBeenCalledWith(guardedTx);
  });

  it('deixa a forma batch e suas options completamente intocadas', () => {
    const batch = Object.freeze([{ query: 'one' }, { query: 'two' }]);
    const options = Object.freeze({ isolationLevel: 'Serializable' });
    const transaction = jest
      .fn<unknown, [unknown, unknown?]>()
      .mockReturnValue('batch-result');
    const runWithProbeTransaction = jest.fn();
    const invoke = createTenantGuardTransactionInvoker(
      transaction,
      runWithProbeTransaction,
    );

    expect(invoke(batch, options)).toBe('batch-result');
    expect(transaction).toHaveBeenCalledWith(batch, options);
    expect(transaction.mock.calls[0]?.[0]).toBe(batch);
    expect(transaction.mock.calls[0]?.[1]).toBe(options);
    expect(runWithProbeTransaction).not.toHaveBeenCalled();
  });

  it('runWithTransaction compartilha tx com sondas e preserva afterCommit ambiente', async () => {
    const transactionContext = new AsyncLocalStorage<{
      tx: Prisma.TransactionClient;
      afterCommit: Array<() => void | Promise<void>>;
    }>();
    const tenantGuardProbeTransaction =
      new AsyncLocalStorage<Prisma.TransactionClient>();
    const prisma = {
      transactionContext,
      tenantGuardProbeTransaction,
    } as unknown as PrismaService;
    const tx = { marker: 'ambient-tx' } as unknown as Prisma.TransactionClient;
    const afterCommit: Array<() => void | Promise<void>> = [];
    const deferred = jest.fn();

    await PrismaService.prototype.runWithTransaction.call(
      prisma,
      tx,
      () => {
        expect(tenantGuardProbeTransaction.getStore()).toBe(tx);
        PrismaService.prototype.deferAfterCommit.call(prisma, deferred);
        return Promise.resolve();
      },
      afterCommit,
    );

    expect(afterCommit).toEqual([deferred]);
  });
});
