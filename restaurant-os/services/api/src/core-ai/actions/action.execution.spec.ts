import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  ActionRecoveryError,
  ActionService,
  AI_ACTION_POLICY_VERSION,
} from './action.service';

function fixture() {
  const observedAt = new Date('2026-07-13T12:00:00.000Z');
  const actionData = {
    tableId: 'table-1',
    ref: 'table:table-1',
    decisionId: 'decision-1',
    actionKey: 'table.mark_clean',
    expectedTableStatus: 'DIRTY',
    expectedTableUpdatedAt: observedAt.toISOString(),
  } as const;
  const recommendation = {
    id: 'recommendation-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    actionKey: 'table.mark_clean',
    actionData,
    status: 'PENDING',
    expiresAt: new Date(Date.now() + 60_000),
  };
  const execution = {
    id: 'execution-1',
    recommendationId: recommendation.id,
    tenantId: recommendation.tenantId,
    branchId: recommendation.branchId,
    actorId: 'user-1',
    automated: false,
    status: 'EXECUTING',
    actionKey: actionData.actionKey,
    actionVersion: 2,
    policyVersion: AI_ACTION_POLICY_VERSION,
    targetType: 'RestaurantTable',
    targetId: actionData.tableId,
    preconditionHash: createHash('sha256')
      .update(JSON.stringify(actionData))
      .digest('hex'),
    attempts: 1,
    nextAttemptAt: null,
    leaseToken: 'lease-1',
    leaseExpiresAt: new Date(Date.now() + 60_000),
    effectCommittedAt: null,
  };
  const recommendationCreate = jest.fn(
    (input: { data: Record<string, unknown> }) => {
      void input;
      return Promise.resolve({ id: 'recommendation-created' });
    },
  );

  const tx = {
    aiActionExecution: {
      upsert: jest.fn().mockResolvedValue({ ...execution, status: 'PENDING' }),
      updateMany: jest
        .fn()
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 }),
      update: jest.fn().mockResolvedValue(execution),
      findUnique: jest.fn(),
    },
    aiRecommendation: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: recommendationCreate,
      updateMany: jest
        .fn()
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    aiDecisionLog: {
      findFirst: jest.fn().mockResolvedValue({ id: 'decision-1' }),
    },
    aiFeedback: { create: jest.fn().mockResolvedValue({ id: 'feedback-1' }) },
  };
  const prisma = {
    aiRecommendation: {
      findFirst: jest.fn().mockResolvedValue(recommendation),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
    aiActionExecution: {
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    restaurantTable: {
      findFirst: jest.fn().mockResolvedValue({
        status: 'DIRTY',
        currentSessionId: null,
        updatedAt: observedAt,
      }),
    },
    aiDecisionLog: { findFirst: jest.fn().mockResolvedValue(null) },
    aiFeedback: { create: jest.fn() },
    $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
      operation(tx),
    ),
  };
  const users = {
    findAuthUserById: jest.fn().mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      authVersion: 1,
      permissions: ['table.manage'],
    }),
  };
  const tables = {
    updateStatus: jest.fn().mockResolvedValue({ id: 'table-1' }),
  };
  const audit = { create: jest.fn() };
  const bills = { requestPayment: jest.fn() };
  const domainEvents = { appendWithin: jest.fn().mockResolvedValue(null) };
  const usage = {
    reserveWithin: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
    finalizeWithin: jest.fn().mockResolvedValue({
      expired: false,
      reservation: { status: 'FINALIZED' },
    }),
    releaseWithin: jest.fn().mockResolvedValue({ count: 1 }),
  };

  const kitchen = { prioritizeTicket: jest.fn() };
  const products = { updateAvailability: jest.fn() };
  const procurement = { createPurchaseOrder: jest.fn() };
  const menuIntel = { currentMatrix: jest.fn().mockResolvedValue(null) };
  const demand = { currentForecast: jest.fn().mockResolvedValue(null) };

  const service = new ActionService(
    prisma as never,
    audit as never,
    users as never,
    tables as never,
    bills as never,
    usage as never,
    kitchen as never,
    products as never,
    procurement as never,
    menuIntel as never,
    demand as never,
    domainEvents as never,
  );

  return {
    service,
    prisma,
    tx,
    tables,
    bills,
    recommendation,
    execution,
    domainEvents,
    usage,
  };
}

describe('ActionService execution journal', () => {
  it('runs the autonomous governance guard inside claim before journal writes', async () => {
    const { service, tx, tables } = fixture();
    const guard = jest.fn().mockRejectedValue(new Error('emergency-stopped'));

    await expect(
      service.autoApply('tenant-1', 'branch-1', 'recommendation-1', guard),
    ).rejects.toThrow('emergency-stopped');

    expect(guard).toHaveBeenCalledWith(tx);
    expect(tx.aiActionExecution.upsert).not.toHaveBeenCalled();
    expect(tables.updateStatus).not.toHaveBeenCalled();
  });

  it('só marca APPLIED depois do efeito e finaliza journal/auditoria/evento juntos', async () => {
    const { service, tx, tables, domainEvents, usage } = fixture();

    const result = await service.apply(
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'operator@example.com',
        authVersion: 1,
      },
      'recommendation-1',
    );

    expect(result).toEqual({
      id: 'recommendation-1',
      executionId: 'execution-1',
      status: 'APPLIED',
      idempotent: false,
    });
    expect(tx.aiRecommendation.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ data: { status: 'EXECUTING' } }),
    );
    expect(tx.aiRecommendation.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'APPLIED',
          appliedBy: 'user-1',
        }) as unknown,
      }),
    );
    expect(tables.updateStatus).toHaveBeenCalledTimes(1);
    expect(tables.updateStatus).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-1' }),
      'table-1',
      expect.objectContaining({ status: 'AVAILABLE' }),
      { executionId: 'execution-1', leaseToken: 'lease-1' },
    );
    expect(tables.updateStatus.mock.invocationCallOrder[0]).toBeLessThan(
      tx.aiRecommendation.updateMany.mock.invocationCallOrder[1],
    );
    expect(tx.aiActionExecution.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUCCEEDED' }) as unknown,
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entity: 'AiActionExecution',
        }) as unknown,
      }),
    );
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        eventType: 'ai.action.succeeded',
        metadata: expect.objectContaining({
          policyVersion: AI_ACTION_POLICY_VERSION,
        }) as unknown,
      }),
    );
    expect(usage.reserveWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        metric: 'ai.executions.monthly',
        quantity: 1,
      }),
    );
    expect(usage.finalizeWithin).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'ai.executions.monthly',
      expect.stringMatching(/^ai-execution:/),
      1,
      { executionId: 'execution-1' },
    );
  });

  it('não repete o efeito quando outra requisição concluiu entre load e claim', async () => {
    const { service, prisma, tx, tables, execution, usage } = fixture();
    tx.aiActionExecution.upsert.mockResolvedValueOnce({
      ...execution,
      status: 'SUCCEEDED',
    });
    prisma.aiActionExecution.findUnique.mockResolvedValueOnce({
      id: execution.id,
      status: 'SUCCEEDED',
      result: { targetId: 'table-1' },
    });

    const result = await service.apply(
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'operator@example.com',
        authVersion: 1,
      },
      'recommendation-1',
    );

    expect(result).toMatchObject({
      executionId: 'execution-1',
      status: 'APPLIED',
      idempotent: true,
    });
    expect(tables.updateStatus).not.toHaveBeenCalled();
    expect(usage.reserveWithin).not.toHaveBeenCalled();
    expect(usage.releaseWithin).not.toHaveBeenCalled();
  });

  it('materializa e contabiliza uma recomendacao no mesmo commit', async () => {
    const { service, prisma, tx, usage } = fixture();
    prisma.aiRecommendation.findMany.mockResolvedValueOnce([]);

    await service.materializeFromBriefing(
      'tenant-1',
      'branch-1',
      'decision-1',
      [
        {
          text: 'A mesa precisa ser liberada.',
          evidenceRefs: ['table:table-1'],
          severity: 'warning',
        },
      ],
      [
        {
          ref: 'table:table-1',
          kind: 'table_dirty',
          summary: 'Mesa suja',
        },
      ],
      new Date('2026-07-13T12:00:00.000Z'),
    );

    const createCall = tx.aiRecommendation.create.mock.calls[0]?.[0];
    expect(createCall).toMatchObject({
      data: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        dedupeKey: 'table.mark_clean|table-1',
      },
    });
    expect(usage.reserveWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        metric: 'ai.recommendations.monthly',
        quantity: 1,
      }),
    );
    expect(usage.finalizeWithin).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'ai.recommendations.monthly',
      expect.stringMatching(/^ai-recommendation:/),
      1,
      { recommendationId: 'recommendation-created' },
    );
  });

  it('nao inicia o efeito quando a cota de execucoes acabou', async () => {
    const { service, tx, tables, usage } = fixture();
    usage.reserveWithin.mockRejectedValueOnce(new Error('execution quota'));

    await expect(
      service.apply(
        {
          sub: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'operator@example.com',
          authVersion: 1,
        },
        'recommendation-1',
      ),
    ).rejects.toThrow('execution quota');

    expect(tx.aiActionExecution.upsert).toHaveBeenCalledTimes(1);
    expect(tx.aiActionExecution.updateMany).not.toHaveBeenCalled();
    expect(tables.updateStatus).not.toHaveBeenCalled();
    expect(usage.finalizeWithin).not.toHaveBeenCalled();
  });

  it('expira sem agir quando a ocorrência da mesa mudou desde a evidência', async () => {
    const { service, prisma, tx, tables } = fixture();
    prisma.restaurantTable.findFirst.mockResolvedValueOnce({
      status: 'DIRTY',
      currentSessionId: null,
      updatedAt: new Date('2026-07-13T12:01:00.000Z'),
    });

    await expect(
      service.apply(
        {
          sub: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'operator@example.com',
          authVersion: 1,
        },
        'recommendation-1',
      ),
    ).rejects.toThrow('A ocorrência de limpeza mudou');

    expect(tables.updateStatus).not.toHaveBeenCalled();
    expect(tx.aiRecommendation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'EXPIRED' } }),
    );
  });

  it('rejeita contexto sem filial antes de consultar recomendações', async () => {
    const { service, prisma } = fixture();

    await expect(
      service.apply(
        {
          sub: 'user-1',
          tenantId: 'tenant-1',
          branchId: null,
          email: 'operator@example.com',
          authVersion: 1,
        },
        'recommendation-1',
      ),
    ).rejects.toThrow('Usuário sem filial ativa');
    expect(prisma.aiRecommendation.findFirst).not.toHaveBeenCalled();
  });

  it('agrega falha de recuperação sem registrar ID ou mensagem crus', async () => {
    const { service, prisma, execution, recommendation } = fixture();
    const secret = 'password=never-log recovery-secret';
    prisma.aiActionExecution.findMany.mockResolvedValueOnce([
      {
        ...execution,
        effectCommittedAt: new Date('2026-07-13T11:50:00.000Z'),
        heartbeatAt: new Date('2026-07-13T11:00:00.000Z'),
        recommendation: {
          actionData: recommendation.actionData,
          actionKey: recommendation.actionKey,
        },
      },
    ]);
    jest
      .spyOn(
        service as unknown as {
          completeExecution: (input: unknown) => Promise<boolean>;
        },
        'completeExecution',
      )
      .mockRejectedValueOnce(new Error(secret));
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(
      service.recoverStaleExecutions(new Date('2026-07-13T12:00:00.000Z')),
    ).rejects.toEqual(
      new ActionRecoveryError({ recoveredExecutions: 0, failed: 1 }),
    );

    const logged = errorSpy.mock.calls
      .map((call) => String(call[0] as unknown))
      .join('\n');
    expect(logged).toContain('ai_action_recovery_item_failed');
    expect(logged).not.toContain(execution.id);
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain('never-log');
  });

  it('confirma recovery e feedback no mesmo commit cercado', async () => {
    const { service, prisma, tx, execution, recommendation, domainEvents } =
      fixture();
    prisma.aiActionExecution.findMany.mockResolvedValueOnce([
      {
        ...execution,
        effectCommittedAt: new Date('2026-07-13T11:50:00.000Z'),
        heartbeatAt: new Date('2026-07-13T11:00:00.000Z'),
        recommendation: {
          actionData: recommendation.actionData,
          actionKey: recommendation.actionKey,
        },
      },
    ]);
    const backgroundExecution = {
      leaseName: 'sinapse.outcome.evaluate',
      fence: 8n,
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn().mockResolvedValue(undefined),
    };

    await expect(
      service.recoverStaleExecutions(
        new Date('2026-07-13T12:00:00.000Z'),
        backgroundExecution,
      ),
    ).resolves.toBe(1);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(backgroundExecution.assertOwnedWithin).toHaveBeenCalledWith(tx);
    expect(tx.aiActionExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUCCEEDED' }) as unknown,
      }),
    );
    expect(tx.aiFeedback.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          decisionLogId: 'decision-1',
          verdict: 'ACCEPTED',
        }) as unknown,
      }),
    );
    expect(domainEvents.appendWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ eventType: 'ai.action.succeeded' }),
    );
    expect(prisma.aiFeedback.create).not.toHaveBeenCalled();
  });
});
