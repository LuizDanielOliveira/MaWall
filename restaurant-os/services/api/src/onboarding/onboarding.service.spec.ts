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

  it('treats canonical fiscal as required even when an old row says optional', () => {
    const steps = STANDARD_ONBOARDING_STEPS.map((step) => ({
      ...step,
      required: step.key === 'fiscal_setup' ? false : step.required,
      status:
        step.key === 'fiscal_setup'
          ? OnboardingStepStatus.PENDING
          : step.required
            ? OnboardingStepStatus.COMPLETED
            : OnboardingStepStatus.SKIPPED,
    }));
    expect(deriveRunStatus(steps)).toBe(OnboardingRunStatus.IN_PROGRESS);
    expect(
      deriveRunStatus(steps.filter((step) => step.key !== 'fiscal_setup')),
    ).toBe(OnboardingRunStatus.IN_PROGRESS);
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

  it('mantem fiscal como bloqueador obrigatorio ate existir emissor homologado', async () => {
    expect(
      STANDARD_ONBOARDING_STEPS.find((step) => step.key === 'fiscal_setup'),
    ).toEqual(expect.objectContaining({ key: 'fiscal_setup', required: true }));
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
      key: 'fiscal_setup',
      steps: [],
      baselineStartedAt: new Date(),
    });

    expect(verification.passed).toBe(false);
    expect(verification.facts).toEqual(
      expect.objectContaining({
        activeFiscalMirrorConnections: 1,
        issuanceAdapterImplemented: false,
        productionCertified: false,
      }),
    );
  });

  it('reprova a revisao de go-live mesmo com fiscal legado marcado completo', async () => {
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
      steps: STANDARD_ONBOARDING_STEPS.map((step) => ({
        key: step.key,
        required: step.key === 'fiscal_setup' ? false : step.required,
        status: OnboardingStepStatus.COMPLETED,
      })),
      baselineStartedAt: new Date(),
    });

    expect(verification.passed).toBe(false);
    expect(verification.facts).toEqual(
      expect.objectContaining({
        incompleteRequiredSteps: ['fiscal_setup'],
        fiscalReady: false,
      }),
    );
  });

  it('revalida fiscal ao concluir e bloqueia um run READY criado por binario antigo', async () => {
    const now = new Date();
    const steps = STANDARD_ONBOARDING_STEPS.map((step, index) => ({
      id: `step-${index}`,
      key: step.key,
      required: step.key === 'fiscal_setup' ? false : step.required,
      status: OnboardingStepStatus.COMPLETED,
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
        update: jest.fn(),
      },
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
      {
        $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
          operation(tx),
        ),
      } as never,
      {
        resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
      } as never,
      { createWithin: jest.fn() } as never,
    );

    await expect(
      service.complete({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        runId: 'run-legacy',
        actorId: 'admin-1',
      }),
    ).rejects.toThrow('falta emissor NFC-e homologado');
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

    expect(tx.onboardingStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ evidence: expect.anything() }),
      }),
    );
    expect(tx.onboardingStep.update.mock.calls[0]?.[0]?.data.evidence).toBe(
      Prisma.JsonNull,
    );
  });
});
