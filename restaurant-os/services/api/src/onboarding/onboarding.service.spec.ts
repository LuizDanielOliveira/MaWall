import {
  OnboardingRunStatus,
  OnboardingStepStatus,
  Prisma,
} from '@prisma/client';
import {
  deriveRunStatus,
  normalizeOnboardingEvidence,
  OnboardingService,
  STANDARD_ONBOARDING_STEPS,
} from './onboarding.service';

function fiscalReadinessMock() {
  return {
    readinessWithin: jest.fn().mockResolvedValue({
      state: 'NOT_ENABLED',
      cadastroComplete: true,
      blockers: [{ code: 'GLOBAL_CEILING_CLOSED', owner: 'MAWALL' }],
      profile: { sefazEnvironment: 'HOMOLOGACAO', issuanceEnabledAt: null },
    }),
  };
}

function fiscalVerifier(service: OnboardingService) {
  return service as unknown as {
    systemVerification(
      tx: unknown,
      input: Record<string, unknown>,
    ): Promise<{
      passed: boolean;
      verifier: string;
      summary: string;
      facts: Record<string, unknown>;
    }>;
    fiscalVerification(
      tx: unknown,
      tenantId: string,
      branchId: string | null,
    ): Promise<unknown>;
  };
}

describe('onboarding run state', () => {
  it('is blocked when any required step is blocked', () => {
    const steps = STANDARD_ONBOARDING_STEPS.map((step) => ({
      ...step,
      status:
        step.key === 'catalog'
          ? OnboardingStepStatus.BLOCKED
          : OnboardingStepStatus.COMPLETED,
    }));
    expect(deriveRunStatus(steps)).toBe(OnboardingRunStatus.BLOCKED);
  });

  it('is ready only when every required step is complete', () => {
    const steps = STANDARD_ONBOARDING_STEPS.map((step) => ({
      ...step,
      status: step.required
        ? OnboardingStepStatus.COMPLETED
        : OnboardingStepStatus.SKIPPED,
    }));
    expect(deriveRunStatus(steps)).toBe(OnboardingRunStatus.READY);
  });

  it('a lista canonica manda: linha antiga nao torna opcional uma etapa obrigatoria', () => {
    const steps = STANDARD_ONBOARDING_STEPS.map((step) => ({
      ...step,
      required: step.key === 'payments_setup' ? false : step.required,
      status:
        step.key === 'payments_setup'
          ? OnboardingStepStatus.PENDING
          : step.required
            ? OnboardingStepStatus.COMPLETED
            : OnboardingStepStatus.SKIPPED,
    }));
    expect(deriveRunStatus(steps)).toBe(OnboardingRunStatus.IN_PROGRESS);
    expect(
      deriveRunStatus(steps.filter((step) => step.key !== 'payments_setup')),
    ).toBe(OnboardingRunStatus.IN_PROGRESS);
  });

  it('a nota fiscal e opcional mesmo quando a linha antiga a grava como obrigatoria e bloqueada', () => {
    // A migracao 20260721110000 regravou `required = TRUE` na etapa fiscal de
    // toda execucao aberta; a decisao do dono de 15/10/2026 a tornou opcional.
    const steps = STANDARD_ONBOARDING_STEPS.map((step) => ({
      ...step,
      required: step.key === 'fiscal_setup' ? true : step.required,
      status:
        step.key === 'fiscal_setup'
          ? OnboardingStepStatus.BLOCKED
          : step.required
            ? OnboardingStepStatus.COMPLETED
            : OnboardingStepStatus.SKIPPED,
    }));
    expect(deriveRunStatus(steps)).toBe(OnboardingRunStatus.READY);
  });

  it.each([null, '', '   ', [], {}, 42, true])(
    'rejects non-verifiable evidence: %p',
    (evidence) => {
      expect(() => normalizeOnboardingEvidence(evidence as never)).toThrow(
        'evidencia verificavel',
      );
    },
  );

  it('accepts only structured, attributable evidence', () => {
    const capturedAt = new Date().toISOString();
    expect(
      normalizeOnboardingEvidence({
        kind: 'SYSTEM_VERIFICATION',
        verifier: 'catalog.minimum.v1',
        capturedAt,
        summary: '1 produto encontrado',
        facts: { products: 1 },
      }),
    ).toEqual({
      kind: 'SYSTEM_VERIFICATION',
      verifier: 'catalog.minimum.v1',
      capturedAt,
      summary: '1 produto encontrado',
      facts: { products: 1 },
    });
    expect(() => normalizeOnboardingEvidence('checklist:ok')).toThrow(
      'evidencia verificavel',
    );
    expect(() => normalizeOnboardingEvidence({ documentId: 'doc-1' })).toThrow(
      'evidencia verificavel',
    );
    expect(() =>
      normalizeOnboardingEvidence({
        kind: 'SYSTEM_VERIFICATION',
        capturedAt,
        summary: 'sem verificador',
      }),
    ).toThrow('evidencia verificavel');
  });

  it('a nota fiscal e opcional, e o verificador nao passa sem emissor homologado', async () => {
    expect(
      STANDARD_ONBOARDING_STEPS.find((step) => step.key === 'fiscal_setup'),
    ).toEqual(
      expect.objectContaining({ key: 'fiscal_setup', required: false }),
    );
    const tx = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'branch-1',
          name: 'Matriz',
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
        }),
      },
      integrationConnection: { count: jest.fn().mockResolvedValue(1) },
    };
    const service = new OnboardingService(
      {} as never,
      {} as never,
      {} as never,
      fiscalReadinessMock() as never,
    );
    const verification = await (
      service as unknown as {
        systemVerification(
          client: typeof tx,
          input: Record<string, unknown>,
        ): Promise<{
          passed: boolean;
          summary: string;
          facts: Record<string, unknown>;
        }>;
      }
    ).systemVerification(tx, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      key: 'fiscal_setup',
      steps: [],
      baselineStartedAt: new Date(),
    });

    expect(verification.passed).toBe(false);
    // A frase diz o que fazer, e nao chama de bloqueio o que nao bloqueia.
    expect(verification.summary).toContain('opcional');
    expect(verification.summary).not.toContain('bloqueado');
    expect(verification.facts).toEqual(
      expect.objectContaining({
        provider: 'FOCUS',
        state: 'NOT_ENABLED',
        blockerCodes: ['GLOBAL_CEILING_CLOSED'],
      }),
    );
  });

  it('a revisao de go-live passa sem nota fiscal e registra o fato', async () => {
    const tx = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'branch-1',
          name: 'Matriz',
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
        }),
      },
      integrationConnection: { count: jest.fn().mockResolvedValue(1) },
    };
    const service = new OnboardingService(
      {} as never,
      {} as never,
      {} as never,
      fiscalReadinessMock() as never,
    );
    const verification = await (
      service as unknown as {
        systemVerification(
          client: typeof tx,
          input: Record<string, unknown>,
        ): Promise<{ passed: boolean; facts: Record<string, unknown> }>;
      }
    ).systemVerification(tx, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      key: 'go_live_review',
      // Linha antiga: fiscal gravada como obrigatoria e bloqueada.
      steps: STANDARD_ONBOARDING_STEPS.map((step) => ({
        key: step.key,
        required: step.key === 'fiscal_setup' ? true : step.required,
        status:
          step.key === 'fiscal_setup'
            ? OnboardingStepStatus.BLOCKED
            : OnboardingStepStatus.COMPLETED,
      })),
      baselineStartedAt: new Date(),
    });

    expect(verification.passed).toBe(true);
    expect(verification.facts).toEqual(
      expect.objectContaining({
        incompleteRequiredSteps: [],
        fiscalReady: false,
      }),
    );
  });

  it.each([
    ['READY_TO_ENABLE', 'HOMOLOGACAO', [], true],
    ['ENABLED', 'PRODUCAO', [], true],
    [
      'ENABLED',
      'PRODUCAO',
      [{ code: 'CERTIFICATE_EXPIRED', owner: 'BRANCH' }],
      false,
    ],
    [
      'ENABLED',
      'PRODUCAO',
      [{ code: 'HOMOLOGATION_REQUIRED', owner: 'BRANCH' }],
      false,
    ],
  ])(
    'fiscal usa autoridade atual, estado %s ambiente %s',
    async (state, environment, blockers, expected) => {
      const tx = {
        branch: { findFirst: jest.fn().mockResolvedValue({ id: 'branch-1' }) },
        integrationConnection: { count: jest.fn() },
      };
      const fiscal = fiscalReadinessMock();
      fiscal.readinessWithin.mockResolvedValue({
        state,
        cadastroComplete: true,
        blockers,
        profile: {
          sefazEnvironment: environment,
          issuanceEnabledAt: state === 'ENABLED' ? new Date() : null,
        },
      });
      const service = new OnboardingService(
        {} as never,
        {} as never,
        {} as never,
        fiscal as never,
      );
      const result = await fiscalVerifier(service).systemVerification(tx, {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        key: 'fiscal_setup',
        steps: [],
        baselineStartedAt: new Date(),
      });
      expect(fiscal.readinessWithin).toHaveBeenCalledWith(tx, {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      });
      expect(tx.integrationConnection.count).not.toHaveBeenCalled();
      expect(result.passed).toBe(expected);
      expect(result.verifier).toBe('fiscal.focus-readiness.v3');
      expect(result.facts.environment).toBe(environment);
      if (environment === 'HOMOLOGACAO')
        expect(result.summary).toContain('antes da producao');
    },
  );

  it('fiscal sem filial nao escolhe outra filial nem consulta prontidao', async () => {
    const fiscal = fiscalReadinessMock();
    const service = new OnboardingService(
      {} as never,
      {} as never,
      {} as never,
      fiscal as never,
    );
    const result = await fiscalVerifier(service).fiscalVerification(
      {},
      'tenant-1',
      null,
    );
    expect(result).toMatchObject({
      passed: false,
      facts: { branchId: null, blockerCodes: ['BRANCH_REQUIRED'] },
    });
    expect(fiscal.readinessWithin).not.toHaveBeenCalled();
  });

  it('conclui um run READY sem nota fiscal e devolve a etapa fiscal como opcional', async () => {
    const now = new Date();
    const steps = STANDARD_ONBOARDING_STEPS.map((step, index) => ({
      id: `step-${index}`,
      key: step.key,
      // Linha gravada antes de 15/10/2026: fiscal obrigatoria e bloqueada.
      required: step.key === 'fiscal_setup' ? true : step.required,
      status:
        step.key === 'fiscal_setup'
          ? OnboardingStepStatus.BLOCKED
          : OnboardingStepStatus.COMPLETED,
    }));
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      onboardingRun: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'run-legacy',
          status: OnboardingRunStatus.READY,
          startedAt: now,
          createdAt: now,
          steps,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'run-legacy',
          status: OnboardingRunStatus.COMPLETED,
          completedAt: now,
          steps,
        }),
      },
    };
    const audit = { createWithin: jest.fn() };
    const service = new OnboardingService(
      {
        $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
          operation(tx),
        ),
      } as never,
      {
        resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
      } as never,
      audit as never,
      fiscalReadinessMock() as never,
    );

    const completed = await service.complete({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      runId: 'run-legacy',
      actorId: 'admin-1',
    });

    const [updateArgs] = tx.onboardingRun.update.mock.calls[0] as [
      { data: { status: OnboardingRunStatus } },
    ];
    expect(updateArgs.data.status).toBe(OnboardingRunStatus.COMPLETED);
    expect(completed.steps.find((step) => step.key === 'fiscal_setup')).toEqual(
      expect.objectContaining({ required: false }),
    );
    expect(audit.createWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'onboarding.run.completed' }),
    );
  });

  it('nao conclui enquanto uma etapa obrigatoria de hoje estiver pendente', async () => {
    const now = new Date();
    const steps = STANDARD_ONBOARDING_STEPS.map((step, index) => ({
      id: `step-${index}`,
      key: step.key,
      required: step.required,
      status:
        step.key === 'payments_setup'
          ? OnboardingStepStatus.PENDING
          : OnboardingStepStatus.COMPLETED,
    }));
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      onboardingRun: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'run-1',
          status: OnboardingRunStatus.READY,
          startedAt: now,
          createdAt: now,
          steps,
        }),
        update: jest.fn(),
      },
    };
    const service = new OnboardingService(
      {
        $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
          operation(tx),
        ),
      } as never,
      {
        resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
      } as never,
      { createWithin: jest.fn() } as never,
      fiscalReadinessMock() as never,
    );

    await expect(
      service.complete({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        runId: 'run-1',
        actorId: 'admin-1',
      }),
    ).rejects.toThrow('etapas obrigatorias pendentes');
    expect(tx.onboardingRun.update).not.toHaveBeenCalled();
  });

  it('nao considera convite pendente ou usuario sem cargo como equipe pronta', async () => {
    const tx = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'branch-1',
          name: 'Matriz',
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
        }),
      },
      user: {
        count: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),
      },
      role: { count: jest.fn().mockResolvedValue(3) },
    };
    const service = new OnboardingService(
      {} as never,
      {} as never,
      {} as never,
      fiscalReadinessMock() as never,
    );
    const verification = await (
      service as unknown as {
        systemVerification(
          client: typeof tx,
          input: Record<string, unknown>,
        ): Promise<{ passed: boolean; facts: Record<string, unknown> }>;
      }
    ).systemVerification(tx, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      key: 'team_access',
      steps: [],
      baselineStartedAt: new Date(),
    });

    expect(verification.passed).toBe(false);
    expect(verification.facts).toEqual({
      activatedUsers: 1,
      assignedUsers: 0,
      roles: 3,
    });
    expect(tx.user.count).toHaveBeenNthCalledWith(1, {
      where: {
        tenantId: 'tenant-1',
        status: 'ACTIVE',
        passwordConfiguredAt: { not: null },
      },
    });
    expect(tx.user.count).toHaveBeenNthCalledWith(2, {
      where: {
        tenantId: 'tenant-1',
        status: 'ACTIVE',
        passwordConfiguredAt: { not: null },
        roles: { some: {} },
      },
    });
  });

  it('scopes step and completion mutations to the authenticated branch', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      onboardingRun: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = {
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
    };
    const service = new OnboardingService(
      prisma as never,
      entitlements as never,
      { createWithin: jest.fn() } as never,
      fiscalReadinessMock() as never,
    );

    await expect(
      service.setStep({
        tenantId: 'tenant-1',
        branchId: 'branch-b',
        runId: 'run-from-branch-a',
        key: 'catalog',
        status: OnboardingStepStatus.IN_PROGRESS,
        actorId: 'user-1',
      }),
    ).rejects.toThrow('Onboarding nao encontrado.');
    expect(tx.onboardingRun.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-b',
          id: 'run-from-branch-a',
        },
      }),
    );

    await expect(
      service.complete({
        tenantId: 'tenant-1',
        branchId: 'branch-b',
        runId: 'run-from-branch-a',
        actorId: 'user-1',
      }),
    ).rejects.toThrow('Onboarding nao encontrado.');
    expect(tx.onboardingRun.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-b',
          id: 'run-from-branch-a',
        },
      }),
    );
  });

  it('nao permite que o cliente declare uma etapa concluida', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      onboardingRun: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'run-1',
          status: OnboardingRunStatus.IN_PROGRESS,
          steps: [
            {
              id: 'step-1',
              key: 'catalog',
              required: true,
              status: OnboardingStepStatus.IN_PROGRESS,
              evidence: { checklist: 'evidencia-antiga' },
            },
          ],
        }),
      },
      onboardingStep: { update: jest.fn(), findMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const service = new OnboardingService(
      prisma as never,
      {
        resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
      } as never,
      { createWithin: jest.fn() } as never,
      fiscalReadinessMock() as never,
    );

    await expect(
      service.setStep({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        runId: 'run-1',
        key: 'catalog',
        status: OnboardingStepStatus.COMPLETED,
        actorId: 'admin-1',
      }),
    ).rejects.toThrow('verificador de sistema');
    expect(tx.onboardingStep.update).not.toHaveBeenCalled();
  });

  it('rejeita motivo de bloqueio nao textual sem gerar erro interno', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      onboardingRun: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'run-1',
          status: OnboardingRunStatus.IN_PROGRESS,
          steps: [
            {
              id: 'step-1',
              key: 'catalog',
              required: true,
              status: OnboardingStepStatus.IN_PROGRESS,
              evidence: null,
            },
          ],
        }),
      },
      onboardingStep: { update: jest.fn(), findMany: jest.fn() },
    };
    const service = new OnboardingService(
      {
        $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
          operation(tx),
        ),
      } as never,
      {
        resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
      } as never,
      { createWithin: jest.fn() } as never,
      fiscalReadinessMock() as never,
    );

    await expect(
      service.setStep({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        runId: 'run-1',
        key: 'catalog',
        status: OnboardingStepStatus.BLOCKED,
        actorId: 'admin-1',
        blockedReason: 42 as never,
      }),
    ).rejects.toThrow('Motivo do bloqueio invalido');
    expect(tx.onboardingStep.update).not.toHaveBeenCalled();
  });

  it('limpa evidencia verificada quando uma etapa sofre downgrade', async () => {
    const step = {
      id: 'step-1',
      key: 'catalog',
      required: true,
      status: OnboardingStepStatus.COMPLETED,
      evidence: {
        kind: 'SYSTEM_VERIFICATION',
        verifier: 'catalog.minimum.v1',
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      onboardingRun: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'run-1',
          status: OnboardingRunStatus.READY,
          steps: [step],
        }),
        update: jest.fn().mockResolvedValue({ id: 'run-1' }),
      },
      onboardingStep: {
        update: jest.fn().mockResolvedValue({
          ...step,
          status: OnboardingStepStatus.BLOCKED,
          evidence: null,
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            ...step,
            status: OnboardingStepStatus.BLOCKED,
            evidence: null,
          },
        ]),
      },
    };
    const service = new OnboardingService(
      {
        $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
          operation(tx),
        ),
      } as never,
      {
        resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
      } as never,
      { createWithin: jest.fn().mockResolvedValue({}) } as never,
      fiscalReadinessMock() as never,
    );

    await service.setStep({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      runId: 'run-1',
      key: 'catalog',
      status: OnboardingStepStatus.BLOCKED,
      actorId: 'admin-1',
      blockedReason: 'Catalogo ficou incompleto.',
    });

    const updates = tx.onboardingStep.update.mock.calls as unknown as Array<
      [{ data: { evidence: unknown } }]
    >;
    expect(updates[0]?.[0].data.evidence).toBe(Prisma.JsonNull);
  });
});
