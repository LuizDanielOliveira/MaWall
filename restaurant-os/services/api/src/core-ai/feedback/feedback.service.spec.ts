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
  return { tx, prisma, service: new FeedbackService(prisma as never) };
}

function sqlText(call: unknown[]): string {
  return Array.from(call[0] as readonly string[]).join('?');
}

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
    expect(tx.aiFeedback.create).toHaveBeenCalledWith({
      data: {
        tenantId,
        branchId,
        decisionLogId,
        verdict: AiFeedbackVerdict.ACCEPTED,
        note: 'útil',
        createdBy: 'user-a',
      },
    });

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
