import { Logger } from '@nestjs/common';
import {
  OUTCOME_MAX_AGE_MIN,
  OutcomeEvaluationError,
  OutcomeService,
} from './outcome.service';

const tenantId = 'tenant-outcome-a';
const branchId = 'branch-outcome-a';
const decisionId = 'decision-outcome-a';
const tableId = 'table-outcome-a';
const decidedAt = new Date('2026-07-14T12:00:00.000Z');

function decision(
  decisionData: Record<string, unknown> = decisionDataFor('table_dirty'),
  createdAt = decidedAt,
) {
  return { id: decisionId, tenantId, branchId, createdAt, decisionData };
}

function decisionDataFor(kind: string) {
  const ref = `table:${tableId}`;
  return {
    evidence: [{ ref, kind }],
    grounded: [{ evidenceRefs: [ref] }],
    preserved: 'metadata',
  };
}

function build() {
  const prisma = {
    $queryRaw: jest.fn(),
    tableStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
    order: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { prisma, service: new OutcomeService(prisma as never) };
}

function sqlText(call: unknown[]): string {
  return Array.from(call[0] as readonly string[]).join('?');
}

describe('OutcomeService persistence and finalization', () => {
  afterEach(() => jest.restoreAllMocks());

  it('mantém parcial pendente antes de 45min e limita os sinais ao windowEnd', async () => {
    const { prisma, service } = build();
    const now = new Date(decidedAt.getTime() + 20 * 60_000);
    const secondTableId = 'table-outcome-b';
    const firstRef = `table:${tableId}`;
    const secondRef = `table:${secondTableId}`;
    const windowEnd = new Date(
      decidedAt.getTime() + OUTCOME_MAX_AGE_MIN * 60_000,
    );
    prisma.$queryRaw.mockResolvedValueOnce([
      decision({
        evidence: [
          { ref: firstRef, kind: 'table_dirty' },
          { ref: secondRef, kind: 'table_dirty' },
        ],
        grounded: [{ evidenceRefs: [firstRef, secondRef] }],
      }),
    ]);
    prisma.tableStatusHistory.findMany.mockResolvedValue([
      {
        tableId,
        fromStatus: 'DIRTY',
        toStatus: 'AVAILABLE',
        createdAt: new Date(decidedAt.getTime() + 15 * 60_000),
      },
    ]);

    await expect(service.evaluatePending(now)).resolves.toEqual({
      scanned: 1,
      finalized: 0,
      pending: 1,
      deduplicated: 0,
      failed: 0,
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    type SignalQuery = {
      where: {
        tenantId: string;
        branchId: string;
        createdAt: { gt: Date; lte: Date };
      };
    };
    const historyCalls = prisma.tableStatusHistory.findMany.mock
      .calls as unknown as Array<[SignalQuery]>;
    const orderCalls = prisma.order.findMany.mock.calls as unknown as Array<
      [SignalQuery]
    >;
    const historyQuery = historyCalls[0]?.[0];
    const orderQuery = orderCalls[0]?.[0];
    expect(historyQuery?.where).toMatchObject({
      tenantId,
      branchId,
      createdAt: { gt: decidedAt, lte: windowEnd },
    });
    expect(orderQuery?.where).toMatchObject({
      tenantId,
      branchId,
      createdAt: { gt: decidedAt, lte: windowEnd },
    });
  });

  it('finaliza cedo somente quando todas as refs já foram resolvidas', async () => {
    const { prisma, service } = build();
    const now = new Date(decidedAt.getTime() + 20 * 60_000);
    prisma.$queryRaw
      .mockResolvedValueOnce([decision()])
      .mockResolvedValueOnce([{ id: decisionId }]);
    prisma.tableStatusHistory.findMany.mockResolvedValue([
      {
        tableId,
        fromStatus: 'DIRTY',
        toStatus: 'AVAILABLE',
        createdAt: new Date(decidedAt.getTime() + 15 * 60_000),
      },
    ]);

    await expect(
      service.evaluatePending(now, { throwOnFailure: true }),
    ).resolves.toEqual({
      scanned: 1,
      finalized: 1,
      pending: 0,
      deduplicated: 0,
      failed: 0,
    });

    const casCall = prisma.$queryRaw.mock.calls[1] as unknown[];
    expect(sqlText(casCall)).toContain('jsonb_set');
    expect(sqlText(casCall)).toContain('AND "tenantId" = ?');
    expect(sqlText(casCall)).toContain('AND "branchId" = ?');
    expect(casCall.slice(1)).toEqual([
      expect.stringContaining('"resolved":1'),
      decisionId,
      tenantId,
      branchId,
    ]);
  });

  it('recupera backlog antigo sem limite inferior e finaliza ao completar a janela', async () => {
    const { prisma, service } = build();
    const now = new Date(decidedAt.getTime() + 2 * 24 * 60 * 60_000);
    prisma.$queryRaw
      .mockResolvedValueOnce([decision()])
      .mockResolvedValueOnce([{ id: decisionId }]);

    await expect(service.evaluatePending(now)).resolves.toMatchObject({
      scanned: 1,
      finalized: 1,
      pending: 0,
      failed: 0,
    });

    const selectionCall = prisma.$queryRaw.mock.calls[0] as unknown[];
    const selectionSql = sqlText(selectionCall);
    expect(selectionSql).toContain('"createdAt" <= ?');
    expect(selectionSql).not.toContain('"createdAt" >=');
    expect(selectionSql).toContain("? 'outcome'");
  });

  it('contabiliza como deduplicado quando outro executor vence o CAS', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw
      .mockResolvedValueOnce([decision({ evidence: [], grounded: [] })])
      .mockResolvedValueOnce([]);

    await expect(
      service.evaluatePending(new Date('2026-07-14T13:00:00Z')),
    ).resolves.toEqual({
      scanned: 1,
      finalized: 0,
      pending: 0,
      deduplicated: 1,
      failed: 0,
    });
  });

  it('propaga resultado estrito e registra erro sem ID, mensagem ou stack', async () => {
    const { prisma, service } = build();
    const rawMessage = 'password=super-secret database.internal';
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    prisma.$queryRaw.mockResolvedValueOnce([decision()]);
    prisma.tableStatusHistory.findMany.mockRejectedValue(new Error(rawMessage));

    await expect(
      service.evaluatePending(new Date('2026-07-14T13:00:00Z'), {
        throwOnFailure: true,
      }),
    ).rejects.toMatchObject({
      name: 'OutcomeEvaluationError',
      result: {
        scanned: 1,
        finalized: 0,
        pending: 0,
        deduplicated: 0,
        failed: 1,
      },
    } satisfies Partial<OutcomeEvaluationError>);

    const serializedLog = String(errorSpy.mock.calls[0]?.[0]);
    const parsed = JSON.parse(serializedLog) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      event: 'ai_outcome_evaluation_failed',
      scope: 'decision',
      errorType: 'Error',
    });
    expect(parsed.decisionRef).toMatch(/^[a-f0-9]{24}$/);
    expect(parsed.errorFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(serializedLog).not.toContain(decisionId);
    expect(serializedLog).not.toContain(rawMessage);
    expect(serializedLog).not.toContain('super-secret');
  });

  it('preserva tick(now): Promise<number> para o monitor legado', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw
      .mockResolvedValueOnce([decision({ evidence: [], grounded: [] })])
      .mockResolvedValueOnce([{ id: decisionId }]);

    await expect(
      service.tick(new Date('2026-07-14T13:00:00.000Z')),
    ).resolves.toBe(1);
  });
});
