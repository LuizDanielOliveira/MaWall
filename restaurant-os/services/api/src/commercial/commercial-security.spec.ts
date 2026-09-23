import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BadRequestException } from '@nestjs/common';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { IntegrationsController } from '../integrations/integrations.controller';
import { CommercialPlatformController } from './commercial-platform.controller';
import { CommercialController } from './commercial.controller';

function guards(target: object, method: string) {
  const handler = (target as Record<string, unknown>)[method];
  return (Reflect.getMetadata(GUARDS_METADATA, handler as object) ??
    []) as unknown[];
}

describe('Onda 3 privileged boundaries', () => {
  it.each([
    'assignSubscription',
    'updateSubscription',
    // Reativar devolve acesso a uma conta bloqueada: mesma classe de
    // autoridade das demais mutacoes comerciais, mesmo step-up.
    'reactivateSubscription',
    'grantOverride',
    'revokeOverride',
  ])('requires step-up for CommercialPlatformController.%s', (method) => {
    expect(guards(CommercialPlatformController.prototype, method)).toContain(
      StepUpGuard,
    );
  });

  it.each(['create', 'update', 'createManagedIfoodConnection'])(
    'requires step-up for IntegrationsController.%s',
    (method) => {
      expect(guards(IntegrationsController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  it('does not expose the internal quota reservation primitive over HTTP', () => {
    expect(
      (CommercialController.prototype as unknown as Record<string, unknown>)[
        'reserve'
      ],
    ).toBeUndefined();
  });

  it('falha fechado para status inicial ou versao de plano invalidos', () => {
    const admin = { assignSubscription: jest.fn() };
    const controller = new CommercialPlatformController(
      {} as never,
      admin as never,
      // Porte do cliente (`tenant-scale.service.ts`): nao participa desta
      // prova, que e sobre a validacao de `assignSubscription`.
      {} as never,
    );
    const user = { sub: 'superadmin-1' } as never;
    const valid = {
      planCode: 'FOUNDATION',
      status: 'ACTIVE',
      startsAt: '2026-07-01T00:00:00.000Z',
      currentPeriodStart: '2026-07-01T00:00:00.000Z',
      currentPeriodEnd: '2026-08-01T00:00:00.000Z',
      idempotencyKey: 'operation-123',
    };

    expect(() =>
      controller.assignSubscription('tenant-1', user, {
        ...valid,
        status: 'SUSPENDED',
      } as never),
    ).toThrow(BadRequestException);
    expect(() =>
      controller.assignSubscription('tenant-1', user, {
        ...valid,
        planVersion: '2',
      } as never),
    ).toThrow(BadRequestException);
    expect(admin.assignSubscription).not.toHaveBeenCalled();
  });
});
