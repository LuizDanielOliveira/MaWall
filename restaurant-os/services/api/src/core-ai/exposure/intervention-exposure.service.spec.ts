import { InterventionExposureService } from './intervention-exposure.service';
import type { DecisionOutcome } from '../outcomes/outcome.service';

type ExposureCreateArgs = {
  data: {
    recommendationId: string;
    decisionLogId: string;
    metricKey: string;
    eligible: boolean;
    outcomeWindowEnd: Date;
  };
};

type ExposureUpdateArgs = {
  where: {
    id?: string;
    exposed?: boolean;
  };
  data?: {
    outcome?: unknown;
  };
};

type ExposureRow = { id: string; recommendationId: string };
type RecommendationRow = {
  id: string;
  actionData: { ref: string };
};

function buildPrisma() {
  const updateMany = jest.fn(
    (_args: ExposureUpdateArgs): Promise<{ count: number }> => {
      void _args;
      return Promise.resolve({ count: 1 });
    },
  );
  const findExposures = jest.fn(
    (): Promise<ExposureRow[]> => Promise.resolve([]),
  );
  const findRecommendations = jest.fn(
    (): Promise<RecommendationRow[]> => Promise.resolve([]),
  );
  return {
    aiInterventionExposure: {
      updateMany,
      findMany: findExposures,
    },
    aiRecommendation: {
      findMany: findRecommendations,
    },
  };
}

describe('A3 — funil de exposição de intervenções', () => {
  it('recordEligibleWithin grava o funil na transação da recomendação', async () => {
    const prisma = buildPrisma();
    const service = new InterventionExposureService(prisma as never);
    const createExposure = jest.fn(
      (_args: ExposureCreateArgs): Promise<Record<string, never>> => {
        void _args;
        return Promise.resolve({});
      },
    );
    const tx = {
      aiInterventionExposure: {
        create: createExposure,
      },
    };
    const now = new Date('2026-07-18T12:00:00Z');

    await service.recordEligibleWithin(tx as never, {
      tenantId: 't1',
      branchId: 'b1',
      recommendationId: 'rec-1',
      decisionLogId: 'dec-1',
      metricKey: 'menu.pause_item',
      now,
    });

    expect(createExposure.mock.calls[0]?.[0].data).toMatchObject({
      recommendationId: 'rec-1',
      decisionLogId: 'dec-1',
      metricKey: 'menu.pause_item',
      eligible: true,
      outcomeWindowEnd: new Date('2026-07-18T12:45:00Z'),
    });
  });

  it('markExposed só marca as ainda não expostas e nunca propaga erro', async () => {
    const prisma = buildPrisma();
    prisma.aiInterventionExposure.updateMany.mockRejectedValueOnce(
      new Error('db off'),
    );
    const service = new InterventionExposureService(prisma as never);

    await expect(
      service.markExposed('t1', 'b1', ['rec-1', 'rec-2']),
    ).resolves.toBeUndefined();

    await service.markExposed('t1', 'b1', []);
    // Lote vazio não toca o banco.
    expect(prisma.aiInterventionExposure.updateMany).toHaveBeenCalledTimes(1);
    expect(
      prisma.aiInterventionExposure.updateMany.mock.calls[0][0].where.exposed,
    ).toBe(false);
  });

  it('recordDecisionOutcome casa o desfecho pelo ref da recomendação', async () => {
    const prisma = buildPrisma();
    prisma.aiInterventionExposure.findMany.mockResolvedValue([
      { id: 'exp-1', recommendationId: 'rec-1' },
      { id: 'exp-2', recommendationId: 'rec-2' },
    ]);
    prisma.aiRecommendation.findMany.mockResolvedValue([
      { id: 'rec-1', actionData: { ref: 'deadline:d1' } },
      { id: 'rec-2', actionData: { ref: 'stock:i1' } },
    ]);
    const service = new InterventionExposureService(prisma as never);

    const outcome: DecisionOutcome = {
      checkedAt: '2026-07-18T12:45:00.000Z',
      windowMin: 45,
      observed: 1,
      resolved: 1,
      resolvedRate: 1,
      perRef: [
        {
          ref: 'deadline:d1',
          kind: 'deadline_breach',
          resolved: true,
          minutes: 9,
        },
      ],
    };

    await service.recordDecisionOutcome('t1', 'b1', 'dec-1', outcome);

    expect(prisma.aiInterventionExposure.updateMany).toHaveBeenCalledTimes(2);
    const first = prisma.aiInterventionExposure.updateMany.mock.calls.find(
      (call) => call[0].where.id === 'exp-1',
    );
    expect(first?.[0].data?.outcome).toEqual(
      expect.objectContaining({
        ref: 'deadline:d1',
        resolved: true,
        minutes: 9,
      }),
    );
    const second = prisma.aiInterventionExposure.updateMany.mock.calls.find(
      (call) => call[0].where.id === 'exp-2',
    );
    // Sem resolução ambiente para o ref → resolved null (nunca inventa).
    expect(second?.[0].data?.outcome).toEqual(
      expect.objectContaining({ ref: 'stock:i1', resolved: null }),
    );
  });
});
