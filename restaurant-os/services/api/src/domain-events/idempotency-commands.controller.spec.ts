import { ForbiddenException } from '@nestjs/common';
import { IdempotencyCommandsController } from './idempotency-commands.controller';

describe('IdempotencyCommandsController branch boundary', () => {
  const scopedUser = {
    sub: 'manager-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function fixture() {
    const idempotency = {
      listAmbiguous: jest.fn().mockResolvedValue([]),
      reconcileAmbiguous: jest.fn().mockResolvedValue({
        id: 'command-1',
        status: 'RECONCILED',
      }),
    };
    return {
      idempotency,
      controller: new IdempotencyCommandsController(idempotency as never),
    };
  }

  it('always propagates the authenticated branch to list and reconcile', async () => {
    const { controller, idempotency } = fixture();

    await controller.listAmbiguous(scopedUser as never, '25');
    await controller.reconcile(scopedUser as never, 'command-1', {
      confirmation: 'RECONCILE_IDEMPOTENCY|command-1|IN_PROGRESS|fingerprint',
      reason: 'Operacao conferida na filial autenticada.',
    });

    expect(idempotency.listAmbiguous).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      25,
    );
    expect(idempotency.reconcileAmbiguous).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        actorId: 'manager-1',
        id: 'command-1',
      }),
    );
  });

  it('fails closed when the authenticated context has no branch', () => {
    const { controller, idempotency } = fixture();
    const tenantOnlyUser = {
      sub: 'manager-1',
      tenantId: 'tenant-1',
    };

    expect(() =>
      controller.listAmbiguous(tenantOnlyUser as never, '25'),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.reconcile(tenantOnlyUser as never, 'command-1', {
        confirmation: 'RECONCILE_IDEMPOTENCY|command-1|IN_PROGRESS|fingerprint',
        reason: 'Operacao conferida sem filial no contexto.',
      }),
    ).toThrow(ForbiddenException);
    expect(idempotency.listAmbiguous).not.toHaveBeenCalled();
    expect(idempotency.reconcileAmbiguous).not.toHaveBeenCalled();
  });
});
