import { NotFoundException } from '@nestjs/common';
import { AiFeedbackVerdict } from '@prisma/client';
import { FeedbackService } from './feedback.service';

const tenantId = 'tenant-feedback-a';
const branchId = 'branch-feedback-a';
const decisionLogId = 'decision-feedback-a';

function build(
  options: { decisionExists?: boolean; rawRows?: unknown[] } = {},
) {
  const tx = {
    aiDecisionLog: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.decisionExists === false ? null : { id: decisionLogId },
        ),
    },
    aiFeedback: {
      create: jest.fn().mockResolvedValue({ id: 'feedback-a' }),
      upsert: jest.fn().mockResolvedValue({ id: 'feedback-a' }),
    },
    $queryRaw: jest
      .fn()
      .mockResolvedValue(options.rawRows ?? [{ id: decisionLogId }]),
  };
  const prisma = {
    $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
      Promise.resolve(operation(tx)),
    ),
  };
  const realtime = { emitToBranch: jest.fn() };
  return {
    tx,
    prisma,
    realtime,
    service: new FeedbackService(prisma as never, realtime as never),
  };
}

function sqlText(call: unknown[]): string {
  return Array.from(call[0] as readonly string[]).join('?');
}

describe('FeedbackService revision event', () => {
  it('avisa o painel (ai.feedback.recorded) depois de gravar o feedback', async () => {
    const harness = build();
    await harness.service.record(
      tenantId,
      branchId,
      decisionLogId,
      AiFeedbackVerdict.ACCEPTED,
      undefined,
      'user-a',
    );
    expect(harness.realtime.emitToBranch).toHaveBeenCalledTimes(1);
    expect(harness.realtime.emitToBranch).toHaveBeenCalledWith(
      tenantId,
      branchId,
      'ai.feedback.recorded',
      expect.objectContaining({
        decisionLogId,
        feedbackId: 'feedback-a',
        verdict: AiFeedbackVerdict.ACCEPTED,
      }),
    );
    const call = harness.realtime.emitToBranch.mock.calls[0] as [
      string,
      string,
      string,
      { recordedAt?: unknown },
    ];
    expect(typeof call[3].recordedAt).toBe('string');
  });

  it('nao avisa quando a decisao nao existe (transacao nem chega a gravar)', async () => {
    const harness = build({ decisionExists: false });
    await expect(
      harness.service.record(
        tenantId,
        branchId,
        decisionLogId,
        AiFeedbackVerdict.ACCEPTED,
        undefined,
        'user-a',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(harness.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('sem RealtimeService o registro continua igual, so sem aviso', async () => {
    const { prisma } = build();
    const service = new FeedbackService(prisma as never);
    await expect(
      service.record(
        tenantId,
        branchId,
        decisionLogId,
        AiFeedbackVerdict.REJECTED,
        undefined,
        'user-a',
      ),
    ).resolves.toEqual({ id: 'feedback-a' });
  });
});

describe('FeedbackService atomic granular merge', () => {
  it('grava feedback e merge granular na mesma transação tenant-scoped', async () => {
    const { tx, prisma, service } = build();

    await expect(
      service.record(
        tenantId,
        branchId,
        decisionLogId,
        AiFeedbackVerdict.ACCEPTED,
        'útil',
        'user-a',
        'table:42',
      ),
    ).resolves.toEqual({ id: 'feedback-a' });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.aiDecisionLog.findFirst).toHaveBeenCalledWith({
      where: { id: decisionLogId, tenantId, branchId },
      select: { id: true },
    });
    expect(tx.aiFeedback.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          tenantId,
          branchId,
          decisionLogId,
          verdict: AiFeedbackVerdict.ACCEPTED,
          note: 'útil',
          createdBy: 'user-a',
        }) as unknown,
      }),
    );

    const mergeCall = tx.$queryRaw.mock.calls[0] as unknown[];
    const sql = sqlText(mergeCall);
    expect(sql).toContain('jsonb_set');
    expect(sql).toContain("'{statementFeedback}'");
    expect(sql).toContain('jsonb_build_object(?::text, ?::text)');
    expect(sql).toContain('AND "tenantId" = ?');
    expect(sql).toContain('AND "branchId" = ?');
    expect(mergeCall.slice(1)).toEqual([
      'table:42',
      AiFeedbackVerdict.ACCEPTED,
      decisionLogId,
      tenantId,
      branchId,
    ]);
  });

  it('não toca decisionData quando o feedback não é granular', async () => {
    const { tx, service } = build();

    await service.record(
      tenantId,
      branchId,
      decisionLogId,
      AiFeedbackVerdict.IGNORED,
      undefined,
      undefined,
    );

    expect(tx.aiFeedback.create).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('falha fechado antes da escrita quando a decisão não pertence ao tenant/filial', async () => {
    const { tx, service } = build({ decisionExists: false });

    await expect(
      service.record(
        'tenant-invasor',
        branchId,
        decisionLogId,
        AiFeedbackVerdict.ACCEPTED,
        undefined,
        undefined,
        'table:42',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(tx.aiFeedback.create).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('reverte a operação lógica quando o merge tenant-scoped não encontra a decisão', async () => {
    const { tx, service } = build({ rawRows: [] });

    await expect(
      service.record(
        tenantId,
        branchId,
        decisionLogId,
        AiFeedbackVerdict.REJECTED,
        undefined,
        undefined,
        'table:42',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(tx.aiFeedback.create).toHaveBeenCalledTimes(1);
  });
});
