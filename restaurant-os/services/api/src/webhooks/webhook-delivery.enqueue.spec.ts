import { WebhookDeliveryService } from './webhook-delivery.service';
import { QuotaExceededException } from '../commercial/usage-reservations.service';

function serviceFixture(input: {
  subscriptions: Array<{
    id: string;
    endpointId: string;
    endpoint: { branchId: string | null };
  }>;
  counts: number[];
  created?: number;
  config?: Record<string, unknown>;
}) {
  const count = jest.fn();
  for (const value of input.counts) count.mockResolvedValueOnce(value);
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
    webhookDelivery: {
      count,
      createMany: jest.fn().mockResolvedValue({ count: input.created ?? 0 }),
    },
  };
  const prisma = {
    webhookSubscription: {
      findMany: jest.fn().mockResolvedValue(input.subscriptions),
    },
    webhookDelivery: { count },
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  const usage = {
    reserveForCurrentPeriod: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
    finalize: jest.fn().mockResolvedValue({ status: 'FINALIZED' }),
    release: jest.fn(),
  };
  const audit = {
    createWithin: jest.fn().mockResolvedValue({ id: 'audit-1' }),
  };
  const service = new WebhookDeliveryService(
    prisma as never,
    {
      get: jest.fn((key: string, fallback: unknown) => {
        const values: Record<string, unknown> = {
          NODE_ENV: 'test',
          WEBHOOKS_ENABLED: 'true',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
          ...input.config,
        };
        return values[key] ?? fallback;
      }),
    } as never,
    {} as never,
    {} as never,
    audit as never,
    usage as never,
    {} as never,
  );
  return { service, prisma, tx, usage, audit };
}

const event = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  eventId: 'event-store-1',
  eventType: 'order.created',
  eventVersion: 1,
  payload: { id: 'order-1' },
};

describe('WebhookDeliveryService enqueue recovery', () => {
  /**
   * INT-01 liberado por DECISAO DO DONO em 16/08/2026, SEM certificacao
   * (docs/releases/int01-owner-release-2026-08-16.md). O fan-out em producao
   * passou a depender da env; o que continua sendo verdade e que a capacidade
   * desligada NAO consulta assinatura nem reserva cota — desligado tem de ser
   * barato e silencioso, nunca um fan-out preparado pela metade.
   */
  it.each([
    ['INTEGRATION_WRITES_ENABLED', { INTEGRATION_WRITES_ENABLED: 'false' }],
    ['INTEGRATION_SYNC_ENABLED', { INTEGRATION_SYNC_ENABLED: 'false' }],
    ['WEBHOOKS_ENABLED', { WEBHOOKS_ENABLED: 'false' }],
  ])(
    'nao consulta nem materializa fan-out em producao sem %s',
    async (_nome, overrides) => {
      const fixture = serviceFixture({
        subscriptions: [],
        counts: [],
        config: { NODE_ENV: 'production', ...overrides },
      });

      await expect(fixture.service.enqueue(event)).resolves.toEqual({
        scheduled: 0,
        disabled: true,
      });
      expect(
        fixture.prisma.webhookSubscription.findMany,
      ).not.toHaveBeenCalled();
      expect(fixture.usage.reserveForCurrentPeriod).not.toHaveBeenCalled();
    },
  );

  it('em producao com opt-in cru o fan-out permanece bloqueado', async () => {
    const fixture = serviceFixture({
      subscriptions: [],
      counts: [],
      config: { NODE_ENV: 'production' },
    });

    await expect(fixture.service.enqueue(event)).resolves.toEqual({
      scheduled: 0,
      disabled: true,
    });
    expect(fixture.prisma.webhookSubscription.findMany).not.toHaveBeenCalled();
  });

  it('materializa fan-out uma vez e finaliza o total durável', async () => {
    const fixture = serviceFixture({
      subscriptions: [
        { id: 'sub-1', endpointId: 'endpoint-1', endpoint: { branchId: null } },
        { id: 'sub-2', endpointId: 'endpoint-2', endpoint: { branchId: null } },
      ],
      counts: [0, 0, 2],
      created: 2,
    });

    await expect(fixture.service.enqueue(event)).resolves.toEqual({
      scheduled: 2,
    });
    expect(fixture.usage.finalize).toHaveBeenCalledWith(
      'tenant-1',
      'webhooks.deliveries.monthly',
      'webhook-event:event-store-1',
      2,
    );
    const [subscriptionQuery] = fixture.prisma.webhookSubscription.findMany.mock
      .calls[0] as unknown as [
      {
        where: {
          endpoint: {
            status: string;
            application: { status: string };
          };
        };
      },
    ];
    expect(subscriptionQuery.where.endpoint).toMatchObject({
      status: 'ACTIVE',
      application: { status: 'ACTIVE' },
    });
  });

  it('após crash não duplica delivery e finaliza a reserva pelo total existente', async () => {
    const fixture = serviceFixture({
      subscriptions: [
        { id: 'sub-1', endpointId: 'endpoint-1', endpoint: { branchId: null } },
        { id: 'sub-2', endpointId: 'endpoint-2', endpoint: { branchId: null } },
        {
          id: 'sub-new',
          endpointId: 'endpoint-new',
          endpoint: { branchId: null },
        },
      ],
      counts: [2, 2],
    });

    await expect(fixture.service.enqueue(event)).resolves.toEqual({
      scheduled: 0,
      duplicate: true,
    });
    expect(fixture.tx.webhookDelivery.createMany).not.toHaveBeenCalled();
    expect(fixture.usage.reserveForCurrentPeriod).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 2 }),
    );
    expect(fixture.usage.finalize).toHaveBeenCalledWith(
      'tenant-1',
      'webhooks.deliveries.monthly',
      'webhook-event:event-store-1',
      2,
    );
  });

  it('registra supressão por quota de forma durável e sem payload', async () => {
    const fixture = serviceFixture({
      subscriptions: [
        { id: 'sub-1', endpointId: 'endpoint-1', endpoint: { branchId: null } },
      ],
      counts: [0],
    });
    const quotaError = new QuotaExceededException({
      allowed: false,
      limit: 100,
      consumed: 100,
      reserved: 0,
      requested: 1,
      remaining: 0,
    });
    fixture.usage.reserveForCurrentPeriod.mockRejectedValue(quotaError);
    fixture.tx.auditLog.findFirst
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'audit-1' });

    await expect(fixture.service.enqueue(event)).resolves.toEqual({
      scheduled: 0,
      quotaExceeded: true,
    });
    expect(fixture.audit.createWithin).toHaveBeenCalledWith(
      fixture.tx,
      expect.objectContaining({
        action: 'webhook_delivery.quota_suppressed',
        entityId: event.eventId,
      }),
    );
    const [, auditInput] = fixture.audit.createWithin.mock
      .calls[0] as unknown as [unknown, unknown];
    expect(JSON.stringify(auditInput)).not.toContain('order-1');
    expect(fixture.tx.webhookDelivery.createMany).not.toHaveBeenCalled();

    await expect(fixture.service.enqueue(event)).resolves.toEqual({
      scheduled: 0,
      quotaExceeded: true,
    });
    expect(fixture.audit.createWithin).toHaveBeenCalledTimes(1);
  });
});
