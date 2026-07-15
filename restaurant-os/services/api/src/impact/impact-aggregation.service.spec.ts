import type { PrismaService } from '../database/prisma.service';
import { ImpactAggregationService } from './impact-aggregation.service';

function aggregateRow(period: 'current' | 'baseline') {
  return {
    period,
    deadlineTotal: period === 'current' ? 120_000 : 100_000,
    deadlineBreached: period === 'current' ? 15_000 : 20_000,
    sessionTotal: 5_000,
    sessionMinutes: 200_000,
    sessionP50: 35,
    sessionP95: 80,
    activeIngredients: 450,
    stockoutIngredients: 3,
    stockoutBreakdown: [{ key: 'Tomate', label: 'Tomate', value: 0 }],
    orderTotal: 80_000,
    orderCancelled: 800,
    cancellationReasons: 760,
    cancellationBreakdown: [{ key: 'DELIVERY', label: 'DELIVERY', value: 800 }],
    registerTotal: 300,
    reconciledRegisters: 280,
    expectedCashCents: 9_000_000,
    absoluteDivergenceCents: 9_000,
    signedDivergenceCents: -1_500,
    deliveryTotal: 20_000,
    deliveryPromised: 19_000,
    deliveryLate: 950,
    deliveryFrozenPromises: 19_000,
    deliveryP50: 0,
    deliveryP95: 12,
    exposureTotal: 10_000,
    exposureExposed: 8_000,
    exposureDecided: 6_000,
    exposureAccepted: 4_500,
    feedbackDecided: 0,
    feedbackAccepted: 0,
    decisionTotal: 2_000,
    outcomeDecisionTotal: 1_500,
    decisionKinds: [
      {
        kind: 'table_payment',
        observed: 1_000,
        resolved: 600,
        realizedMinutes: 7_200,
      },
      { kind: 'stock', observed: 500, resolved: 300, realizedMinutes: 4_500 },
    ],
    averageTicketCents: 10_000,
    aiCostCents: 25_000,
  };
}

describe('ImpactAggregationService', () => {
  it('mantém memória constante e calcula amostras grandes sem materializar linhas', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest
        .fn()
        .mockResolvedValue([aggregateRow('current'), aggregateRow('baseline')]),
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const service = new ImpactAggregationService(
      prisma as unknown as PrismaService,
    );

    const result = await service.observe({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      current: {
        from: '2026-07-01',
        to: '2026-07-31',
        timezone: 'America/Sao_Paulo',
        startAt: new Date('2026-07-01T03:00:00.000Z'),
        endExclusiveAt: new Date('2026-08-01T03:00:00.000Z'),
        days: 31,
      },
      baseline: {
        from: '2026-05-31',
        to: '2026-06-30',
        timezone: 'America/Sao_Paulo',
        startAt: new Date('2026-05-31T03:00:00.000Z'),
        endExclusiveAt: new Date('2026-07-01T03:00:00.000Z'),
        days: 31,
      },
      currentEndAt: new Date('2026-07-14T18:00:00.000Z'),
      baselineEndAt: new Date('2026-06-14T18:00:00.000Z'),
    });

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 2_000,
      timeout: 10_000,
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.production_delay_rate.current).toMatchObject({
      value: 12.5,
      denominator: 120_000,
      sampleSize: 120_000,
      complete: true,
    });
    expect(result.table_turnover_minutes.current.value).toBe(40);
    expect(result.sinapse_estimated_value.current).toMatchObject({
      value: 1_475_000,
      denominator: 1_500,
      coverage: 0.75,
    });
  });
});
