import {
  DailySummaryService,
  dailyNarrativeIsGrounded,
} from './daily-summary.service';
import { assembleDaily, type DailyInputs } from './daily-summary';

describe('DailySummaryService read/refresh contract', () => {
  const tenantId = 'tenant-a';
  const branchId = 'branch-a';
  const now = new Date('2026-07-24T18:00:00.000Z');

  function summary() {
    const inputs: DailyInputs = {
      regionalization: {
        locale: 'pt-BR',
        currency: 'BRL',
        timeZone: 'America/Sao_Paulo',
      },
      date: '2026-07-24',
      revenueCents: 10000,
      bills: 2,
      sessionsClosed: 2,
      guests: 4,
      avgStayMin: 45,
      itemsMade: 8,
      avgPrepMin: 12,
      aiDecisions: 1,
      aiFeedbacks: 0,
      aiAccepted: 0,
      aiResolutionRate: null,
      aiBriefings: 1,
      aiCostCents: 0,
      aiCalls: 0,
      aiCacheHits: 0,
      avgTicketRefCents: null,
    };
    return assembleDaily(inputs, now);
  }

  function build(data: unknown) {
    const findFirst = jest.fn().mockResolvedValue(
      data === null
        ? null
        : {
            data,
          },
    );
    const branchFindUnique = jest.fn().mockResolvedValue({
      id: branchId,
      tenantId,
      locale: 'pt-BR',
      currency: 'BRL',
      timezone: 'America/Sao_Paulo',
    });
    const prisma = {
      aiInsight: { findFirst },
      branch: { findUnique: branchFindUnique },
    };
    const service = new DailySummaryService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, findFirst, branchFindUnique };
  }

  it('latest only reads the persisted summary and never computes or narrates', async () => {
    const persisted = summary();
    const { service, findFirst } = build(persisted);
    const compute = jest.spyOn(service, 'computeAndStore');

    await expect(service.latest(tenantId, branchId)).resolves.toEqual(
      persisted,
    );

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        tenantId,
        branchId,
        type: 'DAILY_SUMMARY',
        title: 'daily-summary',
      },
      orderBy: { createdAt: 'desc' },
      select: { data: true },
    });
    expect(compute).not.toHaveBeenCalled();
  });

  it('does not serve a summary materialized under obsolete branch regionalization', async () => {
    const persisted = summary();
    const { service, branchFindUnique } = build(persisted);
    branchFindUnique.mockResolvedValue({
      id: branchId,
      tenantId,
      locale: 'en-US',
      currency: 'USD',
      timezone: 'America/Manaus',
    });

    await expect(service.latest(tenantId, branchId)).resolves.toBeNull();
  });

  it('returns null for an absent materialized summary', async () => {
    const { service } = build(null);
    await expect(service.latest(tenantId, branchId)).resolves.toBeNull();
  });

  it('refresh is the explicit command that delegates to computeAndStore', async () => {
    const expected = summary();
    const { service } = build(null);
    const compute = jest
      .spyOn(service, 'computeAndStore')
      .mockResolvedValue(expected);

    await expect(service.refresh(tenantId, branchId, now)).resolves.toEqual(
      expected,
    );
    expect(compute).toHaveBeenCalledWith(tenantId, branchId, now);
  });

  it('rejects provider prose that introduces an unsupported figure', () => {
    const grounded = summary();
    expect(dailyNarrativeIsGrounded(grounded.narrative, grounded)).toBe(true);
    expect(
      dailyNarrativeIsGrounded(
        `${grounded.narrative} Receita projetada de R$ 999.999,00.`,
        grounded,
      ),
    ).toBe(false);
  });
});
