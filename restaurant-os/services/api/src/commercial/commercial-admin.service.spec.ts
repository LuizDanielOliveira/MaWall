import { BadRequestException } from '@nestjs/common';
import { FixedBillingClock } from './billing-clock';
import { CommercialAdminService } from './commercial-admin.service';

/** Relogio fixo: as invariantes de vigencia sao medidas contra o instante do
 * teste, nunca contra a data em que o teste roda. */
const NOW = new Date('2026-07-15T00:00:00.000Z');

function service() {
  const prisma = { $transaction: jest.fn() };
  return {
    admin: new CommercialAdminService(
      prisma as never,
      {} as never,
      new FixedBillingClock(NOW),
    ),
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

  it('recusa atribuir plano com periodo inteiro no passado', async () => {
    // Sem este guard, o super-admin fabrica em um clique a conta morta que a
    // reativacao existe para consertar: a linha nasce ACTIVE, a UI escreve
    // sucesso e findEffectiveSubscription continua devolvendo null.
    const { admin, prisma } = service();
    await expect(
      admin.assignSubscription({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        planCode: 'FOUNDATION',
        status: 'ACTIVE',
        startsAt: new Date('2026-05-01T00:00:00.000Z'),
        currentPeriodStart: new Date('2026-05-01T00:00:00.000Z'),
        currentPeriodEnd: new Date('2026-06-01T00:00:00.000Z'),
        idempotencyKey: 'operation-123',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('recusa atribuir trial que ja nasce vencido', async () => {
    const { admin, prisma } = service();
    await expect(
      admin.assignSubscription({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        planCode: 'FOUNDATION',
        status: 'TRIAL',
        startsAt: periodStart,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        trialEndsAt: new Date('2026-07-10T00:00:00.000Z'),
        idempotencyKey: 'operation-123',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejeita motivo de reativacao fora do limite antes de abrir transacao', async () => {
    const { admin, prisma } = service();
    await expect(
      admin.reactivateSubscription({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        reason: 'x'.repeat(501),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejeita fim de periodo invalido na reativacao antes de abrir transacao', async () => {
    const { admin, prisma } = service();
    await expect(
      admin.reactivateSubscription({
        tenantId: 'tenant-1',
        actorId: 'superadmin-1',
        currentPeriodEnd: new Date('nao-e-data'),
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
