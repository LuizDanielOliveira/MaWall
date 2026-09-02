import {
  AlertSeverity,
  AlertStatus,
  PaymentChargeStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PAYMENT_CHARGE_DISPUTED } from './alert.constants';
import { OperationalAlertsService } from './operational-alerts.service';

/**
 * O ALERTA DE DISPUTA TEM CAUSA VERIFICAVEL E TEM SAIDA.
 *
 * A licao do estorno morto (ver `estorno-morto-fecha-o-alerta.spec.ts`):
 * um tipo de alerta sem ramo em `inspect` nasce com a causa "ativa para
 * sempre" e "Marcar resolvida" responde 200 sem resolver. Um chargeback e
 * pior que isso: a causa E permanente — o dinheiro saiu e nao volta por
 * clique nenhum aqui dentro. O que encerra a ocorrencia e um humano que
 * conferiu o painel do provedor e o razao; por isso este tipo entra no
 * mesmo atalho de `CASH_REGISTER_DIFFERENCE`: fecha como REVISADO, com
 * auditoria, mesmo com a condicao ainda de pe.
 */

const user: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@restaurante.test',
  authVersion: 1,
};

type Registro = Record<string, unknown>;

function alertaDeDisputa(): Registro {
  return {
    id: 'alert-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    severity: AlertSeverity.CRITICAL,
    status: AlertStatus.OPEN,
    type: PAYMENT_CHARGE_DISPUTED,
    title: 'Chargeback consumado',
    message: 'O dinheiro saiu da conta.',
    entity: 'PaymentCharge',
    entityId: 'ch-1',
    metadata: { module: 'SYSTEM', attention: 'DISPUTE', dispute: 'CHARGEBACK' },
    acknowledgedBy: null,
    acknowledgedAt: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: new Date('2026-09-02T12:00:00.000Z'),
    updatedAt: new Date('2026-09-02T12:00:00.000Z'),
  };
}

function setup(chargeRow: Registro | null) {
  const record = alertaDeDisputa();
  const prisma = {
    operationalAlert: {
      findFirst: jest.fn().mockResolvedValue(record),
      update: jest
        .fn()
        .mockImplementation(({ data }: { data: Registro }) =>
          Promise.resolve({ ...record, ...data }),
        ),
    },
    userRole: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { role: { permissions: [{ permission: { key: 'bill.view' } }] } },
        ]),
    },
    paymentCharge: {
      findFirst: jest.fn<Promise<Registro | null>, [{ where: Registro }]>(() =>
        Promise.resolve(chargeRow),
      ),
    },
  };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitToBranch: jest.fn() };
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      lowStockAlertEnabled: true,
      lateOrderThresholdMinutes: 10,
      criticalOrderThresholdMinutes: 20,
      occupiedTableAlertMinutes: 90,
      waitingPaymentAlertMinutes: 10,
      dirtyTableAlertMinutes: 10,
      reservationArrivalToleranceMinutes: 10,
      reservationNoShowAfterMinutes: 30,
    }),
  };
  const service = new OperationalAlertsService(
    prisma as never,
    audit as never,
    realtime as never,
    settings as never,
  );
  return { service, prisma };
}

describe('alerta de disputa/chargeback', () => {
  it('le a cobranca REAL, escopada por tenant e filial, e expoe o que o humano precisa', async () => {
    const { service, prisma } = setup({
      status: PaymentChargeStatus.CHARGED_BACK,
      amountCents: 5000,
      providerChargeId: 'MP_1',
      provider: 'mercadopago',
      rail: 'CARD',
      disputedAt: new Date('2026-09-01T10:00:00.000Z'),
      chargedBackAt: new Date('2026-09-02T10:00:00.000Z'),
      disputeDetail: 'charged_back/reimbursed',
      settleError: null,
      billId: 'bill-1',
    });

    const contexto = await service.context(user, 'alert-1');

    expect(prisma.paymentCharge.findFirst.mock.calls[0][0].where).toMatchObject(
      {
        id: 'ch-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
    );
    expect(contexto.conditionActive).toBe(true);
    expect(contexto.details).toMatchObject({
      status: PaymentChargeStatus.CHARGED_BACK,
      amountCents: 5000,
      providerChargeId: 'MP_1',
      disputeDetail: 'charged_back/reimbursed',
    });
    expect(contexto.message.length).toBeGreaterThan(0);
  });

  it('a causa desliga quando a cobranca volta a SETTLED (disputa ganha)', async () => {
    const { service } = setup({
      status: PaymentChargeStatus.SETTLED,
      amountCents: 5000,
      providerChargeId: 'MP_1',
      provider: 'mercadopago',
      rail: 'CARD',
      disputedAt: new Date('2026-09-01T10:00:00.000Z'),
      chargedBackAt: null,
      disputeDetail: 'approved/accredited',
      settleError: null,
      billId: 'bill-1',
    });

    const contexto = await service.context(user, 'alert-1');

    expect(contexto.conditionActive).toBe(false);
  });

  it('o humano consegue ENCERRAR como revisado mesmo com o chargeback consumado', async () => {
    const { service, prisma } = setup({
      status: PaymentChargeStatus.CHARGED_BACK,
      amountCents: 5000,
      providerChargeId: 'MP_1',
      provider: 'mercadopago',
      rail: 'CARD',
      disputedAt: new Date(),
      chargedBackAt: new Date(),
      disputeDetail: 'charged_back',
      settleError: null,
      billId: 'bill-1',
    });

    const resultado = await service.resolve(user, 'alert-1');

    expect(resultado.resolved).toBe(true);
    // O alerta devolvido e o registro DEPOIS da transicao: RESOLVED aqui
    // significa que o `update` aconteceu, e nao so que a resposta disse sim.
    expect(resultado.alert.status).toBe(AlertStatus.RESOLVED);
    expect(prisma.operationalAlert.update).toHaveBeenCalledTimes(1);
  });

  it('cobranca inexistente nao mantem um cartao critico imortal', async () => {
    const { service } = setup(null);
    const contexto = await service.context(user, 'alert-1');
    expect(contexto.conditionActive).toBe(false);
  });
});
