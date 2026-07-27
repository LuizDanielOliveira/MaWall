import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { CouncilService, materializeDeliberation } from './council.service';

describe('CouncilService read/write contract', () => {
  const tenantId = 'tenant-a';
  const branchId = 'branch-a';

  function build(
    latestRow: {
      id: string;
      createdAt: Date;
      decisionData: unknown;
    } | null = null,
  ) {
    const findFirst = jest.fn().mockResolvedValue(latestRow);
    const create = jest.fn().mockResolvedValue({ id: 'decision-new' });
    const prisma = {
      aiDecisionLog: { findFirst, create },
      tableSession: { count: jest.fn().mockResolvedValue(1) },
      restaurantTable: { count: jest.fn().mockResolvedValue(4) },
    };
    const evidence = {
      gather: jest.fn().mockResolvedValue({
        riskLevel: 'NORMAL',
        evidence: [
          {
            ref: 'table:mesa-1',
            kind: 'table_service',
            summary: 'Mesa 1 solicitou atendimento',
          },
        ],
      }),
    };
    const patterns = { getProfile: jest.fn().mockResolvedValue(null) };
    const forecast = { latest: jest.fn().mockResolvedValue(null) };
    const feedback = {
      evaluate: jest.fn().mockResolvedValue({
        acceptanceRate: null,
        resolution: { byKind: {} },
      }),
    };
    const autopilot = { getGovernance: jest.fn().mockResolvedValue(null) };
    const calibration = { note: jest.fn().mockResolvedValue(null) };
    const service = new CouncilService(
      prisma as never,
      evidence as never,
      patterns as never,
      forecast as never,
      feedback as never,
      autopilot as never,
      calibration as never,
    );
    return {
      service,
      prisma,
      findFirst,
      create,
      evidence,
      patterns,
      forecast,
      feedback,
      autopilot,
      calibration,
    };
  }

  it('latest is a pure read and never starts a deliberation', async () => {
    const createdAt = new Date('2026-07-24T18:00:00.000Z');
    const dependencies = build({
      id: 'decision-existing',
      createdAt,
      decisionData: {
        question: 'O que precisa agora?',
        conclusion: 'Manter o ritmo.',
        steps: [
          {
            agent: 'sentinela',
            act: 'observa',
            text: 'Sem sinais urgentes.',
          },
        ],
      },
    });

    await expect(
      dependencies.service.latest(tenantId, branchId),
    ).resolves.toEqual({
      generatedAt: createdAt.toISOString(),
      question: 'O que precisa agora?',
      conclusion: 'Manter o ritmo.',
      decisionId: 'decision-existing',
      steps: [
        {
          agentKey: 'sentinela',
          agentName: 'Sentinela',
          tone: 'info',
          act: 'observa',
          text: 'Sem sinais urgentes.',
          refs: [],
        },
      ],
    });

    expect(dependencies.findFirst).toHaveBeenCalledWith({
      where: { tenantId, branchId, decisionType: 'deliberation' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, createdAt: true, decisionData: true },
    });
    expect(dependencies.create).not.toHaveBeenCalled();
    expect(dependencies.evidence.gather).not.toHaveBeenCalled();
    expect(dependencies.patterns.getProfile).not.toHaveBeenCalled();
    expect(dependencies.forecast.latest).not.toHaveBeenCalled();
    expect(dependencies.feedback.evaluate).not.toHaveBeenCalled();
    expect(dependencies.autopilot.getGovernance).not.toHaveBeenCalled();
    expect(dependencies.calibration.note).not.toHaveBeenCalled();
  });

  it('persists refs and addressed so a POST round-trip retains the audit trail', async () => {
    const { service, create } = build();

    const result = await service.deliberate(tenantId, branchId);

    expect(result.decisionId).toBe('decision-new');
    const createInput = create.mock.calls[0]?.[0] as {
      data: {
        decisionData: {
          version: number;
          generatedAt: string;
          steps: Array<{
            agent: string;
            agentKey: string;
            refs: string[];
            addressed: string | null;
          }>;
        };
      };
    };
    expect(createInput.data.decisionData.version).toBe(2);
    expect(createInput.data.decisionData.generatedAt).toBe(result.generatedAt);
    expect(
      createInput.data.decisionData.steps.find(
        (step) => step.agentKey === 'estrategista',
      )?.refs,
    ).toContain('table:mesa-1');
    expect(
      createInput.data.decisionData.steps.find(
        (step) => step.agentKey === 'cronista',
      )?.addressed,
    ).toBe('sentinela');
  });

  it('fails closed when the deliberation cannot be audited', async () => {
    const { service, create } = build();
    create.mockRejectedValueOnce(new Error('database details must not leak'));
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(service.deliberate(tenantId, branchId)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        event: 'council_deliberation_persist_failed',
        errorType: 'Error',
      }),
    );
    expect(log).not.toHaveBeenCalledWith(
      expect.stringContaining('database details must not leak'),
    );
    log.mockRestore();
  });

  it('materializes the complete v2 payload without losing refs/addressed', () => {
    const createdAt = new Date('2026-07-24T18:00:00.000Z');
    expect(
      materializeDeliberation({
        id: 'decision-v2',
        createdAt,
        decisionData: {
          version: 2,
          generatedAt: '2026-07-24T18:00:01.000Z',
          question: 'Pergunta',
          conclusion: 'Conclusão',
          steps: [
            {
              agent: 'auditor',
              agentKey: 'auditor',
              agentName: 'Auditor',
              tone: 'success',
              act: 'questiona',
              text: 'Contraponto',
              refs: ['table:mesa-1', 'forecast:previsao'],
              addressed: 'estrategista',
            },
          ],
        },
      }),
    ).toEqual({
      generatedAt: '2026-07-24T18:00:01.000Z',
      question: 'Pergunta',
      conclusion: 'Conclusão',
      decisionId: 'decision-v2',
      steps: [
        {
          agentKey: 'auditor',
          agentName: 'Auditor',
          tone: 'success',
          act: 'questiona',
          text: 'Contraponto',
          refs: ['table:mesa-1', 'forecast:previsao'],
          addressed: 'estrategista',
        },
      ],
    });
  });
});
