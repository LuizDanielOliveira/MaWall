import { BadRequestException } from '@nestjs/common';
import { CommercialAdminService } from './commercial-admin.service';

function service() {
  const prisma = { $transaction: jest.fn() };
  return {
    admin: new CommercialAdminService(prisma as never, {} as never),
    prisma,
  };
}

const periodStart = new Date('2026-07-01T00:00:00.000Z');
const periodEnd = new Date('2026-08-01T00:00:00.000Z');

describe('CommercialAdminService validation boundary', () => {
  it('rejeita inicio posterior ao periodo antes de abrir transacao', async () => {
    const { admin, prisma } = service();
    await expect(
      admin.assignSubscription({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        planCode: 'FOUNDATION',
        status: 'ACTIVE',
        startsAt: new Date('2026-07-02T00:00:00.000Z'),
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        idempotencyKey: 'operation-123',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejeita trialEndsAt residual em assinatura ativa', async () => {
    const { admin, prisma } = service();
    await expect(
      admin.assignSubscription({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        planCode: 'FOUNDATION',
        status: 'ACTIVE',
        startsAt: periodStart,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        trialEndsAt: new Date('2026-07-15T00:00:00.000Z'),
        idempotencyKey: 'operation-123',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejeita flag enabled nao booleana antes de persistir override', async () => {
    const { admin, prisma } = service();
    await expect(
      admin.grantOverride({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        operationKey: 'operation-123',
        capability: 'partner_api.requests.monthly',
        enabled: 'true' as never,
        reason: 'ajuste controlado',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
