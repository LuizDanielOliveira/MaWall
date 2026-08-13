import { IdempotencyKeyStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import {
  IdempotencyService,
  reconciliationConfirmation,
} from './idempotency.service';

const options = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  scope: 'http:user-1:POST:/roles',
  key: 'request-key-123',
  request: { body: { name: 'Gerente' } },
};
const requestHash = createHash('sha256')
  .update(JSON.stringify(options.request))
  .digest('hex');

function fixture(existing: Record<string, unknown> | null = null) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    idempotencyKey: {
      findUnique: jest.fn().mockResolvedValue(existing),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(existing),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'key-1' }),
      update: jest.fn().mockResolvedValue({ id: 'key-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    externalPaymentRecord: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    auditLog: {
      create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
    },
  } as Record<string, unknown> & {
    $transaction?: jest.Mock;
    $queryRaw: jest.Mock;
    idempotencyKey: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    externalPaymentRecord: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
    };
    auditLog: { create: jest.Mock };
  };
  prisma.$transaction = jest.fn(
    (operation: (client: typeof prisma) => unknown) => operation(prisma),
  );
  return {
    prisma,
    service: new IdempotencyService(prisma as never),
  };
}

describe('IdempotencyService conservative HTTP boundary', () => {
  it('returns a durably completed response without invoking the handler', async () => {
    const { service } = fixture({
      id: 'key-1',
      status: IdempotencyKeyStatus.COMPLETED,
      requestHash,
      response: { id: 'role-1' },
      expiresAt: new Date(Date.now() + 60_000),
    });
    const handler = jest.fn();

    await expect(service.run({ ...options, handler })).resolves.toEqual({
      id: 'role-1',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('never reexecutes a command explicitly reconciled without an outcome', async () => {
    const { service } = fixture({
      id: 'key-1',
      status: IdempotencyKeyStatus.COMPLETED,
      requestHash,
      response: { _idempotencyOutcome: 'RECONCILED_NO_REEXECUTE' },
      expiresAt: new Date('9999-12-31T23:59:59.999Z'),
    });
    const handler = jest.fn();

    await expect(service.run({ ...options, handler })).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_RECONCILED_NO_RETRY' },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    [IdempotencyKeyStatus.IN_PROGRESS, 'IDEMPOTENCY_OUTCOME_UNKNOWN'],
    [IdempotencyKeyStatus.FAILED, 'IDEMPOTENCY_OUTCOME_UNKNOWN'],
  ])(
    'never reacquires an ambiguous %s command after its lease expires',
    async (status, code) => {
      const { service, prisma } = fixture({
        id: 'key-1',
        status,
        requestHash,
        response: null,
        expiresAt: new Date(0),
      });
      const handler = jest.fn();

      await expect(service.run({ ...options, handler })).rejects.toMatchObject({
        response: { code },
      });
      expect(handler).not.toHaveBeenCalled();
      expect(prisma.idempotencyKey.updateMany).not.toHaveBeenCalled();
    },
  );

  it('keeps the command ambiguous when the handler rejects after acquisition', async () => {
    const { service, prisma } = fixture();
    const failure = new Error('post-commit audit unavailable');

    await expect(
      service.run({
        ...options,
        handler: jest.fn().mockRejectedValue(failure),
      }),
    ).rejects.toBe(failure);
    expect(prisma.idempotencyKey.updateMany).not.toHaveBeenCalled();
  });

  it('recovers a linked domain effect without reexecuting the handler', async () => {
    const { service, prisma } = fixture({
      id: 'key-1',
      status: IdempotencyKeyStatus.IN_PROGRESS,
      requestHash,
      response: null,
      expiresAt: new Date('9999-12-31T23:59:59.999Z'),
      leaseExpiresAt: new Date(0),
    });
    const recovered = { id: 'bill-1', status: 'PAID' };
    const handler = jest.fn();

    await expect(
      service.run({
        ...options,
        serializeResult: (result: typeof recovered) => ({ billId: result.id }),
        recoverResult: jest.fn().mockResolvedValue({ result: recovered }),
        handler,
      }),
    ).resolves.toEqual(recovered);

    expect(handler).not.toHaveBeenCalled();
    expect(prisma.idempotencyKey.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'key-1',
          status: {
            in: [IdempotencyKeyStatus.IN_PROGRESS, IdempotencyKeyStatus.FAILED],
          },
        }) as unknown,
        data: expect.objectContaining({
          response: { billId: 'bill-1' },
        }) as unknown,
      }),
    );
  });

  it('does not mark FAILED when response finalization fails after the handler resolved', async () => {
    const { service, prisma } = fixture();
    prisma.idempotencyKey.updateMany.mockRejectedValueOnce(
      new Error('database connection lost'),
    );
    const handler = jest.fn().mockResolvedValue({ id: 'role-1' });

    await expect(service.run({ ...options, handler })).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_OUTCOME_UNKNOWN' },
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(prisma.idempotencyKey.updateMany).toHaveBeenCalledTimes(1);
  });

  it('bounds ambiguous commands per tenant before acquiring another key', async () => {
    const { service, prisma } = fixture();
    prisma.idempotencyKey.count.mockResolvedValue(10_000);
    const handler = jest.fn();

    await expect(service.run({ ...options, handler })).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_AMBIGUOUS_LIMIT_REACHED' },
    });
    expect(prisma.idempotencyKey.create).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(prisma.idempotencyKey.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenantId: options.tenantId,
        fingerprintVersion: null,
      }) as unknown,
    });
  });

  it('stores a minimal result and rebuilds the replay response when requested', async () => {
    const first = fixture();
    const expiresAt = new Date('9999-12-31T23:59:59.999Z');
    await expect(
      first.service.run({
        ...options,
        expiresAt,
        serializeResult: (result: { id: string; privateValue: string }) => ({
          id: result.id,
        }),
        handler: jest
          .fn()
          .mockResolvedValue({ id: 'bill-1', privateValue: 'sensitive' }),
      }),
    ).resolves.toMatchObject({ id: 'bill-1' });
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const created = first.prisma.idempotencyKey.create.mock.calls[0]?.[0] as {
      data: { expiresAt: Date };
    };
    const finalized =
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      first.prisma.idempotencyKey.updateMany.mock.calls[0]?.[0] as {
        data: { response: unknown };
      };
    expect(created.data.expiresAt).toEqual(expiresAt);
    expect(finalized.data.response).toEqual({ id: 'bill-1' });

    const replay = fixture({
      id: 'key-1',
      status: IdempotencyKeyStatus.COMPLETED,
      requestHash,
      response: { id: 'bill-1' },
      expiresAt,
    });
    const replayResult = jest.fn().mockResolvedValue({
      id: 'bill-1',
      currentStatus: 'PAID',
    });
    await expect(
      replay.service.run({
        ...options,
        expiresAt,
        replayResult,
        handler: jest.fn(),
      }),
    ).resolves.toMatchObject({ currentStatus: 'PAID' });
    expect(replayResult).toHaveBeenCalledWith({ id: 'bill-1' });
  });

  it('lists ambiguous commands without exposing the raw key or response', async () => {
    const { service, prisma } = fixture();
    prisma.idempotencyKey.findMany.mockResolvedValue([
      {
        id: 'key-1',
        branchId: 'branch-1',
        scope: options.scope,
        key: options.key,
        requestHash,
        response: { customer: { email: 'private@example.com' } },
        status: IdempotencyKeyStatus.IN_PROGRESS,
        resourceType: 'Role',
        resourceId: 'role-1',
        expiresAt: new Date(0),
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ]);

    const [command] = await service.listAmbiguous(
      options.tenantId,
      options.branchId,
      50,
    );

    expect(prisma.idempotencyKey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: options.tenantId,
          branchId: options.branchId,
          fingerprintVersion: null,
        }) as unknown,
      }),
    );

    expect(command).not.toHaveProperty('key');
    expect(command).not.toHaveProperty('response');
    expect(command.linkedEffect).toBeNull();
    expect(command.keyFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(command.confirmation).toBe(
      reconciliationConfirmation(
        'key-1',
        IdempotencyKeyStatus.IN_PROGRESS,
        command.keyFingerprint,
        requestHash,
      ),
    );
  });

  it('keeps a versioned retryable FAILED outside the ambiguous operator lane', async () => {
    const command = {
      id: 'kernel-retryable-1',
      tenantId: options.tenantId,
      branchId: options.branchId,
      scope: `branch:${options.branchId}:proof.retryable`,
      key: options.key,
      requestHash,
      fingerprintVersion: 1,
      receiptVersion: 1,
      status: IdempotencyKeyStatus.FAILED,
      response: null,
      resourceType: null,
      resourceId: null,
      expiresAt: new Date('9999-12-31T23:59:59.999Z'),
      failedAt: new Date(0),
      lastFailureCode: 'COMMAND_FAILED',
    };
    const { service, prisma } = fixture(command);

    await service.ambiguousLoad(options.tenantId, options.branchId);
    await service.listAmbiguous(options.tenantId, options.branchId);

    expect(prisma.idempotencyKey.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        fingerprintVersion: null,
      }) as unknown,
    });
    expect(prisma.idempotencyKey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          fingerprintVersion: null,
        }) as unknown,
      }),
    );

    prisma.$queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([]);
    await expect(
      service.reconcileAmbiguous({
        tenantId: options.tenantId,
        branchId: options.branchId,
        actorId: 'owner-1',
        id: command.id,
        confirmation: 'RECONCILE_IDEMPOTENCY|never-visible',
        reason: 'Journal versionado deve retornar somente ao kernel.',
      }),
    ).rejects.toThrow('Comando idempotente nao encontrado.');

    const rawCalls = prisma.$queryRaw.mock.calls as unknown as Array<
      [
        {
          strings: readonly string[];
        },
      ]
    >;
    expect(rawCalls.at(-1)?.[0].strings.join(' ')).toContain(
      '"fingerprintVersion" IS NULL',
    );
    expect(prisma.idempotencyKey.findFirst).not.toHaveBeenCalled();
    expect(prisma.idempotencyKey.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('reconciles an ambiguous command into a permanent non-replay sentinel and audits it', async () => {
    const command = {
      id: 'key-1',
      tenantId: options.tenantId,
      branchId: options.branchId,
      scope: options.scope,
      key: options.key,
      requestHash,
      fingerprintVersion: null,
      status: IdempotencyKeyStatus.IN_PROGRESS,
      response: null,
      resourceType: 'Role',
      resourceId: 'role-1',
      expiresAt: new Date(0),
    };
    const { service, prisma } = fixture(command);
    const fingerprint = createHash('sha256').update(options.key).digest('hex');

    await expect(
      service.reconcileAmbiguous({
        tenantId: options.tenantId,
        branchId: options.branchId,
        actorId: 'owner-1',
        id: command.id,
        confirmation: reconciliationConfirmation(
          command.id,
          command.status,
          fingerprint,
          requestHash,
        ),
        reason: 'Operação verificada manualmente no recurso de destino.',
      }),
    ).resolves.toEqual({
      id: command.id,
      status: 'RECONCILED',
      duplicate: false,
    });
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const reconciled = prisma.idempotencyKey.updateMany.mock.calls[0]?.[0] as {
      where: { id: string };
      data: { status: IdempotencyKeyStatus; response: unknown };
    };
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const audit = prisma.auditLog.create.mock.calls[0]?.[0] as {
      data: { action: string; entityId: string };
    };
    expect(reconciled.where.id).toBe(command.id);
    expect(reconciled.data).toMatchObject({
      status: IdempotencyKeyStatus.COMPLETED,
      response: { _idempotencyOutcome: 'RECONCILED_NO_REEXECUTE' },
    });
    expect(audit.data).toMatchObject({
      action: 'idempotency.command_reconciled',
      entityId: command.id,
    });
  });

  it('does not expose or reconcile a command from another branch', async () => {
    const command = {
      id: 'key-other-branch',
      tenantId: options.tenantId,
      branchId: 'branch-2',
      scope: options.scope,
      key: options.key,
      requestHash,
      status: IdempotencyKeyStatus.IN_PROGRESS,
      response: null,
      resourceType: 'Bill',
      resourceId: 'bill-other-branch',
      expiresAt: new Date(0),
    };
    const { service, prisma } = fixture(command);
    prisma.$queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([]);

    await expect(
      service.reconcileAmbiguous({
        tenantId: options.tenantId,
        branchId: options.branchId,
        actorId: 'manager-branch-1',
        id: command.id,
        confirmation: 'RECONCILE_IDEMPOTENCY|not-observable-cross-branch',
        reason: 'Tentativa deliberada de atravessar o escopo da filial.',
      }),
    ).rejects.toThrow('Comando idempotente nao encontrado.');

    const rawCalls = prisma.$queryRaw.mock.calls as unknown as Array<
      [
        {
          strings: readonly string[];
          values: readonly unknown[];
        },
      ]
    >;
    const lockQuery = rawCalls[1]?.[0];
    if (!lockQuery) throw new Error('Expected scoped row-lock query');
    expect(lockQuery.strings.join(' ')).toContain('"branchId"');
    expect(lockQuery.values).toContain(options.branchId);
    expect(prisma.idempotencyKey.findFirst).not.toHaveBeenCalled();
    expect(prisma.externalPaymentRecord.findFirst).not.toHaveBeenCalled();
    expect(prisma.idempotencyKey.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses to reconcile an IN_PROGRESS command while its lease is active', async () => {
    const command = {
      id: 'key-active',
      tenantId: options.tenantId,
      branchId: options.branchId,
      scope: options.scope,
      key: options.key,
      requestHash,
      status: IdempotencyKeyStatus.IN_PROGRESS,
      response: null,
      resourceType: null,
      resourceId: null,
      expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, prisma } = fixture(command);
    const fingerprint = createHash('sha256').update(options.key).digest('hex');

    await expect(
      service.reconcileAmbiguous({
        tenantId: options.tenantId,
        branchId: options.branchId,
        actorId: 'owner-1',
        id: command.id,
        confirmation: reconciliationConfirmation(
          command.id,
          command.status,
          fingerprint,
          requestHash,
        ),
        reason: 'Tentativa durante o lease ainda ativo.',
      }),
    ).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_COMMAND_STILL_PENDING' },
    });
    expect(prisma.idempotencyKey.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('recovers a linked payment after the lease expires even when retention is permanent', async () => {
    const command = {
      id: 'key-payment',
      tenantId: options.tenantId,
      branchId: options.branchId,
      scope: 'bill.register-payment',
      key: options.key,
      requestHash,
      status: IdempotencyKeyStatus.IN_PROGRESS,
      response: null,
      resourceType: 'Bill',
      resourceId: 'bill-1',
      expiresAt: new Date('9999-12-31T23:59:59.999Z'),
      leaseExpiresAt: new Date(0),
      lockedAt: new Date(0),
    };
    const { service, prisma } = fixture(command);
    prisma.externalPaymentRecord.findFirst.mockResolvedValue({
      id: 'payment-1',
      billId: 'bill-1',
      createdAt: new Date(0),
    });
    const fingerprint = createHash('sha256').update(options.key).digest('hex');

    await expect(
      service.reconcileAmbiguous({
        tenantId: options.tenantId,
        branchId: options.branchId,
        actorId: 'owner-1',
        id: command.id,
        confirmation: reconciliationConfirmation(
          command.id,
          command.status,
          fingerprint,
          requestHash,
        ),
        reason: 'Pagamento vinculado confirmado pelo journal transacional.',
      }),
    ).resolves.toEqual({
      id: command.id,
      status: 'RECOVERED',
      duplicate: false,
      resourceType: 'Bill',
      resourceId: 'bill-1',
    });

    expect(prisma.idempotencyKey.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: IdempotencyKeyStatus.COMPLETED,
          response: { billId: 'bill-1' },
          resourceType: 'Bill',
          resourceId: 'bill-1',
        }) as unknown,
      }),
    );
  });
});
