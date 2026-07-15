import { ForbiddenException } from '@nestjs/common';
import type { EntitlementsService } from '../commercial/entitlements.service';
import type { PrismaService } from '../database/prisma.service';
import type {
  ImpactAggregationService,
  ImpactObservationPairs,
} from './impact-aggregation.service';
import type { ImpactMetricObservation } from './impact.types';
import { ImpactService } from './impact.service';

function prismaMock() {
  return {
    branch: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'branch-a', timezone: 'America/Sao_Paulo' }),
    },
  };
}

function entitlementsMock(enabled = true) {
  return {
    resolve: jest.fn().mockResolvedValue({
      capability: 'impact.analytics',
      enabled,
      limit: null,
      config: null,
      source: enabled ? 'PLAN' : 'NONE',
      subscriptionId: enabled ? 'subscription-a' : null,
      planCode: enabled ? 'LEGACY_FULL' : null,
      periodStart: null,
      periodEnd: null,
    }),
  };
}

function emptyObservation(): ImpactMetricObservation {
  return {
    value: null,
    numerator: 0,
    denominator: 0,
    sampleSize: 0,
    coverage: 0,
    complete: true,
    evidence: {},
    breakdown: [],
  };
}

function observations(): ImpactObservationPairs {
  const pair = () => ({
    current: emptyObservation(),
    baseline: emptyObservation(),
  });
  return {
    production_delay_rate: pair(),
    table_turnover_minutes: pair(),
    stockout_now: {
      current: {
        value: 1,
        numerator: 1,
        denominator: 2,
        sampleSize: 2,
        coverage: 1,
        complete: true,
        evidence: { activeIngredients: 2, stockoutIngredients: 1 },
        breakdown: [{ key: 'Tomate', label: 'Tomate', value: 0 }],
        qualityCeiling: 'LIMITED',
      },
      baseline: null,
    },
    cancellation_rate: pair(),
    cash_divergence_rate: pair(),
    delivery_delay_rate: pair(),
    ai_acceptance_rate: pair(),
    sinapse_estimated_value: pair(),
  };
}

function aggregationMock() {
  return { observe: jest.fn().mockResolvedValue(observations()) };
}

describe('ImpactService', () => {
  it('escopa a agregação por tenant e filial e devolve os oito KPIs', async () => {
    const prisma = prismaMock();
    const entitlements = entitlementsMock();
    const aggregation = aggregationMock();
    const service = new ImpactService(
      prisma as unknown as PrismaService,
      entitlements as unknown as EntitlementsService,
      aggregation as unknown as ImpactAggregationService,
    );
    const now = new Date('2026-07-14T18:00:00.000Z');
    const result = await service.cockpit(
      {
        sub: 'user-a',
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        email: 'a@b.c',
      },
      { from: '2026-07-14', to: '2026-07-14' },
      now,
    );

    expect(result.metrics).toHaveLength(8);
    expect(result.semantics).toMatchObject({ causalClaim: false });
    expect(result.timezone).toBe('America/Sao_Paulo');
    expect(entitlements.resolve).toHaveBeenCalledWith(
      'tenant-a',
      'impact.analytics',
      now,
    );
    expect(aggregation.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        currentEndAt: now,
        baselineEndAt: new Date('2026-07-13T18:00:00.000Z'),
      }),
    );
    expect(result.dataCoverage).toEqual({
      currentEndExclusiveAt: '2026-07-14T18:00:00.000Z',
      baselineEndExclusiveAt: '2026-07-13T18:00:00.000Z',
      isCurrentPartial: true,
      comparisonBasis: 'MATCHED_ELAPSED_TIME',
    });
    expect(
      result.metrics.find((metric) => metric.key === 'stockout_now'),
    ).toMatchObject({
      value: 1,
      attributionMethod: 'POINT_IN_TIME_OBSERVATION',
    });
  });

  it('não permite que uma sessão de filial troque o branchId por query string', async () => {
    const prisma = prismaMock();
    const aggregation = aggregationMock();
    const service = new ImpactService(
      prisma as unknown as PrismaService,
      entitlementsMock() as unknown as EntitlementsService,
      aggregation as unknown as ImpactAggregationService,
    );
    await expect(
      service.cockpit(
        {
          sub: 'user-a',
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          email: 'a@b.c',
        },
        { branchId: 'branch-b' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.branch.findFirst).not.toHaveBeenCalled();
    expect(aggregation.observe).not.toHaveBeenCalled();
  });

  it('nega antes de consultar qualquer fonte quando impact.analytics está desabilitado', async () => {
    const prisma = prismaMock();
    const entitlements = entitlementsMock(false);
    const aggregation = aggregationMock();
    const service = new ImpactService(
      prisma as unknown as PrismaService,
      entitlements as unknown as EntitlementsService,
      aggregation as unknown as ImpactAggregationService,
    );

    await expect(
      service.cockpit(
        {
          sub: 'user-a',
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          email: 'a@b.c',
        },
        { from: '2026-07-14', to: '2026-07-14' },
        new Date('2026-07-14T18:00:00.000Z'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(entitlements.resolve).toHaveBeenCalledWith(
      'tenant-a',
      'impact.analytics',
      expect.any(Date),
    );
    expect(prisma.branch.findFirst).not.toHaveBeenCalled();
    expect(aggregation.observe).not.toHaveBeenCalled();
  });
});
