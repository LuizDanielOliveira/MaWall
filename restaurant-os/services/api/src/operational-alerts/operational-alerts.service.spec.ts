import { AlertSeverity, AlertStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { OperationalAlertsService } from './operational-alerts.service';

const user: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'admin@demo.com',
  authVersion: 1,
};

function alert(overrides: Record<string, unknown> = {}) {
  return {
    id: 'alert-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    severity: AlertSeverity.WARNING,
    status: AlertStatus.OPEN,
    type: 'LOW_STOCK',
    title: 'Estoque baixo',
    message: 'Tomate abaixo do mínimo.',
    entity: 'Ingredient',
    entityId: 'ingredient-1',
    metadata: null,
    acknowledgedBy: null,
    acknowledgedAt: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: new Date('2026-06-15T10:00:00.000Z'),
    updatedAt: new Date('2026-06-15T10:00:00.000Z'),
    ...overrides,
  };
}

function setup(record = alert()) {
  const prisma = {
    operationalAlert: {
      findFirst: jest.fn().mockResolvedValue(record),
      create: jest.fn().mockResolvedValue(record),
      update: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          ...record,
          ...data,
          updatedAt: new Date('2026-06-15T11:00:00.000Z'),
        }),
      ),
    },
    userRole: {
      findMany: jest.fn().mockResolvedValue([
        {
          role: {
            permissions: [
              { permission: { key: 'inventory.view' } },
              { permission: { key: 'cash_register.view' } },
            ],
          },
        },
      ]),
    },
    ingredient: {
      findFirst: jest.fn(),
    },
    cashRegister: {
      findFirst: jest.fn(),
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
  return { service, prisma, audit, realtime };
}

describe('OperationalAlertsService resolution', () => {
  it('rele e atualiza o vencedor quando duas replicas disputam o alerta ativo', async () => {
    const winner = alert();
    const { service, prisma, realtime } = setup(winner);
    prisma.operationalAlert.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winner);
    prisma.operationalAlert.create.mockRejectedValueOnce({ code: 'P2002' });

    await expect(
      service.createOrUpdate({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        type: 'LOW_STOCK',
        severity: AlertSeverity.CRITICAL,
        title: 'Estoque critico',
        message: 'Estoque chegou a zero.',
        entity: 'Ingredient',
        entityId: 'ingredient-1',
      }),
    ).resolves.toMatchObject({
      id: 'alert-1',
      severity: AlertSeverity.CRITICAL,
    });

    expect(prisma.operationalAlert.create).toHaveBeenCalledTimes(1);
    expect(prisma.operationalAlert.findFirst).toHaveBeenCalledTimes(2);
    expect(prisma.operationalAlert.update).toHaveBeenCalledTimes(1);
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      'operational_alert.updated',
      { alertId: 'alert-1' },
    );
  });

  it('keeps the alert active and returns the exact destination while the cause persists', async () => {
    const { service, prisma, audit } = setup();
    prisma.ingredient.findFirst.mockResolvedValue({
      isActive: true,
      name: 'Tomate',
      currentStock: 2,
      minimumStock: 5,
      unit: 'KG',
    });

    const result = await service.resolve(user, 'alert-1');

    expect(result).toMatchObject({
      resolved: false,
      conditionActive: true,
      target: {
        section: 'inventory',
        entityId: 'ingredient-1',
      },
    });
    expect(prisma.operationalAlert.update).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
  });

  it('resolves and audits an alert after the underlying condition is fixed', async () => {
    const { service, prisma, audit, realtime } = setup();
    prisma.ingredient.findFirst.mockResolvedValue({
      isActive: true,
      name: 'Tomate',
      currentStock: 8,
      minimumStock: 5,
      unit: 'KG',
    });

    const result = await service.resolve(user, 'alert-1');

    expect(result.resolved).toBe(true);
    expect(result.conditionActive).toBe(false);
    expect(prisma.operationalAlert.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'alert-1' },
        data: expect.objectContaining({
          status: AlertStatus.RESOLVED,
        }) as unknown,
      }),
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'alert.resolved',
        entityId: 'alert-1',
      }),
    );
    expect(realtime.emitToBranch).toHaveBeenCalled();
  });

  it('closes a reviewed cash difference as an audited operational incident', async () => {
    const record = alert({
      type: 'CASH_REGISTER_DIFFERENCE',
      entity: 'CashRegister',
      entityId: 'cash-1',
      title: 'Diferença de caixa',
    });
    const { service, prisma, audit } = setup(record);
    prisma.cashRegister.findFirst.mockResolvedValue({
      name: 'Caixa principal',
      status: 'CLOSED',
      differenceCents: -1250,
      closedAt: new Date('2026-06-15T10:30:00.000Z'),
    });

    const result = await service.resolve(user, 'alert-1');

    expect(result).toMatchObject({
      resolved: true,
      target: { section: 'cash', entityId: 'cash-1' },
    });
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'alert.resolved' }),
    );
  });
});

describe('OperationalAlertsService: o destino da ocorrencia da entrega (Entregas V3 4.8)', () => {
  function listing(records: ReturnType<typeof alert>[]) {
    const { service, prisma } = setup();
    Object.assign(prisma.operationalAlert, {
      findMany: jest.fn().mockResolvedValue(records),
    });
    prisma.userRole.findMany.mockResolvedValue([
      {
        role: {
          permissions: [
            { permission: { key: 'bill.view' } },
            { permission: { key: 'inventory.view' } },
          ],
        },
      },
    ]);
    return service.list(user, {});
  }

  it('nao vista, pagamento pendente e encaminhada abrem a OCORRENCIA na Central, com a corrida e a ocorrencia no endereco', async () => {
    const result = await listing([
      alert({
        id: 'a-unattended',
        type: 'DELIVERY_INCIDENT_UNATTENDED',
        entity: 'DeliveryIncident',
        entityId: 'inc-1',
        metadata: { incidentId: 'inc-1', runId: 'run-1', deliveryId: 'd-1' },
      }),
      alert({
        id: 'a-payment',
        type: 'DELIVERY_PAYMENT_PENDING',
        entity: 'DeliveryIncident',
        entityId: 'inc-2',
        metadata: { incidentId: 'inc-2', runId: 'run-2', deliveryId: 'd-2' },
      }),
      alert({
        id: 'a-routed',
        type: 'DELIVERY_INCIDENT_ROUTED_INVENTORY',
        entity: 'DeliveryIncident',
        entityId: 'inc-3',
        // A ocorrencia de uma parada legada: sem corrida, so a ocorrencia.
        metadata: { incidentId: 'inc-3', runId: null },
      }),
    ]);
    const byId = new Map(result.map((view) => [view.id, view]));
    expect(byId.get('a-unattended')?.target).toEqual({
      section: 'delivery',
      entity: 'DeliveryIncident',
      entityId: 'inc-1',
      label: 'Abrir a ocorrência na Central de entregas',
      href: '/app/delivery?run=run-1&incident=inc-1',
    });
    // O MODULO continua o do dono (quem ve o alerta); so o destino e a Central.
    expect(byId.get('a-payment')).toMatchObject({
      module: 'BILLS',
      target: {
        section: 'delivery',
        href: '/app/delivery?run=run-2&incident=inc-2',
      },
    });
    expect(byId.get('a-routed')).toMatchObject({
      module: 'INVENTORY',
      target: { section: 'delivery', href: '/app/delivery?incident=inc-3' },
    });
  });

  it('loja do parceiro fechada abre Integracoes, onde o painel confere e reabre a loja', async () => {
    const [view] = await listing([
      alert({
        id: 'a-partner',
        type: 'PARTNER_STORE_CLOSED',
        severity: AlertSeverity.CRITICAL,
        entity: 'IntegrationConnection',
        entityId: 'conn-dom-if',
        metadata: { module: 'SYSTEM', publicId: 'pub-dom-if' },
      }),
    ]);
    expect(view).toMatchObject({
      module: 'SYSTEM',
      target: {
        section: 'integrations',
        entity: 'IntegrationConnection',
        entityId: 'conn-dom-if',
        label: 'Conferir e reabrir a loja em Integrações',
      },
    });
  });

  it('o alvo das outras entidades nao muda: o insumo continua no estoque', async () => {
    const [view] = await listing([alert()]);
    expect(view.target).toEqual({
      section: 'inventory',
      entity: 'Ingredient',
      entityId: 'ingredient-1',
      label: 'Abrir ingrediente no estoque',
    });
  });
});
