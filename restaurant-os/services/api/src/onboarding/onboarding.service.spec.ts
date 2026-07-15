import { OnboardingRunStatus, OnboardingStepStatus } from '@prisma/client';
import {
  deriveRunStatus,
  normalizeOnboardingEvidence,
  OnboardingService,
} from './onboarding.service';

describe('onboarding run state', () => {
  it('is blocked when any required step is blocked', () => {
    expect(
      deriveRunStatus([
        { required: true, status: OnboardingStepStatus.COMPLETED },
        { required: true, status: OnboardingStepStatus.BLOCKED },
      ]),
    ).toBe(OnboardingRunStatus.BLOCKED);
  });

  it('is ready only when every required step is complete', () => {
    expect(
      deriveRunStatus([
        { required: true, status: OnboardingStepStatus.COMPLETED },
        { required: false, status: OnboardingStepStatus.SKIPPED },
      ]),
    ).toBe(OnboardingRunStatus.READY);
  });

  it.each([null, '', '   ', [], {}, 42, true])(
    'rejects non-verifiable evidence: %p',
    (evidence) => {
      expect(() => normalizeOnboardingEvidence(evidence as never)).toThrow(
        'evidencia verificavel',
      );
    },
  );

  it('normalizes bounded textual and object evidence', () => {
    expect(normalizeOnboardingEvidence('  checklist:ok  ')).toBe(
      'checklist:ok',
    );
    expect(normalizeOnboardingEvidence({ documentId: 'doc-1' })).toEqual({
      documentId: 'doc-1',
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

  it('nao reutiliza evidencia antiga depois que uma etapa foi reaberta', async () => {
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
    ).rejects.toThrow('evidencia verificavel');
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
});
